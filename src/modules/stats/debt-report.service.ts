import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginate, skipFor } from '../../common/utils/pagination';
import { toDong, type MoneyLike } from '../../common/utils/money';
import { requireTenantId } from '../../common/utils/tenant-scope';
import type { AuthUser } from '../../common/types/auth-user.type';
import { ErrorCode } from '../../common/errors/error-codes';
import { debtWorkbook } from './export/debt-sheet';
import { orderScope } from './stats-scope';
import { resolveRange, vietnamDateOf } from './stats-math';
import {
  debtSummaryCte,
  toFigures,
  type DebtFigures,
  type DebtKind,
} from './debt-summary';
import type {
  DebtExportQueryDto,
  DebtSummaryQueryDto,
} from './dto/debt-summary-query.dto';

/** Số dòng tối đa của file Excel. */
const EXPORT_LIMIT = 20000;

interface RawRow {
  id: string;
  code: string | null;
  name: string;
  phone: string | null;
  opening: MoneyLike;
  increase: MoneyLike;
  decrease: MoneyLike;
}

export interface DebtSummaryRow extends DebtFigures {
  /** `customerId` hoặc `supplierId` tuỳ loại báo cáo. */
  customerId?: string;
  supplierId?: string;
  code: string | null;
  name: string;
  phone: string | null;
}

export interface DebtSummaryResult {
  data: DebtSummaryRow[];
  pagination: ReturnType<typeof paginate>['pagination'];
  totals: DebtFigures;
  period: { fromDate: string; toDate: string };
}

export interface DebtDetailRow {
  at: string;
  subject: string;
  entryType: string;
  reference: string | null;
  amount: number;
  balanceAfter: number;
}

/** Báo cáo công nợ khách / NCC theo kỳ (đầu kỳ, tăng, giảm, cuối kỳ), đọc thẳng từ sổ công nợ. */
@Injectable()
export class DebtReportService {
  constructor(private readonly prisma: PrismaService) {}

  customers(user: AuthUser, query: DebtSummaryQueryDto) {
    return this.summary('CUSTOMER', user, query, {
      page: query.page,
      limit: query.limit,
    });
  }

  suppliers(user: AuthUser, query: DebtSummaryQueryDto) {
    return this.summary('SUPPLIER', user, query, {
      page: query.page,
      limit: query.limit,
    });
  }

  /** File Excel hai sheet: "Tổng hợp công nợ" và "Chi tiết". */
  async exportExcel(
    user: AuthUser,
    query: DebtExportQueryDto,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const kind: DebtKind = query.kind ?? 'CUSTOMER';
    const summary = await this.summary(kind, user, query, {
      page: 1,
      limit: EXPORT_LIMIT,
    });
    const { tenantId, from, to, branchId } = this.resolve(kind, user, query);
    const detail = await this.detail(kind, {
      tenantId,
      from,
      to,
      branchId,
      search: query.search,
      onlyActive: query.onlyActive,
    });
    const { period } = summary;
    return {
      buffer: await debtWorkbook(kind, summary, detail),
      filename: `cong-no-${kind === 'CUSTOMER' ? 'khach-hang' : 'nha-cung-cap'}_${period.fromDate}_${period.toDate}.xlsx`,
    };
  }

  /** Tenant, kỳ và phạm vi chi nhánh; NCC không gắn nơi nên không lọc nơi. */
  private resolve(kind: DebtKind, user: AuthUser, query: DebtExportQueryDto) {
    const tenantId = requireTenantId(user);
    const { fromDate: from, toDate: to } = resolveRange(
      query.fromDate,
      query.toDate,
    );
    if (from.getTime() > to.getTime()) {
      throw new BadRequestException({
        code: ErrorCode.DATE_RANGE_INVALID,
        message: 'fromDate must not be after toDate',
      });
    }
    const branchId =
      kind === 'CUSTOMER'
        ? orderScope(user, query.branchId).branchId
        : undefined;
    return { tenantId, from, to, branchId };
  }

  private async summary(
    kind: DebtKind,
    user: AuthUser,
    query: DebtExportQueryDto,
    paging: { page: number; limit: number },
  ): Promise<DebtSummaryResult> {
    const { tenantId, from, to, branchId } = this.resolve(kind, user, query);
    const cte = debtSummaryCte(kind, {
      tenantId,
      from,
      to,
      branchId,
      search: query.search,
      onlyActive: query.onlyActive,
    });
    const [rows, totalRows] = await Promise.all([
      this.prisma.$queryRaw<RawRow[]>`
        WITH ${cte}
        SELECT id, code, name, phone, opening, increase, decrease FROM rows
        ORDER BY name ASC, id ASC
        LIMIT ${paging.limit} OFFSET ${skipFor(paging.page, paging.limit)}`,
      this.prisma.$queryRaw<
        {
          total: number;
          opening: MoneyLike;
          increase: MoneyLike;
          decrease: MoneyLike;
        }[]
      >`
        WITH ${cte}
        SELECT COUNT(*)::int AS total,
               COALESCE(SUM(opening), 0) AS opening,
               COALESCE(SUM(increase), 0) AS increase,
               COALESCE(SUM(decrease), 0) AS decrease
        FROM rows`,
    ]);
    const data = rows.map((r) => ({
      ...(kind === 'CUSTOMER' ? { customerId: r.id } : { supplierId: r.id }),
      code: r.code,
      name: r.name,
      phone: r.phone,
      ...toFigures(r),
    }));
    const totalRow = totalRows[0];
    return {
      ...paginate(data, totalRow?.total ?? 0, paging.page, paging.limit),
      totals: toFigures(totalRow ?? { opening: 0, increase: 0, decrease: 0 }),
      period: { fromDate: vietnamDateOf(from), toDate: vietnamDateOf(to) },
    };
  }

  /** Các dòng sổ trong kỳ của những đối tượng khớp bộ lọc. */
  private async detail(
    kind: DebtKind,
    p: Parameters<typeof debtSummaryCte>[1],
  ): Promise<DebtDetailRow[]> {
    const cte = debtSummaryCte(kind, p);
    type Raw = Omit<DebtDetailRow, 'amount' | 'balanceAfter'> & {
      amount: MoneyLike;
      balanceAfter: MoneyLike;
    };
    const rows =
      kind === 'CUSTOMER'
        ? await this.prisma.$queryRaw<Raw[]>`
          WITH ${cte}
          SELECT to_char(e.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI') AS at,
                 r.name AS subject, e.entry_type AS "entryType",
                 COALESCE(o.code, e.reference_code) AS reference,
                 e.amount, e.balance_after AS "balanceAfter"
          FROM customer_debt_entries e
          JOIN rows r ON r.id = e.customer_id
          LEFT JOIN orders o ON o.id = e.order_id
          WHERE e.tenant_id = ${p.tenantId}
            AND e.created_at >= ${p.from} AND e.created_at <= ${p.to}
            ${p.branchId ? Prisma.sql`AND e.branch_id = ${p.branchId}` : Prisma.empty}
          ORDER BY e.created_at ASC, e.id ASC
          LIMIT ${EXPORT_LIMIT}`
        : await this.prisma.$queryRaw<Raw[]>`
          WITH ${cte}
          SELECT to_char(e.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI') AS at,
                 r.name AS subject, e.entry_type AS "entryType",
                 e.reference_code AS reference,
                 e.amount, e.balance_after AS "balanceAfter"
          FROM supplier_debt_entries e
          JOIN rows r ON r.id = e.supplier_id
          WHERE e.tenant_id = ${p.tenantId}
            AND e.created_at >= ${p.from} AND e.created_at <= ${p.to}
          ORDER BY e.created_at ASC, e.id ASC
          LIMIT ${EXPORT_LIMIT}`;
    return rows.map((r) => ({
      ...r,
      amount: toDong(r.amount),
      balanceAfter: toDong(r.balanceAfter),
    }));
  }
}
