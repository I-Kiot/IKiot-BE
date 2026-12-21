import {
  deliveryOvershoots,
  nextProductionDeliveryCode,
  ProductionDeliveryService,
} from './production-deliveries.service';
import type { AuthUser } from '../../common/types/auth-user.type';

describe('deliveryOvershoots', () => {
  const lines = [
    { id: 'a', quantity: 10, receivedQuantity: 4 },
    { id: 'b', quantity: 2, receivedQuantity: 0 },
  ];

  it('lets a short delivery through', () => {
    expect(
      deliveryOvershoots(lines, new Map(), [
        { productionRequestItemId: 'a', quantity: 3 },
      ]),
    ).toEqual([]);
  });

  it('allows exactly what is left', () => {
    expect(
      deliveryOvershoots(lines, new Map(), [
        { productionRequestItemId: 'a', quantity: 6 },
        { productionRequestItemId: 'b', quantity: 2 },
      ]),
    ).toEqual([]);
  });

  it('counts what other notes already announced', () => {
    expect(
      deliveryOvershoots(lines, new Map([['a', 5]]), [
        { productionRequestItemId: 'a', quantity: 2 },
      ]),
    ).toEqual([{ lineId: 'a', room: 1 }]);
  });

  it('reports every line over, never a negative room', () => {
    expect(
      deliveryOvershoots(
        [{ id: 'a', quantity: 3, receivedQuantity: 3 }, ...lines.slice(1)],
        new Map([['a', 1]]),
        [
          { productionRequestItemId: 'a', quantity: 1 },
          { productionRequestItemId: 'b', quantity: 3 },
        ],
      ),
    ).toEqual([
      { lineId: 'a', room: 0 },
      { lineId: 'b', room: 2 },
    ]);
  });
});

describe('nextProductionDeliveryCode', () => {
  it('starts at 1', () => {
    expect(nextProductionDeliveryCode(null)).toBe('PGX000001');
  });
  it('follows the highest code, stepping on retries', () => {
    expect(nextProductionDeliveryCode('PGX000041')).toBe('PGX000042');
    expect(nextProductionDeliveryCode('PGX000041', 3)).toBe('PGX000044');
  });
  it('ignores a code of another shape', () => {
    expect(nextProductionDeliveryCode('YCSX000009')).toBe('PGX000001');
  });
});

// Trang "Xưởng của tôi": yêu cầu gửi gần nhất đứng đầu, id làm khoá phụ để các trang không lặp hay sót dòng.
describe('ProductionDeliveryService.listForWorkshop', () => {
  it('orders requests by newest sentAt, then id', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      productionRequest: { findMany, count: jest.fn().mockResolvedValue(0) },
    };
    const service = new ProductionDeliveryService(
      prisma as never,
      { toResponse: jest.fn() } as never,
      {} as never,
      {} as never,
    );
    const user = { tenantId: 't1', workshopId: 'w1' } as AuthUser;

    await service.listForWorkshop(user, { page: 1, limit: 10 } as never);

    expect(findMany.mock.calls[0][0].orderBy).toEqual([
      { sentAt: { sort: 'desc', nulls: 'last' } },
      { id: 'desc' },
    ]);
  });
});
