import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { toDong, type MoneyLike } from '../../common/utils/money';
import { requireTenantId } from '../../common/utils/tenant-scope';
import { VIETNAM_TIMEZONE } from '../../common/constants/timezone';
import { ErrorCode } from '../../common/errors/error-codes';
import type { AuthUser } from '../../common/types/auth-user.type';
import { orderScope } from './stats-scope';
import { parseBoundary, vietnamDateOf } from './stats-math';
import {
  buildFinancialStatement,
  buildPeriods,
  DEFAULT_PERIOD_COUNT,
  MAX_PERIOD_COUNT,
  periodKeyOfDate,
  periodStartMonth,
  type FinancialStatement,
  type MonthlyFigures,
} from './financial-statement';
import type { FinancialStatementQueryDto } from './dto/financial-statement-query.dto';

type Monthly = Map<string, Partial<MonthlyFigures>>;

interface Window {
  tenantId: string;
  branchId?: string;
  fromDate: string;
  toDate: string;
  /** Đầu ngày `fromDate` / cuối ngày `toDate`, giờ VN. */
  from: Date;
  to: Date;
}

/** Tháng `YYYY-MM` theo giờ VN của một cột timestamptz. */
const localMonth = (column: string) =>
  Prisma.sql`to_char(${Prisma.raw(column)} AT TIME ZONE ${VIETNAM_TIMEZONE}, 'YYYY-MM')`;

/**
 * Báo cáo tài chính nhiều kỳ (`GET /stats/financial-statement`). Mỗi sổ một truy vấn gom theo tháng cho cả khoảng;
 * ghép kỳ, đổi dấu và dòng cộng nằm ở `financial-statement.ts` (hàm thuần).
 */
@Injectable()
export class FinancialStatementService {
  constructor(private readonly prisma: PrismaService) {}

  async statement(
    user: AuthUser,
    query: FinancialStatementQueryDto,
  ): Promise<FinancialStatement> {
    const tenantId = requireTenantId(user);
    // Cùng phạm vi với các báo cáo bán hàng: nhân viên chỉ thấy nơi mình làm.
    const { branchId } = orderScope(user, query.branchId);
    const granularity = query.granularity ?? 'MONTH';
    const count = query.periods ?? DEFAULT_PERIOD_COUNT[granularity];
    if (count > MAX_PERIOD_COUNT[granularity]) {
      throw new BadRequestException({
        code: ErrorCode.DATE_RANGE_INVALID,
        message: `At most ${MAX_PERIOD_COUNT[granularity]} periods for ${granularity}`,
      });
    }

    const current = periodKeyOfDate(granularity, vietnamDateOf(new Date()));
    const endKey = query.endPeriod ?? current;
    const endStart = periodStartMonth(granularity, endKey);
    if (endStart === null) {
      throw new BadRequestException({
        code: ErrorCode.DATE_RANGE_INVALID,
        message: `endPeriod ${endKey} does not match granularity ${granularity}`,
      });
    }
    // Kỳ tương lai không có số, và số dư "cuối kỳ" của nó sẽ là số dư hôm nay: dễ đọc nhầm.
    if (endStart > (periodStartMonth(granularity, current) ?? endStart)) {
      throw new BadRequestException({
        code: ErrorCode.DATE_RANGE_INVALID,
        message: 'endPeriod must not be after the current period',
      });
    }

    const periods = buildPeriods(granularity, endKey, count);
    const fromDate = periods[0].fromDate;
    const toDate = periods[periods.length - 1].toDate;
    const window: Window = {
      tenantId,
      branchId,
      fromDate,
      toDate,
      from: parseBoundary(fromDate, false),
      to: parseBoundary(toDate, true),
    };

    const byMonth: Monthly = new Map();
    const [, , customerDebtOpening, supplierDebtOpening] = await Promise.all([
      this.journal(window, byMonth),
      this.cash(window, byMonth),
      this.customerDebt(window, byMonth),
      // Nợ NCC không gắn nơi: xem một chi nhánh thì không có con số đúng để hiện.
      branchId ? Promise.resolve(null) : this.supplierDebt(window, byMonth),
    ]);

    return buildFinancialStatement({
      granularity,
      periods,
      byMonth,
      customerDebtOpening,
      supplierDebtOpening,
    });
  }

  /** Doanh thu, giá vốn, chi phí theo sổ doanh thu (`business_date`), cùng quy tắc với `overview`. */
  private async journal(w: Window, byMonth: Monthly): Promise<void> {
    const rows = await this.prisma.$queryRaw<
      {
        month: string;
        sales: MoneyLike;
        returns: MoneyLike;
        otherIncome: MoneyLike;
        cogs: MoneyLike;
        shippingCost: MoneyLike;
        channelFee: MoneyLike;
      }[]
    >`
      SELECT to_char(e.business_date, 'YYYY-MM') AS month,
             COALESCE(SUM(e.total_amount) FILTER (WHERE e.entry_type = 'SALE'), 0) AS sales,
             COALESCE(SUM(e.total_amount) FILTER (WHERE e.entry_type = 'RETURN'), 0) AS returns,
             COALESCE(SUM(e.total_amount) FILTER (WHERE e.entry_type = 'OTHER_INCOME'), 0) AS "otherIncome",
             COALESCE(SUM(e.cogs_amount), 0) AS cogs,
             COALESCE(SUM(e.shipping_cost), 0) AS "shippingCost",
             COALESCE(SUM(e.channel_fee), 0) AS "channelFee"
      FROM sales_journal_entries e
      WHERE e.tenant_id = ${w.tenantId}
        AND e.business_date >= ${w.fromDate}::date
        AND e.business_date <= ${w.toDate}::date
        ${w.branchId ? Prisma.sql`AND e.branch_id = ${w.branchId}` : Prisma.empty}
      GROUP BY 1
    `;
    for (const r of rows) {
      merge(byMonth, r.month, {
        sales: toDong(r.sales),
        returns: toDong(r.returns),
        otherIncome: toDong(r.otherIncome),
        cogs: toDong(r.cogs),
        shippingCost: toDong(r.shippingCost),
        channelFee: toDong(r.channelFee),
      });
    }
  }

  /** Tiền thực vào / ra theo sổ quỹ, cùng quy tắc lọc nơi với `revenue-by-payment-method` (`location_id`). */
  private async cash(w: Window, byMonth: Monthly): Promise<void> {
    const rows = await this.prisma.$queryRaw<
      {
        month: string;
        cashIn: MoneyLike;
        debtCollectedCash: MoneyLike;
        refunds: MoneyLike;
        supplierPaid: MoneyLike;
        unallocatedNet: MoneyLike;
      }[]
    >`
      SELECT ${localMonth('cf.created_at')} AS month,
             COALESCE(SUM(cf.amount) FILTER (WHERE cf.category = 'ORDER_PAYMENT'), 0) AS "cashIn",
             COALESCE(SUM(cf.amount) FILTER (WHERE cf.category = 'ORDER_PAYMENT' AND d.id IS NOT NULL), 0)
               AS "debtCollectedCash",
             COALESCE(SUM(cf.amount) FILTER (WHERE cf.category IN ('ORDER_REFUND', 'SALE_CHANGE')), 0) AS refunds,
             COALESCE(SUM(cf.amount) FILTER (WHERE cf.category = 'SUPPLIER_PAYMENT'), 0) AS "supplierPaid",
             COALESCE(SUM(CASE cf.category
                            WHEN 'UNALLOCATED_RECEIPT' THEN cf.amount
                            WHEN 'UNALLOCATED_REFUND' THEN -cf.amount
                            ELSE 0 END), 0) AS "unallocatedNet"
      FROM cash_flows cf
      -- cash_flow_id là unique trên sổ công nợ: mỗi dòng quỹ khớp tối đa một dòng nợ, không nhân đôi tổng.
      LEFT JOIN customer_debt_entries d ON d.cash_flow_id = cf.id
      WHERE cf.tenant_id = ${w.tenantId}
        AND cf.created_at >= ${w.from}
        AND cf.created_at <= ${w.to}
        ${w.branchId ? Prisma.sql`AND cf.location_id = ${w.branchId}` : Prisma.empty}
      GROUP BY 1
    `;
    for (const r of rows) {
      merge(byMonth, r.month, {
        cashIn: toDong(r.cashIn),
        debtCollectedCash: toDong(r.debtCollectedCash),
        refunds: toDong(r.refunds),
        supplierPaid: toDong(r.supplierPaid),
        unallocatedNet: toDong(r.unallocatedNet),
      });
    }
  }

  /** Phát sinh nợ khách theo tháng; trả dư nợ trước kỳ đầu. Lọc nơi như `customer-debts` (`branch_id`). */
  private async customerDebt(w: Window, byMonth: Monthly): Promise<number> {
    const branch = w.branchId
      ? Prisma.sql`AND e.branch_id = ${w.branchId}`
      : Prisma.empty;
    const [rows, opening] = await Promise.all([
      this.prisma.$queryRaw<
        {
          month: string;
          increase: MoneyLike;
          paid: MoneyLike;
          otherDecrease: MoneyLike;
        }[]
      >`
        SELECT ${localMonth('e.created_at')} AS month,
               COALESCE(SUM(e.amount) FILTER (WHERE e.amount > 0), 0) AS increase,
               COALESCE(SUM(e.amount) FILTER (WHERE e.entry_type = 'PAYMENT'), 0) AS paid,
               COALESCE(SUM(e.amount) FILTER (WHERE e.amount < 0 AND e.entry_type <> 'PAYMENT'), 0)
                 AS "otherDecrease"
        FROM customer_debt_entries e
        WHERE e.tenant_id = ${w.tenantId}
          AND e.created_at >= ${w.from}
          AND e.created_at <= ${w.to}
          ${branch}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ total: MoneyLike }[]>`
        SELECT COALESCE(SUM(e.amount), 0) AS total
        FROM customer_debt_entries e
        WHERE e.tenant_id = ${w.tenantId}
          AND e.created_at < ${w.from}
          ${branch}
      `,
    ]);
    for (const r of rows) {
      merge(byMonth, r.month, {
        debtIncrease: toDong(r.increase),
        debtPaid: toDong(r.paid),
        debtOtherDecrease: toDong(r.otherDecrease),
      });
    }
    return toDong(opening[0]?.total ?? 0);
  }

  /** Thay đổi nợ NCC theo tháng; trả dư nợ trước kỳ đầu. Chỉ khi xem toàn cửa hàng. */
  private async supplierDebt(w: Window, byMonth: Monthly): Promise<number> {
    const [rows, opening] = await Promise.all([
      this.prisma.$queryRaw<{ month: string; change: MoneyLike }[]>`
        SELECT ${localMonth('e.created_at')} AS month,
               COALESCE(SUM(e.amount), 0) AS change
        FROM supplier_debt_entries e
        WHERE e.tenant_id = ${w.tenantId}
          AND e.created_at >= ${w.from}
          AND e.created_at <= ${w.to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ total: MoneyLike }[]>`
        SELECT COALESCE(SUM(e.amount), 0) AS total
        FROM supplier_debt_entries e
        WHERE e.tenant_id = ${w.tenantId}
          AND e.created_at < ${w.from}
      `,
    ]);
    for (const r of rows) {
      merge(byMonth, r.month, { supplierDebtChange: toDong(r.change) });
    }
    return toDong(opening[0]?.total ?? 0);
  }
}

function merge(
  byMonth: Monthly,
  month: string,
  figures: Partial<MonthlyFigures>,
): void {
  byMonth.set(month, { ...byMonth.get(month), ...figures });
}
