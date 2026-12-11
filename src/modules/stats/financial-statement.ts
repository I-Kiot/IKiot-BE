/**
 * Báo cáo tài chính so sánh nhiều kỳ (kiểu bảng "Kết quả kinh doanh" của CafeF): mỗi cột một tháng / quý / năm,
 * mỗi dòng một khoản có dấu theo góc nhìn của cửa hàng (tiền vào / doanh thu dương, chi phí / nợ âm).
 *
 * Hàm thuần, không đọc DB: service gom số theo THÁNG (`YYYY-MM`, giờ VN) cho cả khoảng rồi đưa vào đây; quý và năm
 * là cộng các tháng, nên một con số không bao giờ được tính hai cách. Ba nguồn, đúng như các báo cáo khác đang đọc:
 * - Kết quả kinh doanh: sổ doanh thu (`sales_journal_entries`, theo `business_date`) - cùng quy tắc với `overview`.
 * - Dòng tiền: sổ quỹ (`cash_flows`, theo ngày ghi) - cùng quy tắc với `revenue-by-payment-method`.
 * - Công nợ: sổ công nợ khách / NCC (theo ngày ghi) - cùng quy tắc với `customer-debts` / `supplier-debts`.
 */

export const FINANCIAL_GRANULARITIES = ['MONTH', 'QUARTER', 'YEAR'] as const;
export type FinancialGranularity = (typeof FINANCIAL_GRANULARITIES)[number];

/** Số kỳ hiện khi không truyền `periods`: nửa năm theo tháng, một năm theo quý, ba năm. */
export const DEFAULT_PERIOD_COUNT: Record<FinancialGranularity, number> = {
  MONTH: 6,
  QUARTER: 4,
  YEAR: 3,
};

/** Trần số cột: hai năm theo tháng / ba năm theo quý / năm năm. */
export const MAX_PERIOD_COUNT: Record<FinancialGranularity, number> = {
  MONTH: 24,
  QUARTER: 12,
  YEAR: 5,
};

export interface FinancialPeriod {
  /** `2026-12`, `2026-Q4`, `2026`. */
  key: string;
  /** `T12/2026`, `Q4/2026`, `2026`. */
  label: string;
  /** Ngày đầu / cuối kỳ (giờ VN), `YYYY-MM-DD`. */
  fromDate: string;
  toDate: string;
  /** Các tháng `YYYY-MM` của kỳ, theo thứ tự. */
  months: string[];
}

const KEY_PATTERN: Record<FinancialGranularity, RegExp> = {
  MONTH: /^(\d{4})-(0[1-9]|1[0-2])$/,
  QUARTER: /^(\d{4})-Q([1-4])$/,
  YEAR: /^(\d{4})$/,
};

/** Số tháng của một kỳ. */
const MONTHS_PER: Record<FinancialGranularity, number> = {
  MONTH: 1,
  QUARTER: 3,
  YEAR: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM` của tháng thứ `index` tính từ tháng 1 năm 0 (để cộng trừ tháng không lo sang năm). */
function monthKeyOf(index: number): string {
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

/** Ngày cuối tháng, `YYYY-MM-DD`. */
function lastDayOf(monthIndex: number): string {
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex % 12; // 0-based
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(days)}`;
}

/** Chỉ số tháng đầu kỳ (năm*12 + tháng-1) của khoá kỳ; `null` khi khoá sai dạng. */
export function periodStartMonth(
  granularity: FinancialGranularity,
  key: string,
): number | null {
  const match = KEY_PATTERN[granularity].exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  if (granularity === 'YEAR') return year * 12;
  if (granularity === 'QUARTER') return year * 12 + (Number(match[2]) - 1) * 3;
  return year * 12 + Number(match[2]) - 1;
}

/** Khoá kỳ chứa ngày `YYYY-MM-DD` (giờ VN). */
export function periodKeyOfDate(
  granularity: FinancialGranularity,
  date: string,
): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (granularity === 'YEAR') return String(year);
  if (granularity === 'QUARTER') return `${year}-Q${Math.ceil(month / 3)}`;
  return `${year}-${pad(month)}`;
}

function periodOf(
  granularity: FinancialGranularity,
  startMonth: number,
): FinancialPeriod {
  const span = MONTHS_PER[granularity];
  const year = Math.floor(startMonth / 12);
  const month = (startMonth % 12) + 1;
  const months = Array.from({ length: span }, (_, i) =>
    monthKeyOf(startMonth + i),
  );
  const key =
    granularity === 'YEAR'
      ? String(year)
      : granularity === 'QUARTER'
        ? `${year}-Q${Math.ceil(month / 3)}`
        : `${year}-${pad(month)}`;
  const label =
    granularity === 'YEAR'
      ? String(year)
      : granularity === 'QUARTER'
        ? `Q${Math.ceil(month / 3)}/${year}`
        : `T${month}/${year}`;
  return {
    key,
    label,
    fromDate: `${months[0]}-01`,
    toDate: lastDayOf(startMonth + span - 1),
    months,
  };
}

/** `count` kỳ liên tiếp kết thúc ở kỳ `endKey`, cũ trước mới sau (như bảng CafeF đọc từ trái sang phải). */
export function buildPeriods(
  granularity: FinancialGranularity,
  endKey: string,
  count: number,
): FinancialPeriod[] {
  const end = periodStartMonth(granularity, endKey);
  if (end === null) throw new RangeError(`Invalid period key ${endKey}`);
  const span = MONTHS_PER[granularity];
  return Array.from({ length: count }, (_, i) =>
    periodOf(granularity, end - (count - 1 - i) * span),
  );
}

/** Số gom theo tháng từ ba sổ, đúng dấu như sổ ghi (chưa đổi sang góc nhìn báo cáo). */
export interface MonthlyFigures {
  // Sổ doanh thu
  /** Σ `total_amount` của SALE. */
  sales: number;
  /** Σ `total_amount` của RETURN (âm). */
  returns: number;
  /** Σ `total_amount` của OTHER_INCOME. */
  otherIncome: number;
  /** Σ `cogs_amount` (SALE dương, RETURN âm). */
  cogs: number;
  shippingCost: number;
  channelFee: number;
  // Sổ quỹ (số dương)
  /** ORDER_PAYMENT. */
  cashIn: number;
  /** Phần của `cashIn` là khách trả nợ (dòng quỹ gắn sổ công nợ). */
  debtCollectedCash: number;
  /** ORDER_REFUND + SALE_CHANGE. */
  refunds: number;
  /** SUPPLIER_PAYMENT. */
  supplierPaid: number;
  /** UNALLOCATED_RECEIPT − UNALLOCATED_REFUND. */
  unallocatedNet: number;
  // Sổ công nợ khách (có dấu như sổ: tăng nợ dương)
  /** Σ dòng làm nợ tăng. */
  debtIncrease: number;
  /** Σ PAYMENT (âm). */
  debtPaid: number;
  /** Σ dòng giảm nợ không phải khách trả tiền: trả hàng, điều chỉnh giảm (âm). */
  debtOtherDecrease: number;
  // Sổ công nợ NCC
  /** Σ mọi dòng (thay đổi số dư). */
  supplierDebtChange: number;
}

export const EMPTY_MONTH: MonthlyFigures = {
  sales: 0,
  returns: 0,
  otherIncome: 0,
  cogs: 0,
  shippingCost: 0,
  channelFee: 0,
  cashIn: 0,
  debtCollectedCash: 0,
  refunds: 0,
  supplierPaid: 0,
  unallocatedNet: 0,
  debtIncrease: 0,
  debtPaid: 0,
  debtOtherDecrease: 0,
  supplierDebtChange: 0,
};

const FIGURE_KEYS = Object.keys(EMPTY_MONTH) as (keyof MonthlyFigures)[];

/** Cộng các tháng của một kỳ; tháng không có dòng nào là 0. */
export function sumMonths(
  months: string[],
  byMonth: ReadonlyMap<string, Partial<MonthlyFigures>>,
): MonthlyFigures {
  const total = { ...EMPTY_MONTH };
  for (const month of months) {
    const figures = byMonth.get(month);
    if (!figures) continue;
    for (const key of FIGURE_KEYS) total[key] += figures[key] ?? 0;
  }
  return total;
}

/** Cách hiện một dòng: khoản thường, dòng cộng (=), dòng "trong đó", hay số dư cuối kỳ. */
export type StatementLineKind = 'ITEM' | 'TOTAL' | 'MEMO' | 'BALANCE';

export interface StatementLine {
  code: string;
  label: string;
  kind: StatementLineKind;
  /** Một số mỗi kỳ, cùng thứ tự với `periods`. Dương = tiền vào / doanh thu / lãi, âm = chi phí / nợ.
   *  `null` = không áp dụng ở phạm vi đang xem (nợ NCC khi xem một chi nhánh). */
  values: (number | null)[];
}

export interface StatementSection {
  code: 'INCOME' | 'CASH' | 'DEBT';
  title: string;
  /** Câu giải thích nguồn số, hiện dưới tiêu đề phần. */
  basis: string;
  lines: StatementLine[];
}

export interface FinancialStatement {
  granularity: FinancialGranularity;
  periods: Omit<FinancialPeriod, 'months'>[];
  sections: StatementSection[];
}

export interface StatementInput {
  granularity: FinancialGranularity;
  periods: FinancialPeriod[];
  byMonth: ReadonlyMap<string, Partial<MonthlyFigures>>;
  /** Dư nợ khách trước ngày đầu kỳ đầu tiên. */
  customerDebtOpening: number;
  /** Dư nợ NCC trước ngày đầu kỳ đầu tiên; `null` khi xem một chi nhánh (nợ NCC không gắn nơi). */
  supplierDebtOpening: number | null;
}

/** `-0` trong JSON là `0`, nhưng so sánh trong test thì không: đổi về 0 thật. */
const neg = (n: number) => (n === 0 ? 0 : -n);

/** Dựng ba phần của báo cáo từ số tháng. Mọi dòng cộng là tổng các dòng ngay trên, không đọc lại sổ. */
export function buildFinancialStatement(
  input: StatementInput,
): FinancialStatement {
  const { granularity, periods, byMonth } = input;
  const figures = periods.map((p) => sumMonths(p.months, byMonth));
  const col = (fn: (f: MonthlyFigures) => number) => figures.map(fn);

  // Số dư cuối mỗi kỳ = đầu kỳ đầu tiên + mọi thay đổi tới hết kỳ đó.
  let customerBalance = input.customerDebtOpening;
  let supplierBalance = input.supplierDebtOpening;
  const customerClosing: number[] = [];
  const supplierClosing: (number | null)[] = [];
  for (const f of figures) {
    customerBalance += f.debtIncrease + f.debtPaid + f.debtOtherDecrease;
    customerClosing.push(customerBalance);
    if (supplierBalance !== null) supplierBalance += f.supplierDebtChange;
    supplierClosing.push(supplierBalance);
  }

  const netRevenue = (f: MonthlyFigures) => f.sales + f.returns + f.otherIncome;
  const netCash = (f: MonthlyFigures) =>
    f.cashIn - f.refunds - f.supplierPaid + f.unallocatedNet;

  const sections: StatementSection[] = [
    {
      code: 'INCOME',
      title: 'Kết quả kinh doanh',
      basis:
        'Theo sổ doanh thu: ghi doanh thu khi hàng tới tay khách, kể cả khách chưa trả tiền.',
      lines: [
        {
          code: 'SALES',
          label: 'Doanh thu bán hàng',
          kind: 'ITEM',
          values: col((f) => f.sales),
        },
        {
          code: 'RETURNS',
          label: 'Hàng bán bị trả lại',
          kind: 'ITEM',
          values: col((f) => f.returns),
        },
        {
          code: 'OTHER_INCOME',
          label: 'Thu nhập khác (giữ tiền cọc đơn huỷ)',
          kind: 'ITEM',
          values: col((f) => f.otherIncome),
        },
        {
          code: 'NET_REVENUE',
          label: 'Doanh thu thuần',
          kind: 'TOTAL',
          values: col(netRevenue),
        },
        {
          code: 'COGS',
          label: 'Giá vốn hàng bán',
          kind: 'ITEM',
          values: col((f) => neg(f.cogs)),
        },
        {
          code: 'SHIPPING_COST',
          label: 'Chi phí vận chuyển',
          kind: 'ITEM',
          values: col((f) => neg(f.shippingCost)),
        },
        {
          code: 'CHANNEL_FEE',
          label: 'Phí kênh bán',
          kind: 'ITEM',
          values: col((f) => neg(f.channelFee)),
        },
        {
          code: 'GROSS_PROFIT',
          label: 'Lợi nhuận gộp',
          kind: 'TOTAL',
          values: col(
            (f) => netRevenue(f) - f.cogs - f.shippingCost - f.channelFee,
          ),
        },
      ],
    },
    {
      code: 'CASH',
      title: 'Dòng tiền (thực nhận)',
      basis: 'Theo sổ quỹ: tiền thật sự vào / ra trong kỳ.',
      lines: [
        {
          code: 'CASH_IN',
          label: 'Tiền thu từ khách hàng',
          kind: 'ITEM',
          values: col((f) => f.cashIn),
        },
        {
          code: 'DEBT_COLLECTED_CASH',
          label: 'Trong đó: khách trả nợ',
          kind: 'MEMO',
          values: col((f) => f.debtCollectedCash),
        },
        {
          code: 'REFUNDS',
          label: 'Hoàn tiền, tiền thối cho khách',
          kind: 'ITEM',
          values: col((f) => neg(f.refunds)),
        },
        {
          code: 'SUPPLIER_PAID',
          label: 'Trả nhà cung cấp',
          kind: 'ITEM',
          values: col((f) => neg(f.supplierPaid)),
        },
        {
          code: 'UNALLOCATED',
          label: 'Chuyển khoản chưa gắn đơn (thuần)',
          kind: 'ITEM',
          values: col((f) => f.unallocatedNet),
        },
        {
          code: 'NET_CASH',
          label: 'Dòng tiền thuần',
          kind: 'TOTAL',
          values: col(netCash),
        },
      ],
    },
    {
      code: 'DEBT',
      title: 'Công nợ',
      basis:
        'Theo sổ công nợ: nợ là tiền chưa về (số âm), khách trả nợ làm số âm nhỏ lại.',
      lines: [
        {
          code: 'DEBT_CHARGED',
          label: 'Khách nợ phát sinh trong kỳ',
          kind: 'ITEM',
          values: col((f) => neg(f.debtIncrease)),
        },
        {
          code: 'DEBT_COLLECTED',
          label: 'Khách trả nợ trong kỳ',
          kind: 'ITEM',
          values: col((f) => neg(f.debtPaid)),
        },
        {
          code: 'DEBT_REDUCED',
          label: 'Giảm nợ do trả hàng, điều chỉnh',
          kind: 'ITEM',
          values: col((f) => neg(f.debtOtherDecrease)),
        },
        {
          code: 'CUSTOMER_DEBT_CLOSING',
          label: 'Khách còn nợ cuối kỳ',
          kind: 'BALANCE',
          values: customerClosing.map(neg),
        },
        {
          code: 'SUPPLIER_DEBT_CLOSING',
          label: 'Nợ phải trả nhà cung cấp cuối kỳ',
          kind: 'BALANCE',
          values: supplierClosing.map((v) => (v === null ? null : neg(v))),
        },
      ],
    },
  ];

  return {
    granularity,
    periods: periods.map(({ months, ...rest }) => rest),
    sections,
  };
}
