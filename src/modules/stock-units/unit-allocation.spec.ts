import { ErrorCode } from '../../common/errors/error-codes';
import {
  groupPinnedLots,
  mapByTrace,
  orderForAutoPick,
  validateSerialBatch,
} from './unit-allocation';

const day = (n: number) => new Date(Date.UTC(2026, 9, n));
const u = (
  id: string,
  unitNo: number,
  lotId: string,
  receivedOn: number,
  lotOrderItemId: string | null = null,
) => ({ id, unitNo, lotId, lotReceivedAt: day(receivedOn), lotOrderItemId });

describe('groupPinnedLots', () => {
  it('gom theo lô, giữ thứ tự xuất hiện', () => {
    expect(
      groupPinnedLots([{ lotId: 'b' }, { lotId: 'a' }, { lotId: 'b' }]),
    ).toEqual([
      { lotId: 'b', quantity: 2 },
      { lotId: 'a', quantity: 1 },
    ]);
    expect(groupPinnedLots([])).toEqual([]);
  });
});

describe('orderForAutoPick', () => {
  const units = [
    u('1', 2, 'lot-new', 5),
    u('2', 1, 'lot-new', 5),
    u('3', 3, 'lot-old', 1),
    u('4', 1, 'lot-own', 9, 'oi-1'),
    u('5', 1, 'lot-other', 0, 'oi-2'),
  ];

  it('lô may riêng của dòng đơn trước, rồi lô chung theo receivedAt, trong lô theo unitNo', () => {
    expect(orderForAutoPick(units, 'oi-1').map((x) => x.id)).toEqual([
      '4',
      '3',
      '2',
      '1',
    ]);
  });

  it('không có dòng đơn thì bỏ mọi lô may riêng', () => {
    expect(orderForAutoPick(units).map((x) => x.id)).toEqual(['3', '2', '1']);
  });

  it('cùng receivedAt thì theo id lô', () => {
    const r = orderForAutoPick([u('a', 1, 'lot-b', 1), u('b', 1, 'lot-a', 1)]);
    expect(r.map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('không đổi mảng đầu vào', () => {
    const copy = [...units];
    orderForAutoPick(units, 'oi-1');
    expect(units).toEqual(copy);
  });
});

describe('mapByTrace', () => {
  it('chiếc đi theo lô đích của trace', () => {
    const r = mapByTrace(
      [
        { id: 'u1', lotId: 'A' },
        { id: 'u2', lotId: 'A' },
        { id: 'u3', lotId: 'B' },
      ],
      {
        placed: [
          { fromLotId: 'A', toLotId: 'A2', quantity: 1 },
          { fromLotId: 'A', toLotId: 'A', quantity: 1 },
          { fromLotId: 'B', toLotId: 'B', quantity: 1 },
        ],
      },
    );
    expect(r.assignments).toEqual([
      { unitId: 'u1', toLotId: 'A2' },
      { unitId: 'u2', toLotId: 'A' },
      { unitId: 'u3', toLotId: 'B' },
    ]);
    expect(r.mint).toEqual([]);
    expect(r.unmatched).toEqual([]);
  });

  it('phần thiếu chiếc trả số cần sinh theo lô đích, kể cả nhánh fromLotId null', () => {
    const r = mapByTrace([{ id: 'u1', lotId: 'A' }], {
      placed: [
        { fromLotId: 'A', toLotId: 'A', quantity: 3 },
        { fromLotId: null, toLotId: 'N', quantity: 2 },
      ],
    });
    expect(r.assignments).toEqual([{ unitId: 'u1', toLotId: 'A' }]);
    expect(r.mint).toEqual([
      { lotId: 'A', quantity: 2 },
      { lotId: 'N', quantity: 2 },
    ]);
  });

  it('chiếc dư hoặc lô gốc lạ vào unmatched', () => {
    const r = mapByTrace(
      [
        { id: 'u1', lotId: 'A' },
        { id: 'u2', lotId: 'A' },
        { id: 'u3', lotId: 'Z' },
      ],
      { placed: [{ fromLotId: 'A', toLotId: 'A', quantity: 1 }] },
    );
    expect(r.unmatched).toEqual(['u2', 'u3']);
  });

  it('không đổi trace đầu vào', () => {
    const trace = { placed: [{ fromLotId: 'A', toLotId: 'A', quantity: 1 }] };
    mapByTrace([{ id: 'u1', lotId: 'A' }], trace);
    expect(trace.placed[0].quantity).toBe(1);
  });
});

describe('validateSerialBatch', () => {
  it('hợp lệ trả null', () => {
    expect(validateSerialBatch(['a', 'b'], 2)).toBeNull();
    expect(validateSerialBatch([], 0)).toBeNull();
  });

  it('trùng trong yêu cầu', () => {
    expect(validateSerialBatch(['a', 'b', 'a'], 5)).toEqual({
      code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
      duplicates: ['a'],
    });
  });

  it('vượt số lượng', () => {
    expect(validateSerialBatch(['a', 'b', 'c'], 2)).toEqual({
      code: ErrorCode.STOCK_UNIT_COUNT_EXCEEDS,
      max: 2,
    });
  });
});
