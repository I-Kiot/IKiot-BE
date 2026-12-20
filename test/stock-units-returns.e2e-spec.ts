import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockMovementService } from './../src/modules/stock-movement-requests/stock-movement-requests.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import { OrderService } from './../src/modules/orders/orders.service';
import { OrderReturnService } from './../src/modules/order-returns/order-returns.service';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';
import { stockUnitViolations } from './helpers/stock-unit-invariants';
import { clearDrawers, seedOpenDrawer } from './helpers/open-drawer';

/** Bán quầy, huỷ / trả đơn quầy và kiểm hàng hoàn theo từng chiếc (Postgres thật). */
describe('Stock units – counter sale, cancel and returns', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let movements: StockMovementService;
  let tracking: StockUnitsService;
  let orders: OrderService;
  let returns: OrderReturnService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const itemA = randomUUID();
  const itemB = randomUUID();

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
    phoneNumber: `su-returns-${userId}`,
  };

  const setStock = async (productItemId: string, counted: number) => {
    const created = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: branchId,
      details: [{ productItemId, receivedQuantity: counted }],
    });
    await movements.approveAdjust(owner, created.id);
  };
  const sell = async (
    productItemId: string,
    quantity: number,
    paymentMethod: 'CASH' | 'SEPAY' = 'CASH',
  ) => {
    const res = await orders.createPosSale(owner, tenantId, {
      branchId,
      paymentMethod,
      items: [{ productItemId, quantity }],
    });
    return res.order;
  };
  const lineOf = (orderId: string) =>
    prisma.orderItem.findFirstOrThrow({ where: { orderId } });
  const unitsOfLine = (orderItemId: string) =>
    prisma.stockUnit.findMany({
      where: { tenantId, orderItemId },
      orderBy: { unitNo: 'asc' },
    });
  const remaining = async (lotId: string) =>
    (await prisma.inventoryLot.findUniqueOrThrow({ where: { id: lotId } }))
      .remainingQuantity;
  const expectClean = async () =>
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  const returnLine = async (
    orderId: string,
    quantity: number,
    item: {
      condition: string;
      serials?: string[];
    },
  ) => {
    const line = await lineOf(orderId);
    // Dòng đơn quầy không có trạng thái SHIPPED; đặt như đơn đã giao để mở phiếu hoàn.
    await prisma.orderItem.update({
      where: { id: line.id },
      data: { status: 'SHIPPED' },
    });
    const created = await returns.create(owner, tenantId, {
      orderId,
      reason: 'CUSTOMER_RETURN',
      items: [{ orderItemId: line.id, quantity }],
    });
    await returns.receive(owner, tenantId, created.id);
    await returns.inspect(owner, tenantId, created.id, {
      items: [{ orderItemId: line.id, ...item }],
      refund: { amount: 0 },
    });
    return line;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    movements = app.get(StockMovementService);
    tracking = app.get(StockUnitsService);
    orders = app.get(OrderService);
    returns = app.get(OrderReturnService);

    // Dọn tenant còn sót từ lần chạy trước bị ngắt giữa chừng.
    const stale = await prisma.tenant.findMany({
      where: { name: 'su-returns-e2e' },
      select: { id: true },
    });
    for (const t of stale) await cleanup(t.id);
    await prisma.tenant.create({
      data: {
        id: tenantId,
        name: 'su-returns-e2e',
        bankingBankName: 'VCB',
        bankingAccountNumber: `su-${tenantId.slice(0, 12)}`,
        bankingAccountName: 'NOI THAT DEMO',
        bankingSepayLinkedAt: new Date(),
      },
    });
    await prisma.user.create({
      data: {
        id: userId,
        tenantId,
        phoneNumber: owner.phoneNumber,
        systemRole: SystemRole.TENANT_OWNER,
      },
    });
    await prisma.location.create({
      data: { id: branchId, tenantId, name: 'CN units', type: 'BRANCH' },
    });
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Bàn', productType: 'PRODUCT' },
    });
    for (const [id, code] of [
      [itemA, 'SUR-A'],
      [itemB, 'SUR-B'],
    ]) {
      await prisma.productItem.create({
        data: {
          id,
          tenantId,
          productId,
          productName: 'Bàn',
          productCode: `${code}-${id.slice(0, 4)}`,
          sku: `${code}-${id.slice(0, 4)}`,
          retailPrice: 2000,
          costPrice: 100,
          itemType: 'PRODUCT',
        },
      });
    }
    // A: hai lô (3 + 3); B: 4 chiếc nhập trước khi bật SERIAL.
    await setStock(itemA, 3);
    await setStock(itemA, 6);
    await setStock(itemB, 4);
    await tracking.setTracking(tenantId, userId, itemA, 'SERIAL');
    await seedOpenDrawer(prisma, { tenantId, branchId, userId });
  });

  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      await app?.close();
    }
  });

  async function cleanup(id: string = tenantId) {
    if (!prisma) return;
    const where = { tenantId: id };
    await prisma.orderReturnItem.deleteMany({
      where: { orderReturn: { tenantId: id } },
    });
    await prisma.orderReturn.deleteMany({ where });
    await prisma.cashFlow.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.stockUnitEvent.deleteMany({ where });
    await prisma.stockUnit.deleteMany({ where });
    await prisma.inventoryTransaction.deleteMany({ where });
    await prisma.inventoryLot.deleteMany({
      where: { tenantId: id, parentLotId: { not: null } },
    });
    await prisma.inventoryLot.deleteMany({ where });
    await prisma.stockMovementRequest.deleteMany({ where });
    await prisma.invoice.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.inventory.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.notification.deleteMany({ where });
    await prisma.auditLog.deleteMany({ where });
    await prisma.productItem.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await clearDrawers(prisma, tenantId);
    await prisma.branch.deleteMany({ where });
    await prisma.location.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.tenant.deleteMany({ where: { id } });
  }

  it('counter sale of 1 unit: the oldest lot is drawn and the unit is SOLD for the line', async () => {
    const order = await sell(itemA, 1);
    const line = await lineOf(order.id);
    const units = await unitsOfLine(line.id);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      status: 'SOLD',
      locationId: null,
      unitNo: 1,
    });
    const first = await prisma.inventoryLot.findFirstOrThrow({
      where: { tenantId, productItemId: itemA },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    });
    expect(units[0].lotId).toBe(first.id);
    expect(await remaining(first.id)).toBe(2);
    const event = await prisma.stockUnitEvent.findFirstOrThrow({
      where: { unitId: units[0].id, type: 'SHIP' },
    });
    expect(event).toMatchObject({ toStatus: 'SOLD', autoAssigned: true });
    await expectClean();
  });

  it('cancelling an order waiting for its QR puts the units back in their own lots', async () => {
    const order = await sell(itemA, 2, 'SEPAY');
    const line = await lineOf(order.id);
    const before = await unitsOfLine(line.id);
    expect(before.map((u) => u.status)).toEqual(['SOLD', 'SOLD']);
    const lotsBefore = new Map<string, number>();
    for (const u of before)
      lotsBefore.set(u.lotId, (lotsBefore.get(u.lotId) ?? 0) + 1);
    const levels = new Map<string, number>();
    for (const lotId of lotsBefore.keys())
      levels.set(lotId, await remaining(lotId));

    await orders.cancelPosSale(owner, tenantId, order.id, {});

    const after = await unitsOfLine(line.id);
    // Chiếc về kệ, gỡ khỏi dòng đơn, vẫn ở đúng lô cũ.
    expect(after).toHaveLength(0);
    const back = await prisma.stockUnit.findMany({
      where: { id: { in: before.map((u) => u.id) } },
    });
    expect(back.map((u) => u.status)).toEqual(['IN_STOCK', 'IN_STOCK']);
    expect(back.map((u) => u.lotId).sort()).toEqual(
      before.map((u) => u.lotId).sort(),
    );
    for (const [lotId, n] of lotsBefore) {
      expect(await remaining(lotId)).toBe(levels.get(lotId)! + n);
    }
    expect(
      await prisma.stockUnitEvent.count({
        where: {
          unitId: { in: before.map((u) => u.id) },
          type: 'SALE_REVERSAL',
        },
      }),
    ).toBe(2);
    await expectClean();
  });

  it('a damaged return with a serial: IN_STOCK, not sellable, in a damaged child lot', async () => {
    const order = await sell(itemA, 2);
    const line = await lineOf(order.id);
    const [u1, u2] = await unitsOfLine(line.id);
    const stockBefore = (
      await prisma.inventory.findFirstOrThrow({
        where: { tenantId, locationId: branchId, productItemId: itemA },
      })
    ).stock;

    await returnLine(order.id, 1, {
      condition: 'DAMAGED',
      serials: [u2.serialCode],
    });

    const damaged = await prisma.stockUnit.findUniqueOrThrow({
      where: { id: u2.id },
    });
    expect(damaged).toMatchObject({
      status: 'IN_STOCK',
      isSellable: false,
      locationId: branchId,
      orderItemId: null,
    });
    const lot = await prisma.inventoryLot.findUniqueOrThrow({
      where: { id: damaged.lotId },
    });
    expect(lot).toMatchObject({ isSellable: false, parentLotId: u2.lotId });
    // Chiếc kia vẫn SOLD, tồn bán được không tăng.
    expect(
      (await prisma.stockUnit.findUniqueOrThrow({ where: { id: u1.id } }))
        .status,
    ).toBe('SOLD');
    expect(
      (
        await prisma.inventory.findFirstOrThrow({
          where: { tenantId, locationId: branchId, productItemId: itemA },
        })
      ).stock,
    ).toBe(stockBefore);
    const event = await prisma.stockUnitEvent.findFirstOrThrow({
      where: { unitId: u2.id, type: 'RETURN' },
    });
    expect(event).toMatchObject({ toStatus: 'IN_STOCK', autoAssigned: false });
    await expectClean();
  });

  it('a good return without a serial picks a sold unit of the line and puts it back sellable', async () => {
    const order = await sell(itemA, 1);
    const line = await lineOf(order.id);
    const [unit] = await unitsOfLine(line.id);
    await returnLine(order.id, 1, { condition: 'GOOD' });
    const back = await prisma.stockUnit.findUniqueOrThrow({
      where: { id: unit.id },
    });
    expect(back).toMatchObject({
      status: 'IN_STOCK',
      isSellable: true,
      lotId: unit.lotId,
    });
    await expectClean();
  });

  it('returning a whole counter order (status RETURNED) restores its units', async () => {
    const order = await sell(itemA, 1);
    const line = await lineOf(order.id);
    const [unit] = await unitsOfLine(line.id);
    // Chiếc có thể đã được trả ở các case trước nên đếm chênh lệch.
    const returnsBefore = await prisma.stockUnitEvent.count({
      where: { unitId: unit.id, type: 'RETURN' },
    });
    await orders.updateStatus(owner, tenantId, order.id, 'RETURNED');
    const back = await prisma.stockUnit.findUniqueOrThrow({
      where: { id: unit.id },
    });
    expect(back).toMatchObject({ status: 'IN_STOCK', lotId: unit.lotId });
    expect(
      await prisma.stockUnitEvent.count({
        where: { unitId: unit.id, type: 'RETURN' },
      }),
    ).toBe(returnsBefore + 1);
    await expectClean();
  });

  it('a return of goods sold before SERIAL was on mints a new auto-assigned unit', async () => {
    const order = await sell(itemB, 2);
    await tracking.setTracking(tenantId, userId, itemB, 'SERIAL');
    const line = await lineOf(order.id);
    expect(await unitsOfLine(line.id)).toHaveLength(0);
    const unitsBefore = await prisma.stockUnit.count({
      where: { tenantId, productItemId: itemB },
    });

    await returnLine(order.id, 1, { condition: 'GOOD' });

    const all = await prisma.stockUnit.findMany({
      where: { tenantId, productItemId: itemB },
    });
    expect(all).toHaveLength(unitsBefore + 1);
    const minted = all.find((u) => u.unitNo === unitsBefore + 1)!;
    expect(minted).toMatchObject({ status: 'IN_STOCK', isSellable: true });
    const event = await prisma.stockUnitEvent.findFirstOrThrow({
      where: { unitId: minted.id },
    });
    expect(event).toMatchObject({ type: 'RETURN', autoAssigned: true });
    await expectClean();
  });
});
