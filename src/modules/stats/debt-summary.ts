import { Prisma } from '../../../generated/prisma/client';
import { toDong, type MoneyLike } from '../../common/utils/money';

/** Dựng SQL và ghép số dùng chung cho báo cáo công nợ khách / NCC theo kỳ. */

export const DEBT_KINDS = ['CUSTOMER', 'SUPPLIER'] as const;
export type DebtKind = (typeof DEBT_KINDS)[number];

export interface DebtFigures {
  opening: number;
  increase: number;
  decrease: number;
  closing: number;
}

/** Cuối kỳ = đầu kỳ + tăng - giảm. */
export function closingOf(
  opening: number,
  increase: number,
  decrease: number,
): number {
  return opening + increase - decrease;
}

/** Ghép bốn số từ tổng SQL (giảm là số dương). */
export function toFigures(raw: {
  opening: MoneyLike;
  increase: MoneyLike;
  decrease: MoneyLike;
}): DebtFigures {
  const opening = toDong(raw.opening);
  const increase = toDong(raw.increase);
  const decrease = toDong(raw.decrease);
  return {
    opening,
    increase,
    decrease,
    closing: closingOf(opening, increase, decrease),
  };
}

export interface DebtSummaryParams {
  tenantId: string;
  /** Đầu ngày `fromDate` (giờ VN). */
  from: Date;
  /** Cuối ngày `toDate` (giờ VN). */
  to: Date;
  search?: string;
  onlyActive?: boolean;
  /** Chỉ dòng sổ khách của chi nhánh này; NCC không có nơi nên bỏ qua. */
  branchId?: string;
}

const TABLES = {
  CUSTOMER: {
    entries: 'customer_debt_entries',
    fk: 'customer_id',
    subject: 'customers',
    code: 'customer_code',
    name: 'name',
    phone: 'phone',
  },
  SUPPLIER: {
    entries: 'supplier_debt_entries',
    fk: 'supplier_id',
    subject: 'suppliers',
    code: null,
    name: 'supplier_name',
    phone: 'phone_number',
  },
} as const;

/** CTE `rows`: mỗi đối tượng một dòng với opening / increase / decrease (giảm dương), đã lọc. */
export function debtSummaryCte(
  kind: DebtKind,
  p: DebtSummaryParams,
): Prisma.Sql {
  const t = TABLES[kind];
  const entries = Prisma.raw(t.entries);
  const fk = Prisma.raw(`e.${t.fk}`);
  const subject = Prisma.raw(t.subject);
  const codeSql = t.code ? Prisma.raw(`s.${t.code}`) : Prisma.sql`NULL::text`;
  const nameSql = Prisma.raw(`s.${t.name}`);
  const phoneSql = Prisma.raw(`s.${t.phone}`);
  const search = p.search?.trim();
  const like = search ? `%${search}%` : null;
  const searchSql = like
    ? Prisma.sql`AND (${nameSql} ILIKE ${like} OR ${phoneSql} ILIKE ${like} ${
        t.code ? Prisma.sql`OR ${codeSql} ILIKE ${like}` : Prisma.empty
      })`
    : Prisma.empty;
  const branchSql =
    kind === 'CUSTOMER' && p.branchId
      ? Prisma.sql`AND e.branch_id = ${p.branchId}`
      : Prisma.empty;
  return Prisma.sql`
    agg AS (
      SELECT ${fk} AS id,
             COALESCE(SUM(e.amount) FILTER (WHERE e.created_at < ${p.from}), 0) AS opening,
             COALESCE(SUM(e.amount) FILTER (WHERE e.created_at >= ${p.from} AND e.amount > 0), 0) AS increase,
             COALESCE(-SUM(e.amount) FILTER (WHERE e.created_at >= ${p.from} AND e.amount < 0), 0) AS decrease
      FROM ${entries} e
      WHERE e.tenant_id = ${p.tenantId}
        AND e.created_at <= ${p.to}
        ${branchSql}
      GROUP BY ${fk}
    ),
    rows AS (
      SELECT s.id, ${codeSql} AS code, ${nameSql} AS name, ${phoneSql} AS phone,
             COALESCE(a.opening, 0) AS opening,
             COALESCE(a.increase, 0) AS increase,
             COALESCE(a.decrease, 0) AS decrease
      FROM ${subject} s
      LEFT JOIN agg a ON a.id = s.id
      WHERE s.tenant_id = ${p.tenantId}
        ${searchSql}
        ${
          p.onlyActive
            ? Prisma.sql`AND (COALESCE(a.opening, 0) <> 0 OR COALESCE(a.increase, 0) <> 0 OR COALESCE(a.decrease, 0) <> 0)`
            : Prisma.empty
        }
    )`;
}
