import { InventoryTxType } from '../../common/constants/inventory-ledger';
import {
  MovementPool,
  buildFigures,
  classifyLedgerLine,
  columnsOf,
  type MovementGroup,
} from './inventory-movement';

const S = MovementPool.SELLABLE;
const D = MovementPool.DAMAGED;

const cls = (
  type: string,
  quantity: number,
  lotSource: string | null = 'SUPPLIER',
  pool: MovementPool = S,
) => classifyLedgerLine({ type, quantity, lotSource, pool });

describe('classifyLedgerLine', () => {
  it('bỏ TRANSFER_LOSS và dòng số lượng 0', () => {
    expect(cls(InventoryTxType.TRANSFER_LOSS, 0)).toBeNull();
    expect(cls(InventoryTxType.TRANSFER_LOSS, -2)).toBeNull();
    expect(cls(InventoryTxType.SALE, 0)).toBeNull();
  });

  it('nhập theo nguồn lô', () => {
    expect(cls(InventoryTxType.IMPORT, 5, 'SUPPLIER')).toEqual({
      direction: 'IN',
      column: 'supplier',
    });
    expect(cls(InventoryTxType.IMPORT, 5, 'WORKSHOP')?.column).toBe('workshop');
    expect(cls(InventoryTxType.IMPORT, 5, 'ADJUSTMENT')?.column).toBe(
      'adjustSurplus',
    );
    expect(cls(InventoryTxType.IMPORT, 5, 'OPENING')?.column).toBe(
      'adjustSurplus',
    );
    expect(cls(InventoryTxType.IMPORT, 5, null)?.column).toBe('other');
  });

  it('chuyển kho, bán, khách trả, huỷ xuất', () => {
    expect(cls(InventoryTxType.TRANSFER_IN, 3)?.column).toBe('transferIn');
    expect(cls(InventoryTxType.TRANSFER_OUT, -3)).toEqual({
      direction: 'OUT',
      column: 'transferOut',
    });
    expect(cls(InventoryTxType.SALE, -1)?.column).toBe('sale');
    expect(cls(InventoryTxType.RETURN_GOOD, 1)?.column).toBe('customerReturn');
    expect(cls(InventoryTxType.SALE_REVERSAL, 2)?.column).toBe(
      'customerReturn',
    );
  });

  it('kiểm kê thừa / thiếu và tồn đầu', () => {
    expect(cls(InventoryTxType.ADJUST, 2, 'ADJUSTMENT')?.column).toBe(
      'adjustSurplus',
    );
    expect(cls(InventoryTxType.ADJUST, 2, 'OPENING')?.column).toBe(
      'adjustSurplus',
    );
    expect(cls(InventoryTxType.ADJUST, -2)?.column).toBe('adjustShortage');
    expect(cls(InventoryTxType.OPENING, 9, 'OPENING')?.column).toBe(
      'adjustSurplus',
    );
  });

  it('hàng bán được: đánh dấu hỏng là xuất, sửa xong là nhập khác', () => {
    expect(cls(InventoryTxType.MARK_DAMAGED, -1)?.column).toBe('toDamaged');
    expect(cls(InventoryTxType.REPAIRED, 1)).toEqual({
      direction: 'IN',
      column: 'other',
    });
  });

  it('dấu lạ rơi vào cột khác', () => {
    expect(cls(InventoryTxType.SALE, 1)).toEqual({
      direction: 'IN',
      column: 'other',
    });
    expect(cls(InventoryTxType.TRANSFER_OUT, 1)?.column).toBe('other');
    expect(cls(InventoryTxType.RETURN_GOOD, -1)).toEqual({
      direction: 'OUT',
      column: 'other',
    });
  });

  it('pool hàng hỏng', () => {
    expect(cls(InventoryTxType.DEFECT, 2, 'WORKSHOP', D)?.column).toBe(
      'defect',
    );
    expect(cls(InventoryTxType.RETURN_DAMAGED, 1, 'SUPPLIER', D)?.column).toBe(
      'returnDamaged',
    );
    expect(cls(InventoryTxType.MARK_DAMAGED, 1, 'SUPPLIER', D)).toEqual({
      direction: 'IN',
      column: 'markedDamaged',
    });
    expect(cls(InventoryTxType.REPAIRED, -1, 'SUPPLIER', D)?.column).toBe(
      'repaired',
    );
    expect(cls(InventoryTxType.WRITE_OFF, -1, 'SUPPLIER', D)?.column).toBe(
      'writeOff',
    );
    expect(cls(InventoryTxType.IMPORT, 1, 'SUPPLIER', D)?.column).toBe('other');
  });

  it('mọi loại sổ đều phân loại được vào cột có thật của pool', () => {
    for (const type of Object.values(InventoryTxType)) {
      for (const pool of [S, D]) {
        for (const quantity of [1, -1]) {
          const hit = cls(type, quantity, 'SUPPLIER', pool);
          if (type === InventoryTxType.TRANSFER_LOSS) {
            expect(hit).toBeNull();
            continue;
          }
          const cols = columnsOf(pool);
          const names = hit!.direction === 'IN' ? cols.in : cols.out;
          expect(names).toContain(hit!.column);
        }
      }
    }
  });
});

describe('buildFigures', () => {
  const g = (
    type: string,
    quantity: number,
    value: number,
    lotSource: string | null,
    beforePeriod: boolean,
  ): MovementGroup => ({ type, quantity, value, lotSource, beforePeriod });

  it('ví dụ Sofa A: đầu 10x5tr, nhập 5x6tr, chuyển 3, bán 4, kiểm thiếu 1 -> cuối 7 = 40tr', () => {
    const f = buildFigures(
      [
        g(InventoryTxType.IMPORT, 10, 50_000_000, 'SUPPLIER', true),
        g(InventoryTxType.IMPORT, 5, 30_000_000, 'SUPPLIER', false),
        g(InventoryTxType.TRANSFER_OUT, -3, -15_000_000, 'SUPPLIER', false),
        g(InventoryTxType.SALE, -4, -20_000_000, 'SUPPLIER', false),
        g(InventoryTxType.ADJUST, -1, -5_000_000, 'SUPPLIER', false),
      ],
      S,
    );
    expect(f.opening).toEqual({ quantity: 10, value: 50_000_000 });
    expect(f.inbound.quantity).toBe(5);
    expect(f.inbound.columns.supplier).toEqual({
      quantity: 5,
      value: 30_000_000,
    });
    expect(f.outbound.quantity).toBe(8);
    expect(f.outbound.value).toBe(40_000_000);
    expect(f.outbound.columns.transferOut.quantity).toBe(3);
    expect(f.outbound.columns.sale.value).toBe(20_000_000);
    expect(f.outbound.columns.adjustShortage.quantity).toBe(1);
    expect(f.closing).toEqual({ quantity: 7, value: 40_000_000 });
  });

  it('đủ cột dù không phát sinh', () => {
    const f = buildFigures([], D);
    expect(Object.keys(f.inbound.columns)).toEqual([
      'defect',
      'returnDamaged',
      'markedDamaged',
      'other',
    ]);
    expect(f.closing).toEqual({ quantity: 0, value: 0 });
  });

  it('dòng TRANSFER_LOSS trong kỳ không đổi số', () => {
    const f = buildFigures(
      [g(InventoryTxType.TRANSFER_LOSS, 0, 0, 'SUPPLIER', false)],
      S,
    );
    expect(f.outbound.quantity).toBe(0);
  });
});
