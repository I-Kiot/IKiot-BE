import { ErrorCode } from '../../common/errors/error-codes';
import {
  posSerialPlan,
  posUnitProblem,
  serialsReservedElsewhere,
} from './pos-serials';

describe('posSerialPlan', () => {
  // Giỏ: ghế lẻ (SERIAL) x2, đèn lẻ (không SERIAL) x1, combo bộ bàn x1 gồm 4 ghế (SERIAL) + 1 bàn (không SERIAL).
  const rows = [
    { id: 'chair', productItemId: 'GHE', lineType: 'PRODUCT', quantity: 2 },
    { id: 'lamp', productItemId: 'DEN', lineType: 'PRODUCT', quantity: 1 },
    { id: 'combo', productItemId: 'BO', lineType: 'COMBO', quantity: 1 },
    {
      id: 'combo-chair',
      productItemId: 'GHE',
      lineType: 'COMBO_COMPONENT',
      parentItemId: 'combo',
      quantity: 4,
    },
    {
      id: 'combo-table',
      productItemId: 'BAN',
      lineType: 'COMBO_COMPONENT',
      parentItemId: 'combo',
      quantity: 1,
    },
  ];
  const serialIds = new Set(['GHE']);

  const codeOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return (error as { response?: { code?: string } }).response?.code;
    }
    return undefined;
  };

  it('accepts no serials at all (everything auto-assigned)', () => {
    expect(posSerialPlan([{}, {}, {}], rows, serialIds).size).toBe(0);
  });

  it('maps loose and combo-component serials onto their rows, trimmed', () => {
    const plan = posSerialPlan(
      [
        { serials: [' S1 '] },
        {},
        {
          componentSerials: [{ productItemId: 'GHE', serials: ['S2', 'S3'] }],
        },
      ],
      rows,
      serialIds,
    );
    expect(plan.get('chair')).toEqual(['S1']);
    expect(plan.get('combo-chair')).toEqual(['S2', 'S3']);
    expect(serialsReservedElsewhere(plan, 'chair')).toEqual(['S2', 'S3']);
  });

  it('refuses serials on a line that is not serial-tracked', () => {
    expect(
      codeOf(() => posSerialPlan([{}, { serials: ['X'] }], rows, serialIds)),
    ).toBe(ErrorCode.BAD_REQUEST);
    expect(
      codeOf(() =>
        posSerialPlan(
          [
            {},
            {},
            { componentSerials: [{ productItemId: 'BAN', serials: ['X'] }] },
          ],
          rows,
          serialIds,
        ),
      ),
    ).toBe(ErrorCode.BAD_REQUEST);
  });

  it('refuses component serials on a non-combo line or for a SKU outside the combo', () => {
    expect(
      codeOf(() =>
        posSerialPlan(
          [{ componentSerials: [{ productItemId: 'GHE', serials: ['X'] }] }],
          rows,
          serialIds,
        ),
      ),
    ).toBe(ErrorCode.BAD_REQUEST);
    expect(
      codeOf(() =>
        posSerialPlan(
          [
            {},
            {},
            { componentSerials: [{ productItemId: 'KHAC', serials: ['X'] }] },
          ],
          rows,
          serialIds,
        ),
      ),
    ).toBe(ErrorCode.BAD_REQUEST);
  });

  it('refuses more serials than the line quantity', () => {
    expect(
      codeOf(() =>
        posSerialPlan([{ serials: ['A', 'B', 'C'] }], rows, serialIds),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_COUNT_EXCEEDS);
  });

  it('refuses one serial on two lines', () => {
    expect(
      codeOf(() =>
        posSerialPlan(
          [
            { serials: ['S1'] },
            {},
            { componentSerials: [{ productItemId: 'GHE', serials: ['S1'] }] },
          ],
          rows,
          serialIds,
        ),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST);
  });
});

describe('posUnitProblem', () => {
  const unit = (over: Record<string, unknown> = {}) => ({
    status: 'IN_STOCK',
    locationId: 'BR1',
    lot: { isSellable: true, orderItemId: null },
    ...over,
  });

  it('an in-stock, sellable, ordinary unit at the branch sells', () => {
    expect(posUnitProblem(unit(), 'BR1')).toBeNull();
  });

  it.each([
    [
      'already sold',
      unit({ status: 'SOLD', locationId: null }),
      'NOT_IN_STOCK',
    ],
    ['packed for an order', unit({ status: 'PACKED' }), 'NOT_IN_STOCK'],
    ['at another branch', unit({ locationId: 'BR2' }), 'OTHER_BRANCH'],
    [
      'damaged',
      unit({ lot: { isSellable: false, orderItemId: null } }),
      'DAMAGED',
    ],
    [
      'made for an order',
      unit({ lot: { isSellable: true, orderItemId: 'OI1' } }),
      'MADE_FOR_ORDER',
    ],
  ])('%s', (_label, value, problem) => {
    expect(posUnitProblem(value, 'BR1')).toBe(problem);
  });
});
