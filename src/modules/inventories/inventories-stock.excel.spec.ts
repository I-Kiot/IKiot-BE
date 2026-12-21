import { BadRequestException } from '@nestjs/common';
import { InventoryService } from './inventories.service';
import { crossedLowStock } from './low-stock';

// Sheet Excel "Inventory" - crossedLowStock, deductStock (UTC001-UTC013); adjustStock (UTC014-UTC017) đã bị gỡ khỏi service.
const level = (stock: number, minStock: number, lockedStock = 0) => ({
  stock,
  minStock,
  lockedStock,
});

describe('Excel sheet Inventory - crossedLowStock', () => {
  it('UTC001: no inventory line gives null', () => {
    expect(crossedLowStock(null, -5)).toBeNull();
  });
  it('UTC002: a stock increase gives null', () => {
    expect(crossedLowStock(level(5, 10), 20)).toBeNull();
  });
  it('UTC003: a zero delta gives null', () => {
    expect(crossedLowStock(level(8, 10), 0)).toBeNull();
  });
  it('UTC004: minStock 0 switches the alert off', () => {
    expect(crossedLowStock(level(5, 0), -3)).toBeNull();
  });
  it('UTC005: a negative minStock switches the alert off', () => {
    expect(crossedLowStock(level(5, -1), -3)).toBeNull();
  });
  it('UTC006: falling from 12 to 9 under a threshold of 10 warns', () => {
    const after = level(9, 10);
    expect(crossedLowStock(after, -3)).toBe(after);
  });
  it('UTC007: already below the threshold stays quiet', () => {
    expect(crossedLowStock(level(3, 10), -2)).toBeNull();
  });
  it('UTC008: landing exactly on the threshold warns', () => {
    const after = level(10, 10);
    expect(crossedLowStock(after, -3)).toBe(after);
  });
});

describe('Excel sheet Inventory - deductStock', () => {
  let service: any;
  let tx: any;
  const ledger = {
    type: 'SALE',
    referenceType: 'ORDER',
    referenceId: 'O1',
  } as never;
  const args = (productItemId: string, quantity: number) => ({
    tenantId: 'T1',
    locationId: 'BR-01',
    productItemId,
    quantity,
    label: 'AO-THUN-M-DEN',
    ledger,
  });

  beforeEach(() => {
    tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn(),
      inventory: { findFirst: jest.fn(), findFirstOrThrow: jest.fn() },
      inventoryLot: { update: jest.fn().mockResolvedValue({}) },
    };
    service = new InventoryService({} as never, {} as never, {} as never);
    jest.spyOn(service, 'writeLedger').mockResolvedValue(undefined);
  });

  it.each([
    ['UTC009', 0],
    ['UTC010', -5],
  ])('%s: quantity %i is rejected before touching stock', async (_id, qty) => {
    await expect(service.deductStock(tx, args('PI-010', qty))).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.deductStock(tx, args('PI-010', qty)),
    ).rejects.toMatchObject({
      response: {
        message: 'The quantity must be a whole number greater than 0',
      },
    });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('UTC011: asking for more than the shelf holds is refused', async () => {
    tx.$executeRaw.mockResolvedValue(0);
    tx.inventory.findFirst.mockResolvedValue({ stock: 5, lockedStock: 0 });
    await expect(
      service.deductStock(tx, args('PI-010', 10)),
    ).rejects.toMatchObject({
      response: {
        message: 'Not enough stock for AO-THUN-M-DEN: 10 needed, 5 available',
      },
    });
  });

  it('UTC012: taking exactly the stock leaves zero', async () => {
    tx.inventory.findFirstOrThrow.mockResolvedValue({ stock: 0 });
    tx.$queryRaw.mockResolvedValue([
      {
        id: 'LOT1',
        remaining_quantity: 10,
        received_at: new Date('2026-01-01'),
        order_item_id: null,
        unit_cost: 100,
      },
    ]);
    const res = await service.deductStock(tx, args('PI-011', 10));
    expect(res.stock).toBe(0);
    expect(tx.inventoryLot.update).toHaveBeenCalledWith({
      where: { id: 'LOT1' },
      data: { remainingQuantity: { decrement: 10 } },
    });
  });

  it('UTC013: taking part of the stock leaves the rest', async () => {
    tx.inventory.findFirstOrThrow.mockResolvedValue({ stock: 7 });
    tx.$queryRaw.mockResolvedValue([
      {
        id: 'LOT1',
        remaining_quantity: 10,
        received_at: new Date('2026-01-01'),
        order_item_id: null,
        unit_cost: 100,
      },
    ]);
    const res = await service.deductStock(tx, args('PI-012', 3));
    expect(res.stock).toBe(7);
    expect(tx.inventoryLot.update).toHaveBeenCalledWith({
      where: { id: 'LOT1' },
      data: { remainingQuantity: { decrement: 3 } },
    });
  });

  // adjustStock không còn trong InventoryService; điều chỉnh tồn đi qua phiếu StockMovement.
  describe('adjustStock (removed from the service)', () => {
    it.skip('UTC014: a zero delta returns null', () => undefined);
    it.skip('UTC015: a missing record is created with the delta', () =>
      undefined);
    it.skip('UTC016: no branch and no warehouse is rejected', () => undefined);
    it.skip('UTC017: a warehouse record is decreased by the delta', () =>
      undefined);
  });
});
