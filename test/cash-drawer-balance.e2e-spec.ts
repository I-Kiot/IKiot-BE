import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { CashDrawerSessionService } from './../src/modules/cash-drawer-sessions/cash-drawer-sessions.service';
import { QueryCashVarianceDto } from './../src/modules/cash-drawer-sessions/dto/cash-drawer.dto';
import { SupplierService } from './../src/modules/suppliers/suppliers.service';
import { StockMovementService } from './../src/modules/stock-movement-requests/stock-movement-requests.service';
import { OrderService } from './../src/modules/orders/orders.service';
import { SystemRole } from './../src/common/constants/system-role';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';
import { clearDrawers } from './helpers/open-drawer';

/**
 * Két còn bao nhiêu chỉ chi được bấy nhiêu, thiếu thì chủ nạp thêm (2026-12-20), trên Postgres thật.
 * Các bước nối tiếp nhau trên cùng một két mở với 100.000đ.
 */
describe('Cash drawer cannot pay out more than it holds', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let drawers: CashDrawerSessionService;
  let suppliers: SupplierService;
  let orders: OrderService;

  const tenantId = randomUUID();
  const ownerId = randomUUID();
  const cashierId = randomUUID();
  const branchId = randomUUID();
  const otherBranchId = randomUUID();
  const warehouseId = randomUUID();
  const productId = randomUUID();
  const itemId = randomUUID(); // giá 60.000
  let supplierId = '';
  let sessionId = '';

  const owner: AuthUser = {
    userId: ownerId,
    tenantId,
    systemRole: SystemRole.TENANT_OWNER,
    roleId: null,
    branchId: null,
    warehouseId: null,
    permissions: new Set(),
    shiftSupervision: null,
    email: null,
    displayName: 'Chủ shop',
    phoneNumber: `own-${ownerId}`,
  };
  const cashier: AuthUser = {
    ...owner,
    userId: cashierId,
    systemRole: SystemRole.STAFF,
    branchId,
    permissions: new Set(['cash_drawers:report', 'cash_drawers:read']),
    displayName: 'Thu ngân',
  };

  const errorOf = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (error) {
      return (error as { response?: Record<string, unknown> }).response;
    }
    return undefined;
  };
  const payFromDrawer = (amount: number, locationId = branchId) =>
    suppliers.payDebt(tenantId, owner, supplierId, { amount, locationId });
  const balance = async () =>
    (await drawers.reconcile(owner, sessionId)).currentBalance;
  const sell = (customerPay?: number) =>
    orders.createPosSale(cashier, tenantId, {
      branchId,
      paymentMethod: 'CASH',
      items: [{ productItemId: itemId, quantity: 1 }],
      ...(customerPay === undefined ? {} : { customerPay }),
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    drawers = app.get(CashDrawerSessionService);
    suppliers = app.get(SupplierService);
    orders = app.get(OrderService);

    await prisma.tenant.create({
      data: { id: tenantId, name: 'drawer-balance-e2e' },
    });
    for (const [id, name, type] of [
      [branchId, 'CN két', 'BRANCH'],
      [otherBranchId, 'CN khác', 'BRANCH'],
      [warehouseId, 'Kho két', 'WAREHOUSE'],
    ] as const) {
      await prisma.location.create({ data: { id, tenantId, name, type } });
      if (type === 'BRANCH')
        await prisma.branch.create({ data: { id, tenantId, locationId: id } });
      else
        await prisma.warehouse.create({
          data: { id, tenantId, locationId: id },
        });
    }
    await prisma.user.createMany({
      data: [
        {
          id: ownerId,
          tenantId,
          phoneNumber: `own-${ownerId}`,
          systemRole: SystemRole.TENANT_OWNER,
        },
        {
          id: cashierId,
          tenantId,
          phoneNumber: `csh-${cashierId}`,
          systemRole: SystemRole.STAFF,
          locationId: branchId,
        },
      ],
    });
    supplierId = (
      await prisma.supplier.create({
        data: {
          tenantId,
          supplierName: 'Gỗ An Phát',
          outstandingDebt: 10_000_000,
        },
      })
    ).id;
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Đèn', productType: 'PRODUCT' },
    });
    await prisma.productItem.create({
      data: {
        id: itemId,
        tenantId,
        productId,
        productName: 'Đèn',
        productCode: `DB-${itemId.slice(0, 4)}`,
        sku: `DB-${itemId.slice(0, 4)}`,
        retailPrice: 60_000,
        costPrice: 10_000,
        itemType: 'PRODUCT',
      },
    });
    const movements = app.get(StockMovementService);
    const created = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: branchId,
      details: [{ productItemId: itemId, receivedQuantity: 20 }],
    });
    await movements.approveAdjust(owner, created.id);
  });

  afterAll(async () => {
    const where = { tenantId };
    try {
      await prisma.supplierDebtEntry.deleteMany({ where });
      await prisma.cashFlow.deleteMany({ where });
      await clearDrawers(prisma, tenantId);
      await prisma.payment.deleteMany({ where });
      await prisma.inventoryTransaction.deleteMany({ where });
      await prisma.inventoryLot.deleteMany({
        where: { tenantId, parentLotId: { not: null } },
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
      await prisma.productItem.deleteMany({ where });
      await prisma.product.deleteMany({ where });
      await prisma.supplier.deleteMany({ where });
      await prisma.user.deleteMany({ where });
      await prisma.branch.deleteMany({ where });
      await prisma.warehouse.deleteMany({ where });
      await prisma.location.deleteMany({ where });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    } finally {
      await app?.close();
    }
  });

  it('refuses cash out while no drawer is open, but still takes exact money', async () => {
    expect(await errorOf(payFromDrawer(1_000))).toMatchObject({
      code: ErrorCode.CASH_DRAWER_NONE_OPEN,
      branchId,
    });
    expect(await errorOf(sell(100_000))).toMatchObject({
      code: ErrorCode.CASH_DRAWER_NONE_OPEN,
    });
    // Không có tiền thối thì không cần két (đơn này không thuộc phiên nào).
    await sell(60_000);
    // Trả NCC bằng tiền của chủ không đụng tới két.
    await suppliers.payDebt(tenantId, owner, supplierId, { amount: 1_000 });
  });

  it('pays up to the last dong and refuses one more, writing nothing', async () => {
    sessionId = (
      await drawers.open(owner, {
        branchId,
        staffId: cashierId,
        openingAmount: 100_000,
      })
    ).id;
    expect(await balance()).toBe(100_000);

    const before = await prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
    });
    expect(await errorOf(payFromDrawer(100_001))).toMatchObject({
      code: ErrorCode.CASH_DRAWER_INSUFFICIENT,
      sessionId,
      branchId,
      balance: 100_000,
      required: 100_001,
      shortfall: 1,
    });
    const after = await prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
    });
    expect(Number(after.outstandingDebt)).toBe(Number(before.outstandingDebt));

    await payFromDrawer(100_000);
    expect(await balance()).toBe(0);
  });

  it('will not give change it does not have, and sells nothing', async () => {
    const count = () => prisma.order.count({ where: { tenantId } });
    const stock = () =>
      prisma.inventory.findFirstOrThrow({
        where: { tenantId, productItemId: itemId, locationId: branchId },
      });
    const [ordersBefore, stockBefore] = [await count(), await stock()];
    // Khách đưa 100k cho đơn 60k: thối 40k, két đang 0đ. Tờ 100k khách đưa không tính là tiền lẻ.
    expect(await errorOf(sell(100_000))).toMatchObject({
      code: ErrorCode.CASH_DRAWER_INSUFFICIENT,
      balance: 0,
      required: 40_000,
      shortfall: 40_000,
    });
    expect(await count()).toBe(ordersBefore);
    expect((await stock()).stock).toBe(stockBefore.stock);
  });

  it('lets a top-up cover the change, booked as a transfer and not as takings', async () => {
    const result = await drawers.topUp(owner, sessionId, {
      amount: 40_000,
      reason: 'Thêm tiền lẻ để thối',
    });
    expect(result.balance).toBe(40_000);
    await sell(100_000);
    expect(await balance()).toBe(100_000);

    const recon = await drawers.reconcile(owner, sessionId);
    expect(recon).toMatchObject({
      cashIn: 100_000,
      cashOut: 140_000,
      topUp: 40_000,
      expectedClosing: 100_000,
    });
    expect(recon.topUps).toHaveLength(1);
    expect(recon.topUps[0]).toMatchObject({
      amount: 40_000,
      description: 'Nạp thêm tiền vào két: Thêm tiền lẻ để thối',
      createdBy: { id: ownerId },
    });
    const rows = await prisma.cashFlow.findMany({
      where: { cashDrawerSessionId: sessionId, amount: 40_000 },
      select: { category: true, fund: true },
      orderBy: { category: 'asc' },
    });
    expect(rows).toEqual([
      { category: 'FUND_TRANSFER_IN', fund: 'DRAWER' },
      { category: 'FUND_TRANSFER_OUT', fund: 'OWNER' },
    ]);
  });

  it('lets only one of two simultaneous payouts through', async () => {
    const results = await Promise.allSettled([
      payFromDrawer(70_000),
      payFromDrawer(70_000),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balance()).toBe(30_000);
  });

  it('refuses a warehouse as a drawer, and a top-up from another branch', async () => {
    expect(await errorOf(payFromDrawer(1_000, warehouseId))).toMatchObject({
      code: ErrorCode.CASH_DRAWER_LOCATION_INVALID,
    });
    expect(
      await errorOf(
        drawers.topUp({ ...cashier, branchId: otherBranchId }, sessionId, {
          amount: 1_000,
          reason: 'không phải két của tôi',
        }),
      ),
    ).toMatchObject({ code: ErrorCode.CASH_DRAWER_BRANCH_DENIED });
  });

  it('measures from the latest count when a shift was handed over short', async () => {
    await drawers.submitShiftLog(cashier, sessionId, {
      type: 'START',
      amount: 20_000, // sổ 30k, thực nhận 20k
    });
    expect(await balance()).toBe(20_000);
    expect(await errorOf(payFromDrawer(25_000))).toMatchObject({
      code: ErrorCode.CASH_DRAWER_INSUFFICIENT,
      balance: 20_000,
    });
  });

  it('refunds a counter return only with enough cash, then closes and reports right', async () => {
    const sale = await prisma.order.findFirstOrThrow({
      where: { tenantId, customerPay: 100_000 },
    });
    expect(
      await errorOf(orders.updateStatus(owner, tenantId, sale.id, 'RETURNED')),
    ).toMatchObject({
      code: ErrorCode.CASH_DRAWER_INSUFFICIENT,
      shortfall: 40_000,
    });
    await drawers.topUp(owner, sessionId, {
      amount: 50_000,
      reason: 'Hoàn tiền khách',
    });
    await orders.updateStatus(owner, tenantId, sale.id, 'RETURNED');
    expect(await balance()).toBe(10_000);

    await drawers.submitShiftLog(cashier, sessionId, {
      type: 'END',
      amount: 10_000,
    });
    await drawers.finalize(owner, sessionId, {
      finalAmount: 10_000,
      withdrawAmount: 0,
    });
    // Chỉ thiếu 10k ở lần nhận ca; hai lần nạp không biến thành thừa két.
    const recon = await drawers.reconcile(owner, sessionId);
    expect(recon).toMatchObject({
      topUp: 90_000,
      variance: -10_000,
      currentBalance: null,
    });

    const query = Object.assign(new QueryCashVarianceDto(), {
      branchId,
      page: 1,
      limit: 20,
    });
    const report = await drawers.report(owner, query);
    expect(report.data[0]).toMatchObject({ topUp: 90_000, variance: -10_000 });
    expect(report.totals.topUp).toBe(90_000);
    // Ca của thu ngân khớp: khoản nạp trong ca đã được tính.
    const byCashier = await drawers.cashierReport(owner, query);
    expect(byCashier.data[0]).toMatchObject({
      staffId: cashierId,
      variance: 0,
    });

    expect(
      await errorOf(
        drawers.topUp(owner, sessionId, { amount: 1, reason: 'đã chốt' }),
      ),
    ).toMatchObject({ code: ErrorCode.CASH_DRAWER_CLOSED });
    expect(await errorOf(payFromDrawer(1))).toMatchObject({
      code: ErrorCode.CASH_DRAWER_NONE_OPEN,
    });
  });
});
