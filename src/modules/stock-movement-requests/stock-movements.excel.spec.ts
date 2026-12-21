import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { StockMovementService } from './stock-movement-requests.service';
import { crossedCreditWarning } from '../suppliers/credit-warning';

// Sheet Excel "StockMovement" - UTC001-UTC033.
describe('Excel sheet StockMovement - crossedCreditWarning', () => {
  it('UTC001: a zero credit limit never warns', () => {
    expect(crossedCreditWarning(500000, 1000000, 0)).toBe(false);
  });
  it('UTC002: a zero amount never warns', () => {
    expect(crossedCreditWarning(8000000, 0, 10000000)).toBe(false);
  });
  it('UTC003: a negative credit limit never warns', () => {
    expect(crossedCreditWarning(4000000, 1000000, -5000000)).toBe(false);
  });
  it('UTC004: reaching 75 percent of the limit warns', () => {
    expect(crossedCreditWarning(7500000, 500000, 10000000)).toBe(true);
  });
  it('UTC005: a debt already above the threshold does not warn again', () => {
    expect(crossedCreditWarning(9000000, 200000, 10000000)).toBe(false);
  });
  it('UTC006: a debt still below the threshold does not warn', () => {
    expect(crossedCreditWarning(7000000, 500000, 10000000)).toBe(false);
  });
});

const bodyOf = (error: unknown) =>
  (error as ConflictException).getResponse() as {
    code: string;
    message: string;
  };

async function expectRejects(
  run: Promise<unknown>,
  type: new (...args: never[]) => Error,
  message: string,
) {
  let caught: unknown;
  try {
    await run;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(type);
  expect(bodyOf(caught).message).toBe(message);
}

describe('Excel sheet StockMovement - movement flows', () => {
  const T = 'T1';
  const owner = {
    userId: 'U1',
    tenantId: T,
    systemRole: 'TENANT_OWNER',
  } as never;
  const staff = {
    userId: 'U9',
    tenantId: T,
    systemRole: 'STAFF',
    branchId: 'BR-01',
    warehouseId: null,
    permissions: new Set(),
  } as never;

  let prisma: any;
  let tx: any;
  let inventory: Record<string, jest.Mock>;
  let suppliers: Record<string, jest.Mock>;
  let units: Record<string, jest.Mock>;
  let service: StockMovementService;
  let row: any;

  const line = (
    productItemId: string,
    quantity: number,
    over: Record<string, unknown> = {},
  ) => ({
    id: `D-${productItemId}`,
    productItemId,
    quantity,
    importPrice: null,
    receivedQuantity: null,
    productItem: { id: productItemId, sku: productItemId, itemType: 'PRODUCT' },
    ...over,
  });

  const movement = (over: Record<string, unknown> = {}) => ({
    id: 'M1',
    tenantId: T,
    movementType: 'IMPORT',
    status: 'PENDING',
    fromSupplierId: null,
    fromLocation: { id: 'L-SRC', type: 'BRANCH' },
    toLocation: { id: 'L-DST', type: 'BRANCH' },
    details: [line('PI-030', 10)],
    ...over,
  });

  const given = (over: Record<string, unknown> = {}) => {
    row = movement(over);
    jest.spyOn(service as any, 'findRow').mockResolvedValue(row);
    tx.stockMovementRequest.findUniqueOrThrow.mockImplementation(async () => ({
      ...row,
      status: 'AFTER',
    }));
    return row;
  };

  beforeEach(() => {
    tx = {
      stockMovementRequest: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn(),
      },
      stockMovementRequestItem: { update: jest.fn().mockResolvedValue({}) },
      inventory: { findFirst: jest.fn() },
      stockMovementItemUnit: { createMany: jest.fn(), updateMany: jest.fn() },
    };
    prisma = {
      $transaction: jest.fn().mockImplementation((fn) => fn(tx)),
      inventory: { findMany: jest.fn().mockResolvedValue([]) },
    };
    inventory = {
      openLot: jest
        .fn()
        .mockResolvedValue({ lotId: 'LOT1', inventory: { id: 'INV1' } }),
      returnDrawn: jest.fn().mockResolvedValue(undefined),
      deductStock: jest.fn().mockResolvedValue({ id: 'INV1' }),
      lowStockCrossing: jest.fn().mockReturnValue(null),
      notifyLowStock: jest.fn().mockResolvedValue(undefined),
    };
    suppliers = {
      charge: jest.fn().mockResolvedValue(null),
      notifyCreditWarning: jest.fn().mockResolvedValue(undefined),
    };
    units = {
      serialItemIds: jest.fn().mockResolvedValue(new Set()),
    };
    service = new StockMovementService(
      prisma,
      inventory as never,
      {} as never,
      suppliers as never,
      units as never,
    );
    jest.spyOn(service as any, 'groupSerials').mockResolvedValue(new Map());
    jest
      .spyOn(service as any, 'recordTransferLoss')
      .mockResolvedValue(undefined);
    jest.spyOn(service as any, 'notifyMovement').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'toResponse').mockImplementation((r) => r);
  });

  describe('receive', () => {
    const givenInTransit = (over: Record<string, unknown> = {}) =>
      given({ status: 'IN_TRANSIT', ...over });

    const receive = (lines: [string, number][], note?: string) =>
      service.receive(owner, 'M1', {
        details: lines.map(([productItemId, receivedQuantity]) => ({
          productItemId,
          receivedQuantity,
        })),
        note,
      } as never);

    it('UTC007: receiving a pending import marks it RECEIVED', async () => {
      givenInTransit();
      const res: any = await receive([['PI-030', 10]]);
      expect(res.status).toBe('AFTER');
      expect(tx.stockMovementRequest.updateMany.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ status: 'RECEIVED', receivedById: 'U1' }),
      );
      expect(inventory.openLot).toHaveBeenCalledTimes(1);
    });

    it('UTC008: an export that is not in transit cannot be received', async () => {
      givenInTransit({ movementType: 'EXPORT', status: 'PENDING' });
      await expectRejects(
        receive([['PI-030', 10]]),
        ConflictException,
        'This action is only valid while the movement is IN_TRANSIT (currently PENDING)',
      );
    });

    it('UTC009: a missing received quantity is refused', async () => {
      givenInTransit({
        details: [line('NUOC-MAM-500ML', 5), line('DAU-AN-1L', 10)],
      });
      await expectRejects(
        receive([['NUOC-MAM-500ML', 5]]),
        BadRequestException,
        'The received quantity is missing for DAU-AN-1L',
      );
    });

    it('UTC010: receiving more than was ordered is refused', async () => {
      givenInTransit({ details: [line('DAU-AN-1L', 10)] });
      await expectRejects(
        receive([['DAU-AN-1L', 15]]),
        BadRequestException,
        'The received quantity for DAU-AN-1L exceeds the 10 on the movement',
      );
    });

    it('UTC011: an empty receipt is refused', async () => {
      givenInTransit({ details: [line('PI-A', 5), line('PI-B', 5)] });
      await expectRejects(
        receive([
          ['PI-A', 0],
          ['PI-B', 0],
        ]),
        BadRequestException,
        'An empty receipt is not allowed: at least one item must have a received quantity above 0',
      );
    });

    it('UTC012: receiving a supplier import charges the supplier debt', async () => {
      givenInTransit({
        fromSupplierId: 'SUP-001',
        details: [line('PI-030', 20, { importPrice: 50000 })],
      });
      suppliers.charge.mockResolvedValue({ warning: true });
      await receive([['PI-030', 20]]);
      expect(inventory.openLot).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          productItemId: 'PI-030',
          quantity: 20,
          unitCost: 50000,
          supplierId: 'SUP-001',
        }),
      );
      expect(suppliers.charge).toHaveBeenCalledWith(
        tx,
        T,
        'SUP-001',
        1000000,
        ['PI-030'],
        expect.objectContaining({ actorId: 'U1' }),
      );
      expect(suppliers.notifyCreditWarning).toHaveBeenCalledWith(
        T,
        'U1',
        'SUP-001',
        { warning: true },
      );
    });

    it('UTC013: receiving a transfer in transit puts the stock back at the destination', async () => {
      givenInTransit({
        movementType: 'EXPORT',
        status: 'IN_TRANSIT',
        details: [line('PI-031', 30)],
      });
      await receive([['PI-031', 30]]);
      expect(inventory.returnDrawn).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          productItemId: 'PI-031',
          toLocationId: 'L-DST',
          quantity: 30,
        }),
      );
      expect(inventory.openLot).not.toHaveBeenCalled();
      expect(suppliers.charge).not.toHaveBeenCalled();
    });

    it('UTC014: an import without a supplier adds stock and no debt', async () => {
      givenInTransit({ details: [line('PI-032', 10)] });
      await receive([['PI-032', 10]]);
      expect(inventory.openLot).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ productItemId: 'PI-032', quantity: 10 }),
      );
      expect(suppliers.charge).not.toHaveBeenCalled();
    });

    it('UTC015: only the item with a received quantity gets stock', async () => {
      givenInTransit({ details: [line('PI-A', 10), line('PI-B', 20)] });
      await receive([
        ['PI-A', 0],
        ['PI-B', 20],
      ]);
      expect(inventory.openLot).toHaveBeenCalledTimes(1);
      expect(inventory.openLot.mock.calls[0][1]).toEqual(
        expect.objectContaining({ productItemId: 'PI-B', quantity: 20 }),
      );
    });
  });

  describe('approveAdjust', () => {
    /** Phiếu kiểm: `quantity` là số hệ thống, `receivedQuantity` là số đếm. */
    const stocktake = (
      lines: [string, number, number | null][],
      over: Record<string, unknown> = {},
    ) =>
      given({
        movementType: 'ADJUST',
        status: 'PENDING',
        toLocation: null,
        details: lines.map(([id, system, counted]) =>
          line(id, system, { receivedQuantity: counted }),
        ),
        ...over,
      });
    /** Tồn hiện tại khớp số hệ thống ghi trên phiếu (qua được kiểm "số đếm còn mới"). */
    const stockMatchesSystem = (lines: [string, number][]) =>
      prisma.inventory.findMany.mockResolvedValue(
        lines.map(([productItemId, stock]) => ({ productItemId, stock })),
      );

    it('UTC016: only a stocktake can be approved', async () => {
      given({ movementType: 'EXPORT' });
      await expectRejects(
        service.approveAdjust(owner, 'M1'),
        BadRequestException,
        'Only a stocktake can be approved this way',
      );
    });

    it('UTC017: a completed stocktake cannot be approved again', async () => {
      stocktake([['PI-040', 10, 8]], { status: 'COMPLETED' });
      await expectRejects(
        service.approveAdjust(owner, 'M1'),
        ConflictException,
        'This action is only valid while the movement is PENDING (currently COMPLETED)',
      );
    });

    it('UTC018: an item without a counted quantity is refused', async () => {
      stocktake([['PI-040', 10, null]]);
      stockMatchesSystem([['PI-040', 10]]);
      await expectRejects(
        service.approveAdjust(owner, 'M1'),
        BadRequestException,
        'The counted quantity is missing for PI-040',
      );
    });

    it('UTC019: a count equal to the system quantity needs no adjustment', async () => {
      stocktake([['PI-041', 50, 50]]);
      stockMatchesSystem([['PI-041', 50]]);
      await expectRejects(
        service.approveAdjust(owner, 'M1'),
        BadRequestException,
        'Nothing to adjust: the counted quantity matches the system for every item',
      );
    });

    it('UTC020: an adjustment that would take stock below zero is refused', async () => {
      stocktake([['PI-042', 10, 2]]);
      stockMatchesSystem([['PI-042', 10]]);
      tx.inventory.findFirst.mockResolvedValue({ stock: 5, lockedStock: 0 });
      await expectRejects(
        service.approveAdjust(owner, 'M1'),
        BadRequestException,
        'The adjustment takes PI-042 below 0 in stock (5 on hand, adjustment -8)',
      );
      expect(inventory.deductStock).not.toHaveBeenCalled();
    });

    it('UTC021: a shortage covered by current stock is deducted', async () => {
      stocktake([['PI-042', 10, 2]]);
      stockMatchesSystem([['PI-042', 10]]);
      tx.inventory.findFirst.mockResolvedValue({ stock: 8, lockedStock: 0 });
      await service.approveAdjust(owner, 'M1');
      expect(inventory.deductStock).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          productItemId: 'PI-042',
          quantity: 8,
          locationId: 'L-SRC',
        }),
      );
    });

    it('UTC022: a surplus opens a new lot for the difference', async () => {
      stocktake([['PI-043', 10, 12]]);
      stockMatchesSystem([['PI-043', 10]]);
      await service.approveAdjust(owner, 'M1');
      expect(inventory.openLot).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          productItemId: 'PI-043',
          quantity: 2,
          sourceType: 'ADJUSTMENT',
        }),
      );
    });

    it('UTC023: only the item whose count differs is adjusted', async () => {
      stocktake([
        ['PI-A', 10, 10],
        ['PI-B', 10, 13],
      ]);
      stockMatchesSystem([
        ['PI-A', 10],
        ['PI-B', 10],
      ]);
      await service.approveAdjust(owner, 'M1');
      expect(inventory.openLot).toHaveBeenCalledTimes(1);
      expect(inventory.openLot.mock.calls[0][1]).toEqual(
        expect.objectContaining({ productItemId: 'PI-B', quantity: 3 }),
      );
      expect(inventory.deductStock).not.toHaveBeenCalled();
    });
  });

  describe('ship', () => {
    it('UTC024: a draft movement cannot be shipped', async () => {
      given({ movementType: 'EXPORT', status: 'DRAFT' });
      await expectRejects(
        service.ship(owner, 'M1'),
        ConflictException,
        'This action is only valid while the movement is CLOSED or PENDING (currently DRAFT)',
      );
    });

    it('UTC025: shipping a closed export deducts the source stock and goes IN_TRANSIT', async () => {
      given({
        movementType: 'EXPORT',
        status: 'CLOSED',
        details: [line('PI-EXPORT-001', 15)],
      });
      await service.ship(owner, 'M1');
      expect(tx.stockMovementRequest.updateMany.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ status: 'IN_TRANSIT', shippedById: 'U1' }),
      );
      expect(inventory.deductStock).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          productItemId: 'PI-EXPORT-001',
          quantity: 15,
          locationId: 'L-SRC',
        }),
      );
    });

    it('UTC026: shipping a pending import only changes the status', async () => {
      given({ movementType: 'IMPORT', status: 'PENDING' });
      await service.ship(owner, 'M1');
      expect(
        tx.stockMovementRequest.updateMany.mock.calls[0][0].data.status,
      ).toBe('IN_TRANSIT');
      expect(inventory.deductStock).not.toHaveBeenCalled();
    });

    it('UTC027: shipping more than the source holds is refused', async () => {
      given({
        movementType: 'EXPORT',
        status: 'CLOSED',
        details: [line('PI-048', 50)],
      });
      inventory.deductStock.mockRejectedValue(
        new BadRequestException({
          code: 'INSUFFICIENT_STOCK',
          message: 'Not enough stock for PI-048: 50 needed, 10 left',
        }),
      );
      await expectRejects(
        service.ship(owner, 'M1'),
        BadRequestException,
        'Not enough stock for PI-048: 50 needed, 10 left',
      );
    });
  });

  describe('cancel', () => {
    it('UTC028: a user at neither end cannot cancel', async () => {
      given({
        movementType: 'EXPORT',
        status: 'PENDING',
        fromLocation: { id: 'BR-05', type: 'BRANCH' },
        toLocation: { id: 'BR-06', type: 'BRANCH' },
      });
      await expectRejects(
        service.cancel(staff, 'M1'),
        ForbiddenException,
        'You are not allowed to cancel this stock movement',
      );
    });

    it.each([
      ['UTC029', 'RECEIVED'],
      ['UTC030', 'COMPLETED'],
    ])('%s: a %s movement cannot be cancelled', async (_id, status) => {
      given({ movementType: 'EXPORT', status });
      await expectRejects(
        service.cancel(owner, 'M1'),
        ConflictException,
        `A stock movement cannot be cancelled while it is ${status}`,
      );
    });

    it('UTC031: cancelling an export in transit returns the deducted stock to the source', async () => {
      given({
        movementType: 'EXPORT',
        status: 'IN_TRANSIT',
        details: [line('PI-TRANSFER-001', 20)],
      });
      await service.cancel(owner, 'M1');
      expect(
        tx.stockMovementRequest.updateMany.mock.calls[0][0].data.status,
      ).toBe('CANCELLED');
      expect(inventory.returnDrawn).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          productItemId: 'PI-TRANSFER-001',
          toLocationId: 'L-SRC',
          quantity: 20,
        }),
      );
    });

    it('UTC032: cancelling an import in transit gives no stock back', async () => {
      given({ movementType: 'IMPORT', status: 'IN_TRANSIT' });
      await service.cancel(owner, 'M1');
      expect(
        tx.stockMovementRequest.updateMany.mock.calls[0][0].data.status,
      ).toBe('CANCELLED');
      expect(inventory.returnDrawn).not.toHaveBeenCalled();
    });

    it('UTC033: cancelling a pending export gives no stock back (nothing was deducted)', async () => {
      given({ movementType: 'EXPORT', status: 'PENDING' });
      await service.cancel(owner, 'M1');
      expect(
        tx.stockMovementRequest.updateMany.mock.calls[0][0].data.status,
      ).toBe('CANCELLED');
      expect(inventory.returnDrawn).not.toHaveBeenCalled();
    });
  });
});
