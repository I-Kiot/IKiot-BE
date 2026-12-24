import { Prisma } from '../../../generated/prisma/client';
import { closingOf, debtSummaryCte, toFigures } from './debt-summary';

describe('closingOf / toFigures', () => {
  it('cuối = đầu + tăng - giảm', () => {
    expect(closingOf(100, 50, 30)).toBe(120);
    expect(closingOf(0, 0, 0)).toBe(0);
  });

  it('ghép số từ Decimal / chuỗi và làm tròn đồng', () => {
    expect(
      toFigures({
        opening: new Prisma.Decimal('1000.00'),
        increase: '500.00',
        decrease: 200,
      }),
    ).toEqual({ opening: 1000, increase: 500, decrease: 200, closing: 1300 });
  });
});

describe('debtSummaryCte', () => {
  const base = {
    tenantId: 't1',
    from: new Date('2026-11-01T00:00:00+07:00'),
    to: new Date('2026-11-30T23:59:59.999+07:00'),
  };

  it('khách: có lọc chi nhánh và mã khách', () => {
    const sql = debtSummaryCte('CUSTOMER', { ...base, branchId: 'b1' });
    expect(sql.sql).toContain('customer_debt_entries');
    expect(sql.sql).toContain('e.branch_id =');
    expect(sql.sql).toContain('s.customer_code');
    expect(sql.values).toContain('b1');
  });

  it('NCC: bỏ qua chi nhánh, không có mã', () => {
    const sql = debtSummaryCte('SUPPLIER', { ...base, branchId: 'b1' });
    expect(sql.sql).toContain('supplier_debt_entries');
    expect(sql.sql).not.toContain('branch_id');
    expect(sql.values).not.toContain('b1');
  });

  it('onlyActive và search thêm điều kiện', () => {
    const sql = debtSummaryCte('CUSTOMER', {
      ...base,
      onlyActive: true,
      search: ' an ',
    });
    expect(sql.sql).toContain('<> 0');
    expect(sql.values).toContain('%an%');
  });
});
