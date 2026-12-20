import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockMovementService } from './../src/modules/stock-movement-requests/stock-movement-requests.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import { ErrorCode } from './../src/common/errors/error-codes';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';
import { stockUnitViolations } from './helpers/stock-unit-invariants';

// Phiếu kho với SKU theo dõi từng chiếc: nhập, chuyển, huỷ, kiểm kê, đầu kỳ (Postgres thật).
describe('stock units on stock movements', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let movements: StockMovementService;
  let unitsService: StockUnitsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const branchId = randomUUID();
  const warehouseId = randomUUID();
  const supplierId = randomUUID();
  const productId = randomUUID();
  const item = randomUUID();
  const other = randomUUID();
  const plain = randomUUID();

  const owner: AuthUser = {
    userId,
    tenantId,
    systemRole: SystemRole.TENANT_OWNER,
    roleId: null,
    branchId: null,
    warehouseId: null,
    permissions: new Set(),
    shiftSupervision: null,
    email: null,
    displayName: 'Owner',
    phoneNumber: `trf-${userId}`,
  };

  const mkItem = (id: string, sku: string) =>
    prisma.productItem.create({
      data: {
        id,
        tenantId,
        productId,
        productName: 'Ghế',
        productCode: `PC-${sku}`,
        sku,
        retailPrice: 500,
        costPrice: 80,
      },
    });

  const codeOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return null;
    } catch (error) {
      return (error as { response?: { code?: string } }).response?.code ?? null;
    }
  };

  const units = (productItemId = item) =>
    prisma.stockUnit.findMany({
      where: { tenantId, productItemId },
      orderBy: { unitNo: 'asc' },
    });
  const unitByCode = (serialCode: string) =>
    prisma.stockUnit.findFirstOrThrow({ where: { tenantId, serialCode } });
  const eventsOf = (unitId: string, type?: string) =>
    prisma.stockUnitEvent.findMany({
      where: { unitId, ...(type ? { type } : {}) },
      orderBy: { createdAt: 'asc' },
    });
  const noViolations = async () =>
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);

  async function closedTransfer(
    type: 'EXPORT' | 'RETURN',
    from: string,
    to: string,
    productItemId: string,
    quantity: number,
  ) {
    const created = await movements.create(owner, {
      movementType: type,
      fromLocationId: from,
      toLocationId: to,
      details: [{ productItemId, quantity }],
    });
    await movements.open(owner, created.id);
    await movements.close(owner, created.id);
    return created.id;
  }

  async function stocktake(
    locationId: string,
    productItemId: string,
    counted: number,
  ) {
    const created = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: locationId,
      details: [{ productItemId, receivedQuantity: counted }],
    });
    await movements.approveAdjust(owner, created.id);
    return created.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    movements = app.get(StockMovementService);
    unitsService = app.get(StockUnitsService);

    await prisma.tenant.create({
      data: { id: tenantId, name: 'trf-units-e2e' },
    });
    await prisma.user.create({
      data: {
        id: userId,
        tenantId,
        phoneNumber: owner.phoneNumber,
        systemRole: SystemRole.TENANT_OWNER,
      },
    });
    for (const [id, type] of [
      [branchId, 'BRANCH'],
      [warehouseId, 'WAREHOUSE'],
    ] as const) {
      await prisma.location.create({
        data: { id, tenantId, name: `${type} trf`, type },
      });
    }
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.warehouse.create({
      data: { id: warehouseId, tenantId, locationId: warehouseId },
    });
    await prisma.supplier.create({
      data: { id: supplierId, tenantId, supplierName: 'NCC trf' },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Ghế' },
    });
    await mkItem(item, 'TRF-01');
    await mkItem(other, 'TRF-02');
    await mkItem(plain, 'TRF-PLAIN');
    // Bật SERIAL khi chưa có lô nào: mọi chiếc về sau do phiếu kho sinh ra.
    await unitsService.setTracking(tenantId, userId, item, 'SERIAL');
    await unitsService.setTracking(tenantId, userId, other, 'SERIAL');
  });

  afterAll(async () => {
    try {
      if (!prisma) return;
      const where = { tenantId };
      await prisma.stockMovementItemUnit.deleteMany({
        where: { unit: { tenantId } },
      });
      await prisma.stockUnitEvent.deleteMany({ where });
      await prisma.stockUnit.deleteMany({ where });
      await prisma.inventoryTransaction.deleteMany({ where });
      await prisma.inventoryLot.deleteMany({
        where: { tenantId, parentLotId: { not: null } },
      });
      await prisma.inventoryLot.deleteMany({ where });
      await prisma.stockMovementRequest.deleteMany({ where });
      await prisma.inventory.deleteMany({ where });
      await prisma.notification.deleteMany({ where });
      await prisma.auditLog.deleteMany({ where });
      await prisma.productItemSupplier.deleteMany({ where: { supplierId } });
      await prisma.supplier.deleteMany({ where });
      await prisma.productItem.deleteMany({ where });
      await prisma.product.deleteMany({ where });
      await prisma.branch.deleteMany({ where });
      await prisma.warehouse.deleteMany({ where });
      await prisma.location.deleteMany({ where });
      await prisma.user.deleteMany({ where });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    } finally {
      await app?.close();
    }
  });

  it('receiving a supplier import mints one RECEIVE unit per piece', async () => {
    const created = await movements.create(owner, {
      movementType: 'IMPORT',
      fromSupplierId: supplierId,
      toLocationId: warehouseId,
      details: [{ productItemId: item, quantity: 3, importPrice: 100 }],
    });
    await movements.ship(owner, created.id);
    // Phiếu nhập không nhận serial.
    expect(
      await codeOf(
        movements.receive(owner, created.id, {
          details: [{ productItemId: item, receivedQuantity: 3 }],
          serials: ['TRF-01-U1'],
        }),
      ),
    ).toBe(ErrorCode.VALIDATION_FAILED);
    await movements.receive(owner, created.id, {
      details: [{ productItemId: item, receivedQuantity: 3 }],
    });

    const rows = await units();
    expect(rows.map((u) => u.serialCode)).toEqual([
      'TRF-01-U1',
      'TRF-01-U2',
      'TRF-01-U3',
    ]);
    expect(rows.every((u) => u.status === 'IN_STOCK')).toBe(true);
    expect(rows.every((u) => u.locationId === warehouseId)).toBe(true);
    const ev = await eventsOf(rows[0].id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: 'RECEIVE', autoAssigned: true });
    await noViolations();
  });

  it('ships a transfer: scanned and auto-picked units go IN_TRANSIT, bad serials are refused', async () => {
    // Một chiếc của SKU khác để thử serial sai SKU.
    await stocktake(warehouseId, other, 1);
    const t1 = await closedTransfer('EXPORT', warehouseId, branchId, item, 3);
    const t2 = await closedTransfer('EXPORT', warehouseId, branchId, item, 1);

    expect(
      await codeOf(
        movements.ship(owner, t1, { serials: ['TRF-02-U1', 'TRF-01-U1'] }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_WRONG_ITEM);
    expect(
      await codeOf(
        movements.ship(owner, t1, { serials: ['TRF-01-U1', 'TRF-01-U1'] }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST);
    expect(
      await codeOf(movements.ship(owner, t1, { serials: ['TRF-01-U99'] })),
    ).toBe(ErrorCode.STOCK_UNIT_NOT_FOUND);
    // Lần lỗi không để lại dấu vết: phiếu vẫn CLOSED, chiếc vẫn IN_STOCK.
    expect((await units()).every((u) => u.status === 'IN_STOCK')).toBe(true);

    const shipped = await movements.ship(owner, t1, {
      serials: ['TRF-01-U1', 'TRF-01-U2'],
    });
    expect(shipped.status).toBe('IN_TRANSIT');
    const line = shipped.details[0];
    expect(line.trackingMode).toBe('SERIAL');
    expect(line.units.map((u) => [u.serialCode, u.scanned])).toEqual([
      ['TRF-01-U1', true],
      ['TRF-01-U2', true],
      ['TRF-01-U3', false],
    ]);
    const u3 = await unitByCode('TRF-01-U3');
    expect(u3).toMatchObject({ status: 'IN_TRANSIT', locationId: null });
    const out = await eventsOf(u3.id, 'TRANSFER_OUT');
    expect(out[0]).toMatchObject({
      autoAssigned: true,
      toStatus: 'IN_TRANSIT',
    });
    const u1 = await unitByCode('TRF-01-U1');
    expect((await eventsOf(u1.id, 'TRANSFER_OUT'))[0].autoAssigned).toBe(false);

    // Chiếc đang chuyển không xuất lần nữa được.
    expect(
      await codeOf(movements.ship(owner, t2, { serials: ['TRF-01-U1'] })),
    ).toBe(ErrorCode.STOCK_UNIT_NOT_AVAILABLE);
    await movements.cancel(owner, t2);
    await noViolations();
  });

  it('receiving short marks the missing unit LOST and moves the rest to a child lot', async () => {
    const t1 = (
      await prisma.stockMovementRequest.findFirstOrThrow({
        where: { tenantId, status: 'IN_TRANSIT', movementType: 'EXPORT' },
      })
    ).id;
    const detail = [{ productItemId: item, receivedQuantity: 2 }];
    // Quét 1 chiếc nhưng nhận 2.
    expect(
      await codeOf(
        movements.receive(owner, t1, {
          details: detail,
          serials: ['TRF-01-U1'],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_COUNT_MISMATCH);
    expect((await unitByCode('TRF-01-U1')).status).toBe('IN_TRANSIT');

    const received = await movements.receive(owner, t1, {
      details: detail,
      serials: ['TRF-01-U1', 'TRF-01-U2'],
    });
    const rows = await units();
    const [r1, r2, r3] = rows;
    expect(
      [r1, r2].map((u) => [u.status, u.transferCount, u.locationId]),
    ).toEqual([
      ['IN_STOCK', 1, branchId],
      ['IN_STOCK', 1, branchId],
    ]);
    expect(r3).toMatchObject({ status: 'LOST', transferCount: 0 });
    // Chiếc nhận nằm ở lô con tại chi nhánh.
    const lot = await prisma.inventoryLot.findUniqueOrThrow({
      where: { id: r1.lotId },
    });
    expect(lot).toMatchObject({ locationId: branchId });
    expect(lot.parentLotId).not.toBeNull();
    expect(r3.lotId).toBe(lot.parentLotId);
    expect((await eventsOf(r3.id, 'TRANSFER_LOSS')).length).toBe(1);

    const line = received.details[0];
    const by = Object.fromEntries(line.units.map((u) => [u.serialCode, u]));
    expect(by['TRF-01-U1'].receivedAt).not.toBeNull();
    expect(by['TRF-01-U3'].lostAt).not.toBeNull();
    expect(by['TRF-01-U3'].receivedAt).toBeNull();
    await noViolations();
  });

  it('cancelling an in-transit return puts units back in their lot without counting a transfer', async () => {
    const t = await closedTransfer('RETURN', branchId, warehouseId, item, 2);
    await movements.ship(owner, t);
    const moving = await units();
    expect(moving.filter((u) => u.status === 'IN_TRANSIT')).toHaveLength(2);
    const lotsBefore = moving
      .filter((u) => u.status === 'IN_TRANSIT')
      .map((u) => u.lotId);

    const cancelled = await movements.cancel(owner, t);
    expect(cancelled.status).toBe('CANCELLED');
    const back = (await units()).filter((u) => u.status === 'IN_STOCK');
    expect(back).toHaveLength(2);
    expect(back.map((u) => u.lotId).sort()).toEqual([...lotsBefore].sort());
    expect(back.every((u) => u.locationId === branchId)).toBe(true);
    expect(back.every((u) => u.transferCount === 1)).toBe(true);
    for (const u of back) {
      expect((await eventsOf(u.id, 'TRANSFER_CANCELLED')).length).toBe(1);
    }
    const itemUnits = cancelled.details[0].units;
    expect(itemUnits).toHaveLength(2);
    expect(itemUnits.every((u) => u.cancelledAt !== null)).toBe(true);
    await noViolations();
  });

  it('a return shipped without scanning then received counts a second transfer', async () => {
    const t = await closedTransfer('RETURN', branchId, warehouseId, item, 2);
    await movements.ship(owner, t);
    await movements.receive(owner, t, {
      details: [{ productItemId: item, receivedQuantity: 2 }],
    });
    const back = (await units()).filter((u) => u.status === 'IN_STOCK');
    expect(back).toHaveLength(2);
    expect(back.every((u) => u.locationId === warehouseId)).toBe(true);
    expect(back.every((u) => u.transferCount === 2)).toBe(true);
    await noViolations();
  });

  it('a stocktake finding extra mints COUNT_FOUND units, a shortage marks units LOST', async () => {
    const before = (await units()).length;
    // Kho có 2 chiếc, đếm được 3: thừa 1.
    await stocktake(warehouseId, item, 3);
    const after = await units();
    expect(after).toHaveLength(before + 1);
    const found = after[after.length - 1];
    expect(found).toMatchObject({
      status: 'IN_STOCK',
      locationId: warehouseId,
    });
    expect((await eventsOf(found.id))[0]).toMatchObject({
      type: 'COUNT_FOUND',
      autoAssigned: true,
    });
    await noViolations();

    // Đếm còn 1: thiếu 2, hệ thống tự chọn 2 chiếc thất lạc.
    await stocktake(warehouseId, item, 1);
    const lost = (await units()).filter((u) => u.status === 'LOST');
    // Cùng chiếc LOST của phiếu chuyển thiếu trước đó.
    expect(lost).toHaveLength(3);
    const missing = await prisma.stockUnitEvent.count({
      where: { tenantId, type: 'COUNT_MISSING', autoAssigned: true },
    });
    expect(missing).toBe(2);
    const onShelf = (await units()).filter(
      (u) => u.status === 'IN_STOCK' && u.locationId === warehouseId,
    );
    expect(onShelf).toHaveLength(1);
    await noViolations();
  });

  it('opening stock for a SERIAL item mints OPENING units, a plain item mints none', async () => {
    const ids = await prisma.$transaction((tx) =>
      movements.recordOpeningStock(tx, {
        tenantId,
        actorId: userId,
        note: 'Tồn đầu kỳ',
        lines: [
          { locationId: branchId, productItemId: other, quantity: 2 },
          { locationId: branchId, productItemId: plain, quantity: 4 },
        ],
      }),
    );
    expect(ids).toHaveLength(1);
    const opening = await prisma.stockUnit.findMany({
      where: { tenantId, productItemId: other, locationId: branchId },
      orderBy: { unitNo: 'asc' },
    });
    expect(opening).toHaveLength(2);
    expect((await eventsOf(opening[0].id))[0]).toMatchObject({
      type: 'OPENING',
      autoAssigned: true,
    });
    expect(await units(plain)).toHaveLength(0);
    await noViolations();
  });

  it('a plain item transfers exactly as before', async () => {
    await stocktake(warehouseId, plain, 5);
    const t = await closedTransfer('EXPORT', warehouseId, branchId, plain, 5);
    const shipped = await movements.ship(owner, t);
    expect(shipped.details[0]).toMatchObject({
      trackingMode: 'NONE',
      units: [],
    });
    await movements.receive(owner, t, {
      details: [{ productItemId: plain, receivedQuantity: 4 }],
    });
    const stock = await prisma.inventory.findFirstOrThrow({
      where: { tenantId, locationId: branchId, productItemId: plain },
    });
    expect(stock.stock).toBe(8);
    expect(await units(plain)).toHaveLength(0);
    await noViolations();
  });
});
