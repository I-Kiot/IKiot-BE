import {
  buildFinancialStatement,
  buildPeriods,
  periodKeyOfDate,
  periodStartMonth,
  sumMonths,
  type MonthlyFigures,
  type StatementLine,
} from './financial-statement';

const line = (
  statement: ReturnType<typeof buildFinancialStatement>,
  code: string,
): StatementLine => {
  for (const section of statement.sections) {
    const found = section.lines.find((l) => l.code === code);
    if (found) return found;
  }
  throw new Error(`no line ${code}`);
};

describe('financial-statement periods', () => {
  it('parses each key shape and refuses the wrong one', () => {
    expect(periodStartMonth('MONTH', '2026-12')).toBe(2026 * 12 + 11);
    expect(periodStartMonth('QUARTER', '2026-Q3')).toBe(2026 * 12 + 6);
    expect(periodStartMonth('YEAR', '2026')).toBe(2026 * 12);
    expect(periodStartMonth('MONTH', '2026-13')).toBeNull();
    expect(periodStartMonth('QUARTER', '2026-12')).toBeNull();
    expect(periodStartMonth('YEAR', '2026-Q1')).toBeNull();
  });

  it('finds the period of a local date', () => {
    expect(periodKeyOfDate('MONTH', '2026-12-11')).toBe('2026-12');
    expect(periodKeyOfDate('QUARTER', '2026-12-11')).toBe('2026-Q4');
    expect(periodKeyOfDate('QUARTER', '2026-04-01')).toBe('2026-Q2');
    expect(periodKeyOfDate('YEAR', '2026-12-11')).toBe('2026');
  });

  it('lists months oldest first and crosses the year boundary', () => {
    const periods = buildPeriods('MONTH', '2027-02', 4);
    expect(periods.map((p) => p.key)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(periods[1]).toMatchObject({
      label: 'T12/2026',
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      months: ['2026-12'],
    });
    // Tháng 2 năm không nhuận.
    expect(periods[3].toDate).toBe('2027-02-28');
  });

  it('builds quarters and years from their months', () => {
    const quarters = buildPeriods('QUARTER', '2027-Q1', 2);
    expect(quarters.map((p) => [p.key, p.label, p.fromDate, p.toDate])).toEqual(
      [
        ['2026-Q4', 'Q4/2026', '2026-10-01', '2026-12-31'],
        ['2027-Q1', 'Q1/2027', '2027-01-01', '2027-03-31'],
      ],
    );
    expect(quarters[0].months).toEqual(['2026-10', '2026-11', '2026-12']);

    const years = buildPeriods('YEAR', '2026', 2);
    expect(years.map((p) => [p.label, p.fromDate, p.toDate])).toEqual([
      ['2025', '2025-01-01', '2025-12-31'],
      ['2026', '2026-01-01', '2026-12-31'],
    ]);
    expect(years[1].months).toHaveLength(12);
  });
});

describe('financial-statement figures', () => {
  it('sums only the months of the period and treats a missing month as 0', () => {
    const byMonth = new Map<string, Partial<MonthlyFigures>>([
      ['2026-10', { sales: 100, cashIn: 40 }],
      ['2026-12', { sales: 50 }],
      ['2027-01', { sales: 999 }],
    ]);
    const q4 = sumMonths(['2026-10', '2026-11', '2026-12'], byMonth);
    expect(q4.sales).toBe(150);
    expect(q4.cashIn).toBe(40);
    expect(q4.returns).toBe(0);
  });

  it('signs every line from the shop point of view and totals add up', () => {
    // Tháng 11: bán 1.090.000 công nợ (giá vốn 654.000), khách trả 500.000, hoàn 20.000, trả NCC 300.000.
    const byMonth = new Map<string, Partial<MonthlyFigures>>([
      [
        '2026-11',
        {
          sales: 1_090_000,
          returns: -90_000,
          otherIncome: 10_000,
          cogs: 654_000,
          shippingCost: 30_000,
          channelFee: 0,
          cashIn: 500_000,
          debtCollectedCash: 500_000,
          refunds: 20_000,
          supplierPaid: 300_000,
          unallocatedNet: 5_000,
          debtIncrease: 1_090_000,
          debtPaid: -500_000,
          debtOtherDecrease: -90_000,
          supplierDebtChange: 1_962_000,
        },
      ],
    ]);
    const statement = buildFinancialStatement({
      granularity: 'MONTH',
      periods: buildPeriods('MONTH', '2026-12', 2),
      byMonth,
      customerDebtOpening: 100_000,
      supplierDebtOpening: 0,
    });

    expect(statement.periods.map((p) => p.key)).toEqual(['2026-11', '2026-12']);
    expect(statement.periods[0]).not.toHaveProperty('months');

    expect(line(statement, 'SALES').values).toEqual([1_090_000, 0]);
    expect(line(statement, 'RETURNS').values).toEqual([-90_000, 0]);
    expect(line(statement, 'NET_REVENUE').values).toEqual([1_010_000, 0]);
    expect(line(statement, 'COGS').values).toEqual([-654_000, 0]);
    expect(line(statement, 'GROSS_PROFIT').values).toEqual([326_000, 0]);

    expect(line(statement, 'CASH_IN').values).toEqual([500_000, 0]);
    expect(line(statement, 'REFUNDS').values).toEqual([-20_000, 0]);
    expect(line(statement, 'SUPPLIER_PAID').values).toEqual([-300_000, 0]);
    expect(line(statement, 'NET_CASH').values).toEqual([185_000, 0]);

    expect(line(statement, 'DEBT_CHARGED').values).toEqual([-1_090_000, 0]);
    expect(line(statement, 'DEBT_COLLECTED').values).toEqual([500_000, 0]);
    expect(line(statement, 'DEBT_REDUCED').values).toEqual([90_000, 0]);
    // 100.000 đầu kỳ + 1.090.000 − 500.000 − 90.000 = 600.000, kỳ sau không đổi.
    expect(line(statement, 'CUSTOMER_DEBT_CLOSING').values).toEqual([
      -600_000, -600_000,
    ]);
    expect(line(statement, 'SUPPLIER_DEBT_CLOSING').values).toEqual([
      -1_962_000, -1_962_000,
    ]);
  });

  it('closing debt follows the movement lines exactly', () => {
    const byMonth = new Map<string, Partial<MonthlyFigures>>([
      ['2026-01', { debtIncrease: 300, debtPaid: -100 }],
      ['2026-02', { debtIncrease: 50, debtOtherDecrease: -20 }],
      ['2026-03', { debtPaid: -230 }],
    ]);
    const statement = buildFinancialStatement({
      granularity: 'MONTH',
      periods: buildPeriods('MONTH', '2026-03', 3),
      byMonth,
      customerDebtOpening: 0,
      supplierDebtOpening: 0,
    });
    const closing = line(statement, 'CUSTOMER_DEBT_CLOSING').values;
    const charged = line(statement, 'DEBT_CHARGED').values;
    const collected = line(statement, 'DEBT_COLLECTED').values;
    const reduced = line(statement, 'DEBT_REDUCED').values;
    let previous = 0;
    closing.forEach((value, i) => {
      expect(value).toBe(previous + charged[i]! + collected[i]! + reduced[i]!);
      previous = value!;
    });
    expect(closing).toEqual([-200, -230, 0]);
  });

  it('leaves supplier debt unknown when viewing one branch', () => {
    const statement = buildFinancialStatement({
      granularity: 'QUARTER',
      periods: buildPeriods('QUARTER', '2026-Q4', 2),
      byMonth: new Map(),
      customerDebtOpening: 0,
      supplierDebtOpening: null,
    });
    expect(line(statement, 'SUPPLIER_DEBT_CLOSING').values).toEqual([
      null,
      null,
    ]);
    // Không có số nào thì mọi dòng là 0 dương, không phải -0.
    expect(Object.is(line(statement, 'COGS').values[0], 0)).toBe(true);
  });
});
