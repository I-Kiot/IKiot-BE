import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockMovementService } from './../src/modules/stock-movement-requests/stock-movement-requests.service';
import { OrderService } from './../src/modules/orders/orders.service';
import { SystemRole } from './../src/common/constants/system-role';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';
import type { CreatePosOrderDto } from './../src/modules/orders/dto/order.dto';
import { clearDrawers, seedOpenDrawer } from './helpers/open-drawer';

/**
 * Giá thoả thuận ở quầy (2026-12-14): `items[].unitPrice` được lưu và tính tiền như đơn tay.
 * Trước đó quầy cho sửa đơn giá trên màn hình nhưng không gửi lên, nên đơn lưu giá bán lẻ
 * trong khi khách trả và hoá đơn in theo giá đã sửa.
 */
describe('Counter sale – negotiated unit price', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let movements: StockMovementService;
  let orders: OrderService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const comboProductId = randomUUID();
  const lampId = randomUUID(); // giá bán lẻ 1000
  const comboId = randomUUID(); // 2 đèn, giá bán lẻ 1800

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
    phoneNumber: `pos-pricing-${userId}`,
  };

  const sell = async (
    items: CreatePosOrderDto['items'],
    extra: Partial<CreatePosOrderDto> = {},
  ) =>
    (
      await orders.createPosSale(owner, tenantId, {
        branchId,
        paymentMethod: 'CASH',
        items,
        ...extra,
      })
    ).order;
  const linesOf = (orderId: string) =>
    prisma.orderItem.findMany({ where: { orderId } });
  const orderCount = () => prisma.order.count({ where: { tenantId } });
  const codeOf = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (error) {
      return (error as { response?: { code?: string } }).response?.code;
    }
    return 'NO_ERROR';
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    prisma = app.get(PrismaService);
    movements = app.get(StockMovementService);
    orders = app.get(OrderService);
    await app.init();

    const stale = await prisma.tenant.findMany({
      where: { name: 'pos-pricing-e2e' },
      select: { id: true },
    });
    for (const t of stale) await cleanup(t.id);
    await prisma.tenant.create({
      data: { id: tenantId, name: 'pos-pricing-e2e' },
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
      data: { id: branchId, tenantId, name: 'CN giá', type: 'BRANCH' },
    });
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Đèn', productType: 'PRODUCT' },
    });
    await prisma.product.create({
      data: {
        id: comboProductId,
        tenantId,
        name: 'Bộ đèn',
        productType: 'COMBO',
      },
    });
    for (const [id, code, type, product, price] of [
      [lampId, 'PP-DEN', 'PRODUCT', productId, 1000],
      [comboId, 'PP-BO', 'COMBO', comboProductId, 1800],
    ] as const) {
      await prisma.productItem.create({
        data: {
          id,
          tenantId,
          productId: product,
          productName: code,
          productCode: `${code}-${id.slice(0, 4)}`,
          sku: `${code}-${id.slice(0, 4)}`,
          retailPrice: price,
          costPrice: 100,
          itemType: type,
        },
      });
    }
    await prisma.comboComponent.create({
      data: { comboItemId: comboId, componentItemId: lampId, quantity: 2 },
    });
    const created = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: branchId,
      details: [{ productItemId: lampId, receivedQuantity: 50 }],
    });
    await movements.approveAdjust(owner, created.id);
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
    await prisma.cashFlow.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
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
    await clearDrawers(prisma, tenantId);
    await prisma.branch.deleteMany({ where });
    await prisma.location.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.tenant.deleteMany({ where: { id } });
  }

  it('stores and charges the negotiated price', async () => {
    const order = await sell(
      [{ productItemId: lampId, quantity: 2, unitPrice: 800 }],
      { customerPay: 2000 },
    );
    expect(order.grandTotal).toBe(1600);
    expect(order.change).toBe(400);
    const [line] = await linesOf(order.id);
    expect(Number(line.unitPrice)).toBe(800);
    expect(Number(line.lineTotal)).toBe(1600);

    // Tiền vào sổ và hoá đơn theo đúng giá đã thoả thuận.
    // Khoản FULL là tiền khách đưa, tiền thối là khoản CHANGE riêng: shop giữ đúng 1600.
    const payments = await prisma.payment.findMany({
      where: { orderId: order.id, status: 'PAID' },
    });
    const sumOf = (kind: string) =>
      payments
        .filter((payment) => payment.kind === kind)
        .reduce((sum, payment) => sum + Number(payment.amount), 0);
    expect(sumOf('FULL')).toBe(2000);
    expect(sumOf('CHANGE')).toBe(400);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { orderId: order.id, type: 'SALE' },
    });
    expect(Number(invoice.total)).toBe(1600);
  });

  it('keeps the retail price when no unit price is sent', async () => {
    const order = await sell([{ productItemId: lampId, quantity: 1 }]);
    expect(order.grandTotal).toBe(1000);
    const [line] = await linesOf(order.id);
    expect(Number(line.unitPrice)).toBe(1000);
  });

  it('prices a combo at the negotiated price, its components stay at 0', async () => {
    const order = await sell([
      { productItemId: comboId, quantity: 1, unitPrice: 1500 },
    ]);
    expect(order.grandTotal).toBe(1500);
    const lines = await linesOf(order.id);
    const parent = lines.find((line) => line.lineType === 'COMBO')!;
    expect(Number(parent.unitPrice)).toBe(1500);
    const children = lines.filter((line) => line.parentItemId === parent.id);
    expect(children.length).toBeGreaterThan(0);
    expect(children.every((line) => Number(line.unitPrice) === 0)).toBe(true);
  });

  it('checks the line discount and the cash against the negotiated total', async () => {
    const before = await orderCount();
    // 2 × 800 = 1600 < giảm 1700, dù giá bán lẻ (2000) thì vẫn đủ.
    expect(
      await codeOf(
        sell([
          {
            productItemId: lampId,
            quantity: 2,
            unitPrice: 800,
            discountAmount: 1700,
          },
        ]),
      ),
    ).toBe(ErrorCode.ORDER_LINE_DISCOUNT_EXCEEDS_TOTAL);
    expect(
      await codeOf(
        sell([{ productItemId: lampId, quantity: 2, unitPrice: 800 }], {
          customerPay: 1599,
        }),
      ),
    ).toBe(ErrorCode.ORDER_CUSTOMER_PAY_TOO_LOW);
    expect(await orderCount()).toBe(before);
  });

  describe('sales person', () => {
    const staffId = randomUUID();
    const leftId = randomUUID();

    beforeAll(async () => {
      for (const [id, status] of [
        [staffId, 'ACTIVE'],
        [leftId, 'INACTIVE'],
      ]) {
        await prisma.user.create({
          data: {
            id,
            tenantId,
            phoneNumber: `pos-pricing-${id}`,
            systemRole: SystemRole.STAFF,
            status,
            locationId: branchId,
            profileFirstName: id === staffId ? 'Bình' : 'Cũ',
          },
        });
      }
    });

    it('records the chosen sales person, the cashier by default', async () => {
      const chosen = await sell([{ productItemId: lampId, quantity: 1 }], {
        sellerId: staffId,
      });
      const byDefault = await sell([{ productItemId: lampId, quantity: 1 }]);
      const rows = await prisma.order.findMany({
        where: { id: { in: [chosen.id, byDefault.id] } },
        select: { id: true, sellerId: true, userId: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(chosen.id)).toMatchObject({
        sellerId: staffId,
        userId,
      });
      expect(byId.get(byDefault.id)?.sellerId).toBe(userId);
    });

    it('refuses an inactive or unknown account and creates nothing', async () => {
      const before = await orderCount();
      for (const sellerId of [leftId, randomUUID()]) {
        expect(
          await codeOf(
            sell([{ productItemId: lampId, quantity: 1 }], { sellerId }),
          ),
        ).toBe(ErrorCode.ORDER_SELLER_INVALID);
      }
      expect(await orderCount()).toBe(before);
    });

    it('lists the owner and active staff of the branch by name only', async () => {
      const sellers = await orders.listSellers(tenantId, branchId);
      const ids = sellers.map((seller) => seller.id);
      expect(ids).toEqual(expect.arrayContaining([userId, staffId]));
      expect(ids).not.toContain(leftId);
      expect(sellers.find((s) => s.id === staffId)).toEqual({
        id: staffId,
        systemRole: SystemRole.STAFF,
        phoneNumber: `pos-pricing-${staffId}`,
        profile: { firstName: 'Bình', lastName: null },
      });
    });
  });
});
