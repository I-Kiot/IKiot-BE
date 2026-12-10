/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { ErrorCode } from '../../common/errors/error-codes';
import { StockUnitLedger } from './stock-unit-ledger.service';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'u1',
  unit_no: 1,
  serial_code: 'SKU-U1',
  product_item_id: 'item',
  lot_id: 'lotA',
  location_id: 'loc',
  storage_node_id: null,
  status: 'IN_STOCK',
  order_item_id: null,
  received_at: new Date('2026-01-01'),
  lot_order_item_id: null,
  is_sellable: true,
  ...over,
});

function makeTx(queryResults: unknown[][] = []) {
  const $queryRaw = jest.fn();
  for (const r of queryResults) $queryRaw.mockResolvedValueOnce(r);
  const tx = {
    $queryRaw,
    stockUnit: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve({ count: where.id.in.length }),
        ),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    stockUnitEvent: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    inventoryLot: {
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ receivedAt: new Date('2026-01-01') }),
    },
  };
  return tx;
}

const ledger = new StockUnitLedger(undefined as never);
const base = {
  tenantId: 't',
  productItemId: 'item',
  locationId: 'loc',
  pool: 'SHELF' as const,
  label: 'SKU',
};
const call = (tx: ReturnType<typeof makeTx>, args: object) =>
  ledger.takeUnits(tx as never, { ...base, ...args } as never);
const codeOf = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getResponse: () => { code: string } }) => e.getResponse().code,
  );

describe('StockUnitLedger.takeUnits', () => {
  it('tự chọn lô may riêng của dòng đơn trước, rồi lô dùng chung theo ngày nhập', async () => {
    const tx = makeTx([
      [
        row({
          id: 'shared-late',
          lot_id: 'lotC',
          unit_no: 1,
          received_at: new Date('2026-03-01'),
        }),
        row({
          id: 'shared-early',
          lot_id: 'lotB',
          unit_no: 2,
          received_at: new Date('2026-02-01'),
        }),
        row({
          id: 'own',
          lot_id: 'lotZ',
          unit_no: 9,
          lot_order_item_id: 'oi1',
        }),
      ],
    ]);
    const pick = await call(tx, { quantity: 3, orderItemId: 'oi1' });
    expect(pick.units.map((u) => u.id)).toEqual([
      'own',
      'shared-early',
      'shared-late',
    ]);
    expect(pick.units.every((u) => !u.scanned)).toBe(true);
    expect(pick.pinnedLots).toEqual([
      { lotId: 'lotZ', quantity: 1 },
      { lotId: 'lotB', quantity: 1 },
      { lotId: 'lotC', quantity: 1 },
    ]);
  });

  it('serial quét được giữ trước, phần còn lại tự chọn và đánh dấu không quét', async () => {
    const tx = makeTx([
      [row({ id: 'scan', serial_code: 'SKU-U5', lot_id: 'lotB', unit_no: 5 })],
      [row({ id: 'auto', lot_id: 'lotA', unit_no: 1 })],
    ]);
    const pick = await call(tx, { quantity: 2, serials: ['SKU-U5'] });
    expect(pick.units.map((u) => [u.id, u.scanned])).toEqual([
      ['scan', true],
      ['auto', false],
    ]);
    expect(pick.pinnedLots).toEqual([
      { lotId: 'lotB', quantity: 1 },
      { lotId: 'lotA', quantity: 1 },
    ]);
  });

  it('báo đúng mã lỗi serial', async () => {
    expect(
      await codeOf(call(makeTx([[]]), { quantity: 1, serials: ['X'] })),
    ).toBe(ErrorCode.STOCK_UNIT_NOT_FOUND);
    expect(
      await codeOf(
        call(makeTx([[row({ serial_code: 'X', product_item_id: 'other' })]]), {
          quantity: 1,
          serials: ['X'],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_WRONG_ITEM);
    expect(
      await codeOf(
        call(makeTx([[row({ serial_code: 'X', status: 'SOLD' })]]), {
          quantity: 1,
          serials: ['X'],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_NOT_AVAILABLE);
    expect(
      await codeOf(
        call(makeTx([[row({ serial_code: 'X', location_id: 'elsewhere' })]]), {
          quantity: 1,
          serials: ['X'],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_NOT_AVAILABLE);
    expect(
      await codeOf(call(makeTx(), { quantity: 2, serials: ['X', 'X'] })),
    ).toBe(ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST);
    expect(
      await codeOf(call(makeTx(), { quantity: 1, serials: ['X', 'Y'] })),
    ).toBe(ErrorCode.STOCK_UNIT_COUNT_EXCEEDS);
  });

  it('lô may riêng của dòng khác làm serial không dùng được', async () => {
    const tx = makeTx([
      [row({ serial_code: 'X', lot_order_item_id: 'other-oi' })],
    ]);
    expect(
      await codeOf(
        call(tx, { quantity: 1, serials: ['X'], orderItemId: 'oi1' }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_NOT_AVAILABLE);
  });

  it('thiếu chiếc thì 409 STOCK_UNIT_STATE_CONFLICT', async () => {
    const tx = makeTx([[row()]]);
    expect(await codeOf(call(tx, { quantity: 2 }))).toBe(
      ErrorCode.STOCK_UNIT_STATE_CONFLICT,
    );
  });
});

describe('StockUnitLedger.leave', () => {
  it('đổi trạng thái có điều kiện, ghi sự kiện autoAssigned theo chiếc không quét', async () => {
    const tx = makeTx();
    const pick = {
      tenantId: 't',
      productItemId: 'item',
      locationId: 'loc',
      fromStatus: 'IN_STOCK' as const,
      units: [
        {
          id: 'a',
          unitNo: 1,
          serialCode: 'S-U1',
          lotId: 'L',
          locationId: 'loc',
          storageNodeId: 'bin',
          scanned: true,
        },
        {
          id: 'b',
          unitNo: 2,
          serialCode: 'S-U2',
          lotId: 'L',
          locationId: 'loc',
          storageNodeId: null,
          scanned: false,
        },
      ],
      pinnedLots: [{ lotId: 'L', quantity: 2 }],
    };
    await ledger.leave(tx as never, pick, {
      type: 'SHIP',
      toStatus: 'SOLD',
      ref: { type: 'ORDER', id: 'o1' },
    });
    const upd = tx.stockUnit.updateMany.mock.calls[0][0];
    expect(upd.where.status).toBe('IN_STOCK');
    expect(upd.data).toMatchObject({
      status: 'SOLD',
      locationId: null,
      storageNodeId: null,
    });
    const events = tx.stockUnitEvent.createMany.mock.calls[0][0].data;
    expect(
      events.map((e: { autoAssigned: boolean }) => e.autoAssigned),
    ).toEqual([false, true]);
    expect(events[0]).toMatchObject({
      fromStorageNodeId: 'bin',
      fromLocationId: 'loc',
    });
  });

  it('lệch count thì 409', async () => {
    const tx = makeTx();
    tx.stockUnit.updateMany.mockResolvedValue({ count: 0 });
    const pick = {
      tenantId: 't',
      productItemId: 'item',
      locationId: 'loc',
      fromStatus: 'IN_STOCK' as const,
      units: [
        {
          id: 'a',
          unitNo: 1,
          serialCode: 'S-U1',
          lotId: 'L',
          locationId: 'loc',
          storageNodeId: null,
          scanned: false,
        },
      ],
      pinnedLots: [],
    };
    expect(
      await codeOf(
        ledger.leave(tx as never, pick, {
          type: 'SHIP',
          toStatus: 'SOLD',
          ref: { type: 'ORDER', id: 'o1' },
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_STATE_CONFLICT);
  });
});

describe('StockUnitLedger.restore / mint', () => {
  it('restore đưa chiếc theo trace, tăng transferCount và sinh phần thiếu', async () => {
    const tx = makeTx([[{ unit_seq: 5, sku: 'SKU', product_code: 'SP1' }]]);
    tx.stockUnit.findMany.mockResolvedValue([
      {
        id: 'u1',
        lotId: 'L',
        status: 'IN_TRANSIT',
        locationId: null,
        storageNodeId: null,
        orderItemId: null,
      },
    ]);
    const res = await ledger.restore(tx as never, {
      tenantId: 't',
      productItemId: 'item',
      candidates: [{ id: 'u1' }],
      trace: { placed: [{ fromLotId: 'L', toLotId: 'L2', quantity: 3 }] },
      toLocationId: 'dest',
      isSellable: true,
      type: 'TRANSFER_IN',
      countTransfer: true,
      ref: { type: 'STOCK_MOVEMENT', id: 'm1' },
    });
    expect(res).toEqual({ restored: 1, minted: 2 });
    const upd = tx.stockUnit.updateMany.mock.calls[0][0];
    expect(upd.where.status).toBe('IN_TRANSIT');
    expect(upd.data).toMatchObject({
      lotId: 'L2',
      locationId: 'dest',
      transferCount: { increment: 1 },
    });
    const created = tx.stockUnit.createMany.mock.calls[0][0].data;
    expect(
      created.map(
        (c: {
          unitNo: number;
          serialCode: string;
          lotId: string;
          transferCount: number;
        }) => [c.unitNo, c.serialCode, c.lotId, c.transferCount],
      ),
    ).toEqual([
      [4, 'SKU-U4', 'L2', 1],
      [5, 'SKU-U5', 'L2', 1],
    ]);
    const events = tx.stockUnitEvent.createMany.mock.calls.flatMap(
      (c) => c[0].data as { autoAssigned: boolean }[],
    );
    expect(events.map((e) => e.autoAssigned)).toEqual([false, true, true]);
  });

  it('restore với chiếc không nằm trong trace thì 409', async () => {
    const tx = makeTx();
    tx.stockUnit.findMany.mockResolvedValue([
      {
        id: 'u1',
        lotId: 'ZZ',
        status: 'SOLD',
        locationId: null,
        storageNodeId: null,
        orderItemId: 'oi',
      },
    ]);
    expect(
      await codeOf(
        ledger.restore(tx as never, {
          tenantId: 't',
          productItemId: 'item',
          candidates: [{ id: 'u1' }],
          trace: { placed: [{ fromLotId: 'L', toLotId: 'L', quantity: 1 }] },
          toLocationId: 'dest',
          isSellable: true,
          type: 'RETURN',
          ref: { type: 'ORDER', id: 'o' },
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_STATE_CONFLICT);
  });

  it('mint đặt đúng unitNo, serialCode và cờ autoAssigned', async () => {
    const tx = makeTx([[{ unit_seq: 12, sku: null, product_code: 'SP9' }]]);
    const { unitIds } = await ledger.mint(tx as never, {
      tenantId: 't',
      productItemId: 'item',
      lotId: 'L',
      locationId: 'loc',
      quantity: 2,
      isSellable: false,
      type: 'RECEIVE',
      ref: { type: 'STOCK_MOVEMENT', id: 'm' },
      autoAssigned: false,
    });
    expect(unitIds).toHaveLength(2);
    const created = tx.stockUnit.createMany.mock.calls[0][0].data;
    expect(
      created.map((c: { unitNo: number; serialCode: string }) => [
        c.unitNo,
        c.serialCode,
      ]),
    ).toEqual([
      [11, 'SP9-U11'],
      [12, 'SP9-U12'],
    ]);
    expect(created[0]).toMatchObject({
      status: 'IN_STOCK',
      isSellable: false,
      transferCount: 0,
    });
    const ev = tx.stockUnitEvent.createMany.mock.calls[0][0].data;
    expect(ev[0]).toMatchObject({
      type: 'RECEIVE',
      fromStatus: null,
      toStatus: 'IN_STOCK',
      autoAssigned: false,
    });
    expect(ev.map((e: { unitId: string }) => e.unitId)).toEqual(unitIds);
  });
});
