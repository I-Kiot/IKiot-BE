import {
  allocateSerials,
  assertSerialsFree,
  formatSerial,
  normalizeSerial,
  parseManufacturerSerials,
  serialPrefix,
} from './serial-code';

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
      { unitNo: 5, serialCode: 'ABC-U5', serialSource: 'GENERATED' },
      { unitNo: 6, serialCode: 'ABC-U6', serialSource: 'GENERATED' },
      { unitNo: 7, serialCode: 'ABC-U7', serialSource: 'GENERATED' },
    ]);
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('allocateSerials dùng productCode khi SKU trống', async () => {
    const { tx } = txReturning([
      { unit_seq: 1, sku: null, product_code: 'SP000009' },
    ]);
    expect(await allocateSerials(tx, 'item-1', 1)).toEqual([
      { unitNo: 1, serialCode: 'SP000009-U1', serialSource: 'GENERATED' },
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

  it('allocateSerials gán serial hãng cho các chiếc đầu, vẫn cấp unitNo cho mọi chiếc', async () => {
    const { tx } = txReturning([
      { unit_seq: 7, sku: 'ABC', product_code: 'SP1' },
    ]);
    expect(await allocateSerials(tx, 'item-1', 3, ['SN-1', 'SN-2'])).toEqual([
      { unitNo: 5, serialCode: 'SN-1', serialSource: 'MANUFACTURER' },
      { unitNo: 6, serialCode: 'SN-2', serialSource: 'MANUFACTURER' },
      { unitNo: 7, serialCode: 'ABC-U7', serialSource: 'GENERATED' },
    ]);
  });

  describe('normalizeSerial / parseManufacturerSerials', () => {
    it('bỏ khoảng trắng và xuống dòng, giữ nguyên hoa/thường', () => {
      expect(normalizeSerial(' ab 12\r\n')).toBe('ab12');
    });

    it('bỏ mục trống khi dán danh sách', () => {
      expect(parseManufacturerSerials(['A1', '', '  ', 'B2'])).toEqual([
        'A1',
        'B2',
      ]);
      expect(parseManufacturerSerials(undefined)).toEqual([]);
    });

    it('chặn mã lặp, không phân biệt hoa/thường', () => {
      expect(() => parseManufacturerSerials(['abc', 'ABC'])).toThrow(
        /Duplicate serials/,
      );
    });

    it('chặn mã quá 64 ký tự', () => {
      expect(() => parseManufacturerSerials(['x'.repeat(65)])).toThrow(
        /longer than 64/,
      );
      expect(parseManufacturerSerials(['x'.repeat(64)])).toHaveLength(1);
    });
  });

  describe('assertSerialsFree', () => {
    it('không truy vấn khi không có serial', async () => {
      const { tx, $queryRaw } = txReturning([]);
      await assertSerialsFree(tx, 't1', []);
      expect($queryRaw).not.toHaveBeenCalled();
    });

    it('báo 409 khi serial đã có trên chiếc khác', async () => {
      const { tx } = txReturning([{ serial_code: 'SN-1' }]);
      await expect(assertSerialsFree(tx, 't1', ['sn-1'])).rejects.toMatchObject(
        { response: { code: 'STOCK_UNIT_SERIAL_TAKEN' } },
      );
    });

    it('qua khi không có mã nào trùng', async () => {
      const { tx } = txReturning([]);
      await expect(
        assertSerialsFree(tx, 't1', ['SN-1']),
      ).resolves.toBeUndefined();
    });
  });
});
