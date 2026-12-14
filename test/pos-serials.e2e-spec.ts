import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockMovementService } from './../src/modules/stock-movement-requests/stock-movement-requests.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import { OrderService } from './../src/modules/orders/orders.service';
import { SystemRole } from './../src/common/constants/system-role';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';
import type { CreatePosOrderDto } from './../src/modules/orders/dto/order.dto';
import { stockUnitViolations } from './helpers/stock-unit-invariants';

/** Bán quầy có quét serial (không bắt buộc): dòng lẻ, thành phần combo, phần thiếu tự gán (Postgres thật). */
describe('Counter sale – optional serial scan', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let movements: StockMovementService;
  let tracking: StockUnitsService;
  let orders: OrderService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const comboProductId = randomUUID();
  const chairId = randomUUID(); // SERIAL
  const lampId = randomUUID(); // không SERIAL
  const comboId = randomUUID(); // 2 ghế + 1 đèn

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
    phoneNumber: `pos-serials-${userId}`,
  };

  const setStock = async (productItemId: string, counted: number) => {
    const created = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: branchId,
      details: [{ productItemId, receivedQuantity: counted }],
    });
    await movements.approveAdjust(owner, created.id);
  };
  const sell = async (items: CreatePosOrderDto['items']) =>
    (
      await orders.createPosSale(owner, tenantId, {
        branchId,
        paymentMethod: 'CASH',
        items,
      })
    ).order;
  /** Chiếc ghế trên kệ theo đúng thứ tự tự gán: lô nhận trước, rồi số thứ tự. */
  const chairsFifo = () =>
    prisma.stockUnit.findMany({
      where: { tenantId, productItemId: chairId, status: 'IN_STOCK' },
      orderBy: [{ lot: { receivedAt: 'asc' } }, { unitNo: 'asc' }],
    });
  const linesOf = (orderId: string) =>
    prisma.orderItem.findMany({ where: { orderId } });
  const unitsOfLine = (orderItemId: string) =>
    prisma.stockUnit.findMany({ where: { tenantId, orderItemId } });
  const shipEvent = (unitId: string) =>
    prisma.stockUnitEvent.findFirstOrThrow({
      where: { unitId, type: 'SHIP' },
    });
  const orderCount = () => prisma.order.count({ where: { tenantId } });
  const expectClean = async () =>
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    prisma = app.get(PrismaService);
    movements = app.get(StockMovementService);
    tracking = app.get(StockUnitsService);
    orders = app.get(OrderService);
    await app.init();

    const stale = await prisma.tenant.findMany({
      where: { name: 'pos-serials-e2e' },
      select: { id: true },
    });
    for (const t of stale) await cleanup(t.id);
    await prisma.tenant.create({
      data: { id: tenantId, name: 'pos-serials-e2e' },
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
      data: { id: branchId, tenantId, name: 'CN serial', type: 'BRANCH' },
    });
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        name: 'Nội thất',
        productType: 'PRODUCT',
      },
    });
    await prisma.product.create({
      data: {
        id: comboProductId,
        tenantId,
        name: 'Bộ phòng khách',
        productType: 'COMBO',
      },
    });
    for (const [id, code, type, product] of [
      [chairId, 'PS-GHE', 'PRODUCT', productId],
      [lampId, 'PS-DEN', 'PRODUCT', productId],
      [comboId, 'PS-BO', 'COMBO', comboProductId],
    ]) {
      await prisma.productItem.create({
        data: {
          id,
          tenantId,
          productId: product,
          productName: code,
          productCode: `${code}-${id.slice(0, 4)}`,
          sku: `${code}-${id.slice(0, 4)}`,
          retailPrice: 1000,
          costPrice: 100,
          itemType: type,
        },
      });
    }
    await prisma.comboComponent.createMany({
      data: [
        { comboItemId: comboId, componentItemId: chairId, quantity: 2 },
        { comboItemId: comboId, componentItemId: lampId, quantity: 1 },
      ],
    });
    // Ghế: hai lô (4 + 4); đèn: 10.
    await setStock(chairId, 4);
    await setStock(chairId, 8);
    await setStock(lampId, 10);
    await tracking.setTracking(tenantId, userId, chairId, 'SERIAL');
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
    await prisma.orderItem.deleteMany({ where: { order: where } });
    await prisma.order.deleteMany({ where });
    await prisma.inventory.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.notification.deleteMany({ where });
    await prisma.auditLog.deleteMany({ where });
    await prisma.comboComponent.deleteMany({ where: { comboItem: where } });
    await prisma.productItem.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.branch.deleteMany({ where });
    await prisma.location.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.tenant.deleteMany({ where: { id } });
  }

  it('sells without scanning: serial line auto-assigned, plain line only deducts stock', async () => {
    const [first] = await chairsFifo();
    const order = await sell([
      { productItemId: chairId, quantity: 1 },
      { productItemId: lampId, quantity: 1 },
    ]);
    const lines = await linesOf(order.id);
    const chairLine = lines.find((l) => l.productItemId === chairId)!;
    const lampLine = lines.find((l) => l.productItemId === lampId)!;
    const [unit] = await unitsOfLine(chairLine.id);
    expect(unit).toMatchObject({ id: first.id, status: 'SOLD' });
    expect((await shipEvent(unit.id)).autoAssigned).toBe(true);
    expect(await unitsOfLine(lampLine.id)).toHaveLength(0);
    await expectClean();
  });

  it('sells a partly scanned line: the scanned unit plus FIFO for the rest', async () => {
    const fifo = await chairsFifo();
    const scanned = fifo[fifo.length - 1];
    const order = await sell([
      { productItemId: chairId, quantity: 2, serials: [scanned.serialCode] },
    ]);
    const [line] = await linesOf(order.id);
    const units = await unitsOfLine(line.id);
    expect(units.map((u) => u.id).sort()).toEqual(
      [scanned.id, fifo[0].id].sort(),
    );
    expect((await shipEvent(scanned.id)).autoAssigned).toBe(false);
    expect((await shipEvent(fifo[0].id)).autoAssigned).toBe(true);
    await expectClean();
  });

  it('a serial scanned for a combo component is not taken by an earlier loose line auto-pick', async () => {
    const [first] = await chairsFifo();
    const order = await sell([
      { productItemId: chairId, quantity: 1 },
      {
        productItemId: comboId,
        quantity: 1,
        componentSerials: [
          { productItemId: chairId, serials: [first.serialCode] },
        ],
      },
    ]);
    const lines = await linesOf(order.id);
    const loose = lines.find(
      (l) => l.productItemId === chairId && !l.parentItemId,
    )!;
    const component = lines.find(
      (l) => l.productItemId === chairId && l.parentItemId,
    )!;
    const componentUnits = await unitsOfLine(component.id);
    expect(componentUnits).toHaveLength(2);
    expect(componentUnits.map((u) => u.id)).toContain(first.id);
    const [looseUnit] = await unitsOfLine(loose.id);
    expect(looseUnit.id).not.toBe(first.id);
    expect(looseUnit.status).toBe('SOLD');
    await expectClean();
  });

  it('refuses a bad scan and creates nothing', async () => {
    const before = await orderCount();
    const [first] = await chairsFifo();

    // Serial trên dòng không theo dõi từng chiếc.
    await expect(
      sell([{ productItemId: lampId, quantity: 1, serials: ['X-1'] }]),
    ).rejects.toMatchObject({ response: { code: ErrorCode.BAD_REQUEST } });
    // Serial không tồn tại.
    await expect(
      sell([{ productItemId: chairId, quantity: 1, serials: ['NOPE-1'] }]),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_NOT_FOUND },
    });
    // Một serial trên hai dòng.
    await expect(
      sell([
        { productItemId: chairId, quantity: 1, serials: [first.serialCode] },
        {
          productItemId: comboId,
          quantity: 1,
          componentSerials: [
            { productItemId: chairId, serials: [first.serialCode] },
          ],
        },
      ]),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST },
    });
    // Quét nhiều hơn số lượng.
    await expect(
      sell([
        {
          productItemId: chairId,
          quantity: 1,
          serials: (await chairsFifo()).slice(0, 2).map((u) => u.serialCode),
        },
      ]),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_COUNT_EXCEEDS },
    });

    expect(await orderCount()).toBe(before);
    expect((await chairsFifo())[0].id).toBe(first.id);
    await expectClean();
  });

  describe('till serial lookup (orders:create, not /stock-units)', () => {
    // Thu ngân ở chi nhánh khác: không có view_all nên phạm vi là nơi mình làm.
    const elsewhere: AuthUser = {
      ...owner,
      systemRole: SystemRole.STAFF,
      branchId: randomUUID(),
      permissions: new Set(['orders:create']),
    };

    it('finds a unit on the shelf whatever the case typed, and says it sells', async () => {
      const [first] = await chairsFifo();
      const found = await orders.lookupPosSerial(
        owner,
        tenantId,
        branchId,
        `  ${first.serialCode.toLowerCase()} `,
      );
      expect(found).toEqual({
        serialCode: first.serialCode,
        productItemId: chairId,
        available: true,
        problem: null,
      });
    });

    it('reports a sold unit instead of offering it', async () => {
      const sold = await prisma.stockUnit.findFirstOrThrow({
        where: { tenantId, productItemId: chairId, status: 'SOLD' },
      });
      const found = await orders.lookupPosSerial(
        owner,
        tenantId,
        branchId,
        sold.serialCode,
      );
      expect(found.available).toBe(false);
      expect(found.problem).toBe('NOT_IN_STOCK');
    });

    it('answers STOCK_UNIT_NOT_FOUND for an unknown code', async () => {
      await expect(
        orders.lookupPosSerial(owner, tenantId, branchId, 'NOPE-404'),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.STOCK_UNIT_NOT_FOUND },
      });
    });

    it('suggests only sellable units at the branch, oldest lot first', async () => {
      const shelf = await chairsFifo();
      const suggested = await orders.suggestPosSerials(owner, tenantId, {
        branchId,
        productItemId: chairId,
        limit: 50,
      });
      expect(suggested.map((u) => u.serialCode)).toEqual(
        shelf.map((u) => u.serialCode),
      );
      const typed = await orders.suggestPosSerials(owner, tenantId, {
        branchId,
        q: shelf[0].serialCode.toLowerCase(),
      });
      expect(typed.map((u) => u.serialCode)).toContain(shelf[0].serialCode);
    });

    it('refuses a cashier posted at another branch', async () => {
      const [first] = await chairsFifo();
      await expect(
        orders.lookupPosSerial(elsewhere, tenantId, branchId, first.serialCode),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.ORDER_BRANCH_DENIED },
      });
      await expect(
        orders.suggestPosSerials(elsewhere, tenantId, { branchId }),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.ORDER_BRANCH_DENIED },
      });
    });
  });
});
