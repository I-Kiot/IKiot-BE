import { allocateSerials, formatSerial, serialPrefix } from './serial-code';

const txReturning = (rows: unknown[]) => {
  const $queryRaw = jest.fn().mockResolvedValue(rows);
  return { tx: { $queryRaw } as never, $queryRaw };
};

describe('serial-code', () => {
  it('formatSerial không đệm số', () => {
    expect(formatSerial('SP000009', 1)).toBe('SP000009-U1');
    expect(formatSerial('SP000009', 123)).toBe('SP000009-U123');
  });

  it('serialPrefix dùng SKU, trống thì dùng productCode', () => {
    expect(serialPrefix('ABC', 'SP1')).toBe('ABC');
    expect(serialPrefix(null, 'SP1')).toBe('SP1');
    expect(serialPrefix('  ', 'SP1')).toBe('SP1');
  });

  it('allocateSerials trả dải từ unit_seq - n + 1 tới unit_seq', async () => {
    const { tx, $queryRaw } = txReturning([
      { unit_seq: 7, sku: 'ABC', product_code: 'SP1' },
    ]);
    const out = await allocateSerials(tx, 'item-1', 3);
    expect(out).toEqual([
      { unitNo: 5, serialCode: 'ABC-U5' },
      { unitNo: 6, serialCode: 'ABC-U6' },
      { unitNo: 7, serialCode: 'ABC-U7' },
    ]);
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('allocateSerials dùng productCode khi SKU trống', async () => {
    const { tx } = txReturning([
      { unit_seq: 1, sku: null, product_code: 'SP000009' },
    ]);
    expect(await allocateSerials(tx, 'item-1', 1)).toEqual([
      { unitNo: 1, serialCode: 'SP000009-U1' },
    ]);
  });

  it('allocateSerials với n <= 0 trả mảng rỗng và không chạy SQL', async () => {
    const { tx, $queryRaw } = txReturning([]);
    expect(await allocateSerials(tx, 'item-1', 0)).toEqual([]);
    expect(await allocateSerials(tx, 'item-1', -2)).toEqual([]);
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it('allocateSerials ném lỗi khi không có SKU', async () => {
    const { tx } = txReturning([]);
    await expect(allocateSerials(tx, 'x', 1)).rejects.toThrow();
  });
});
