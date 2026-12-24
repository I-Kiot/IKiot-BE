import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PERMISSIONS_KEY } from './../src/common/decorators/permissions.decorator';
import { assertMoneyInvariants } from './helpers/money-invariants';
import { deleteTenantMoneyTrail } from './helpers/cleanup-money';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockUnitLedger } from './../src/modules/stock-units/stock-unit-ledger.service';
import { InvoiceService } from './../src/modules/invoices/invoices.service';
import { OrderService } from './../src/modules/orders/orders.service';
import { OrderPricingService } from './../src/modules/orders/order-pricing.service';
import { ManualOrderService } from './../src/modules/orders/manual-order.service';
import { OrderCustomizationService } from './../src/modules/orders/order-customization.service';
import { OrderShortageAlerts } from './../src/modules/orders/order-shortage-alerts';
import { ProductionListService } from './../src/modules/production-requests/production-list.service';
import { OrderReadService } from './../src/modules/orders/order-read.service';
import { OrderEditService } from './../src/modules/orders/order-edit.service';
import { SepayOrderService } from './../src/modules/orders/sepay-order.service';
import { CustomerService } from './../src/modules/customers/customers.service';
import { CustomerController } from './../src/modules/customers/customers.controller';
import { CustomerDebtService } from './../src/modules/customers/customer-debt.service';
import { CustomerDebtCollectionService } from './../src/modules/customers/customer-debt-collection.service';
import { InventoryService } from './../src/modules/inventories/inventories.service';
import { NotificationService } from './../src/modules/notifications/notifications.service';
import { PromotionService } from './../src/modules/promotions/promotions.service';
import { RealtimeGateway } from './../src/common/realtime/realtime.gateway';
import { postSale } from './../src/modules/orders/sales-journal';
import { lockOrder } from './../src/modules/orders/order-lock';
import { userActor } from './../src/modules/orders/order-events';
import { can } from './../src/common/utils/permission';
import {
  InventoryRefType,
  InventoryTxType,
  LotSourceType,
} from './../src/common/constants/inventory-ledger';
import { OrderStatus } from './../src/common/constants/order-status';
import { PaymentKind } from './../src/common/constants/payment-method';
import { SalesJournalSource } from './../src/common/constants/sales-journal';
import { SystemRole } from './../src/common/constants/system-role';
import { UserStatus } from './../src/common/constants/user-status';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';

/**
 * Thu nợ khách / sổ nợ / đơn còn nợ (Postgres thật), tầng service của route.
 * Luồng giao chưa nối CHARGE (B8), nên đơn CREDIT "đã giao" được dựng bằng: tạo đơn tay CREDIT,
 * đặt COMPLETED + deliveredAt, rồi gọi trực tiếp `postSale` + `CustomerDebtService.charge` trong một tx.
 */
describe('Customer debt collection – CustomerDebtCollectionService', () => {
  let prisma: PrismaService;
  let manual: ManualOrderService;
  let debt: CustomerDebtService;
  let invoices: InvoiceService;
  let collection: CustomerDebtCollectionService;
  let customers: CustomerService;
  const notify = jest.fn();

  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const ownerId = randomUUID();
  const staffId = randomUUID();
  const branchId = randomUUID();
  const otherBranchId = randomUUID();
  const warehouseId = randomUUID();
  const productId = randomUUID();
  const itemId = randomUUID();
  const customerId = randomUUID();
  const otherTenantCustomerId = randomUUID();

  const base = {
    tenantId,
    roleId: null,
    shiftSupervision: null,
    email: null,
    displayName: null,
    phoneNumber: 'x',
  };
  const owner = {
    ...base,
    userId: ownerId,
    systemRole: SystemRole.TENANT_OWNER,
    permissions: new Set<string>(),
    branchId: null,
    warehouseId: null,
  } as unknown as AuthUser;
  const staff = {
    ...base,
    userId: staffId,
    systemRole: SystemRole.STAFF,
    permissions: new Set<string>(['customers:collect_debt']),
    branchId,
    warehouseId: null,
  } as unknown as AuthUser;
  const staffNoPerm = {
    ...staff,
    permissions: new Set<string>(['customers:read']),
  } as AuthUser;

  const codeOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const e = error as {
        getResponse(): { code: string };
        getStatus(): number;
      };
      return { ...e.getResponse(), statusCode: e.getStatus() };
    }
    return undefined;
  };

  const debtOf = async (id = customerId) =>
    Number(
      (await prisma.customer.findUniqueOrThrow({ where: { id } }))
        .outstandingDebt,
    );

  /** Đơn CREDIT đã giao: `qty` sofa 10tr, giao ngày `deliveredAt`, ghi nợ lúc giao. */
  const creditOrder = async (qty: number, deliveredAt: Date) => {
    const { id } = await manual.create(owner, tenantId, {
      branchId,
      customerId,
      assigneeId: ownerId,
      fulfillmentType: 'HOME_DELIVERY',
      recipientName: 'Khách e2e',
      recipientPhone: '0912345678',
      deliveryAddress: '1 Tràng Tiền, Hà Nội',
      items: [{ productItemId: itemId, quantity: qty }],
      paymentTerms: 'CREDIT',
    });
    await prisma.$transaction(async (tx) => {
      await lockOrder(tx, tenantId, id);
      await tx.order.update({
        where: { id },
        data: {
          status: OrderStatus.COMPLETED,
          deliveredAt,
          completedAt: deliveredAt,
        },
      });
      await postSale(tx, {
        orderId: id,
        actor: { id: ownerId },
        now: deliveredAt,
        source: SalesJournalSource.DELIVERY,
      });
      await invoices.issueForOrder(tx, id, ownerId);
      await debt.charge(tx, { orderId: id, actor: userActor(owner) });
    });
    return id;
  };

  const collect = (
    user: AuthUser,
    amount: number,
    extra: Record<string, unknown> = {},
  ) =>
    collection.collect(tenantId, user, customerId, {
      amount,
      method: 'CASH',
      ...extra,
    } as never);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        InvoiceService,
        OrderService,
        OrderPricingService,
        ManualOrderService,
        OrderCustomizationService,
        OrderShortageAlerts,
        ProductionListService,
        OrderReadService,
        OrderEditService,
        CustomerService,
        CustomerDebtService,
        CustomerDebtCollectionService,
        InventoryService,
        StockUnitLedger,
        {
          provide: NotificationService,
          useValue: {
            managersOfLocation: () => Promise.resolve([]),
            tenantOwners: () => Promise.resolve([ownerId]),
            notify,
          },
        },
        { provide: RealtimeGateway, useValue: {} },
        { provide: SepayOrderService, useValue: {} },
        { provide: PromotionService, useValue: {} },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    manual = moduleRef.get(ManualOrderService);
    debt = moduleRef.get(CustomerDebtService);
    invoices = moduleRef.get(InvoiceService);
    collection = moduleRef.get(CustomerDebtCollectionService);
    customers = moduleRef.get(CustomerService);
    const inventory = moduleRef.get(InventoryService);

    for (const id of [tenantId, otherTenantId]) {
      await prisma.tenant.create({ data: { id, name: `debt-collect-${id}` } });
    }
    for (const id of [ownerId, staffId]) {
      await prisma.user.create({
        data: {
          id,
          tenantId,
          phoneNumber: `debtc-${id}`,
          systemRole: id === ownerId ? SystemRole.TENANT_OWNER : 'STAFF',
          status: UserStatus.ACTIVE,
        },
      });
    }
    await prisma.location.create({
      data: { id: warehouseId, tenantId, name: 'Kho', type: 'WAREHOUSE' },
    });
    await prisma.warehouse.create({
      data: { id: warehouseId, tenantId, locationId: warehouseId },
    });
    for (const id of [branchId, otherBranchId]) {
      await prisma.location.create({
        data: {
          id,
          tenantId,
          name: `CN ${id.slice(0, 4)}`,
          type: 'BRANCH',
          defaultFulfillmentLocationId: warehouseId,
        },
      });
      await prisma.branch.create({ data: { id, tenantId, locationId: id } });
    }
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Nội thất' },
    });
    await prisma.productItem.create({
      data: {
        id: itemId,
        tenantId,
        productId,
        productName: 'Sofa',
        productCode: `DC-${itemId}`,
        sku: `DC-${itemId.slice(0, 8)}`,
        retailPrice: 10_000_000,
        costPrice: 6_000_000,
      },
    });
    await prisma.customer.create({
      data: { id: customerId, tenantId, name: 'Khách nợ' },
    });
    await prisma.customer.create({
      data: {
        id: otherTenantCustomerId,
        tenantId: otherTenantId,
        name: 'Khác',
      },
    });
    await prisma.$transaction((tx) =>
      inventory.openLot(tx, {
        tenantId,
        locationId: warehouseId,
        productItemId: itemId,
        quantity: 50,
        unitCost: 6_000_000,
        sourceType: LotSourceType.SUPPLIER,
        ledger: {
          type: InventoryTxType.IMPORT,
          referenceType: InventoryRefType.STOCK_MOVEMENT,
          referenceId: 'debt-collect-e2e',
        },
      }),
    );
  });

  afterAll(async () => {
    await deleteTenantMoneyTrail(prisma, tenantId);
    await prisma.payment.deleteMany({ where: { tenantId } });
    await prisma.inventoryTransaction.deleteMany({ where: { tenantId } });
    await prisma.inventoryLot.deleteMany({ where: { tenantId } });
    await prisma.invoice.deleteMany({ where: { tenantId } });
    await prisma.orderItem.deleteMany({ where: { order: { tenantId } } });
    await prisma.order.deleteMany({ where: { tenantId } });
    await prisma.inventory.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({
      where: { tenantId: { in: [tenantId, otherTenantId] } },
    });
    await prisma.productItem.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.branch.deleteMany({ where: { tenantId } });
    await prisma.warehouse.deleteMany({ where: { tenantId } });
    await prisma.location.updateMany({
      where: { tenantId },
      data: { defaultFulfillmentLocationId: null },
    });
    await prisma.location.deleteMany({ where: { tenantId } });
    await prisma.notification.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({
      where: { id: { in: [tenantId, otherTenantId] } },
    });
    await prisma.$disconnect();
  });

  let orderA: string;
  let orderB: string;

  it('lists debt orders oldest first with the debt breakdown', async () => {
    orderA = await creditOrder(2, new Date('2026-11-01T05:00:00Z')); // 20tr
    orderB = await creditOrder(1, new Date('2026-11-10T05:00:00Z')); // 10tr
    expect(await debtOf()).toBe(30_000_000);

    const rows = await collection.debtOrders(tenantId, customerId);
    expect(rows.map((r) => r.orderId)).toEqual([orderA, orderB]);
    expect(rows[0]).toMatchObject({
      debtAmount: 20_000_000,
      debtPaid: 0,
      debtReturned: 0,
      debtOutstanding: 20_000_000,
    });
    expect(rows[0].ageDays).toBeGreaterThan(rows[1].ageDays);
  });

  it('is a 404 for a customer of another tenant, on all three reads and collect', async () => {
    const calls = [
      () => collection.debtOrders(tenantId, otherTenantCustomerId),
      () =>
        collection.entries(tenantId, otherTenantCustomerId, {
          page: 1,
          limit: 10,
        }),
      () =>
        collection.collect(tenantId, owner, otherTenantCustomerId, {
          amount: 1,
          method: 'CASH',
        }),
    ];
    for (const call of calls) {
      expect((await codeOf(call()))?.code).toBe(ErrorCode.CUSTOMER_NOT_FOUND);
    }
  });

  it('collects FIFO across two orders and cash with a drawer goes to that drawer', async () => {
    const result = await collect(owner, 25_000_000, {
      locationId: branchId,
      note: 'Thu đợt 1',
    });
    expect(result.customer).toEqual({
      id: customerId,
      outstandingDebt: 5_000_000,
    });
    expect(result.allocations.map((a) => [a.orderId, a.amount])).toEqual([
      [orderA, 20_000_000],
      [orderB, 5_000_000],
    ]);
    const a = await prisma.order.findUniqueOrThrow({ where: { id: orderA } });
    const b = await prisma.order.findUniqueOrThrow({ where: { id: orderB } });
    expect(Number(a.debtOutstanding)).toBe(0);
    expect(Number(b.debtOutstanding)).toBe(5_000_000);
    expect(Number(b.debtPaid)).toBe(5_000_000);

    const flows = await prisma.cashFlow.findMany({
      where: { tenantId, payment: { kind: PaymentKind.DEBT } },
    });
    expect(flows).toHaveLength(2);
    for (const f of flows) {
      expect(f).toMatchObject({
        flowType: 'INCOME',
        category: 'ORDER_PAYMENT',
        fund: 'DRAWER',
        locationId: branchId,
      });
    }
    // Chủ shop khác người thu được báo.
    expect(notify).toHaveBeenCalledTimes(0);
  });

  it('bank transfer lands in the bank fund, and a collector other than the owner notifies the owner', async () => {
    const result = await collect(staff, 2_000_000, {
      method: 'BANK_TRANSFER',
      orderId: orderB,
    });
    expect(result.allocations).toHaveLength(1);
    const flow = await prisma.cashFlow.findFirstOrThrow({
      where: { tenantId, paymentId: result.allocations[0].paymentId },
    });
    expect(flow).toMatchObject({
      fund: 'BANK',
      paymentMethod: 'BANK_TRANSFER',
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0].recipientIds).toEqual([ownerId]);
    expect(await debtOf()).toBe(3_000_000);
  });

  it('rejects a drawer the collector cannot act at, or one of another tenant', async () => {
    const wrongBranch = await codeOf(
      collect(staff, 1_000, { locationId: otherBranchId }),
    );
    expect(wrongBranch?.code).toBe(ErrorCode.LOCATION_NOT_FOUND);
    const foreign = await codeOf(
      collect(owner, 1_000, { locationId: randomUUID() }),
    );
    expect(foreign?.code).toBe(ErrorCode.LOCATION_NOT_FOUND);
    expect(await debtOf()).toBe(3_000_000);
  });

  it('rejects an overpayment with 400 and the max, and an order with no debt with 409', async () => {
    const over = await codeOf(collect(owner, 3_000_001));
    expect(over).toMatchObject({
      code: ErrorCode.CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT,
      max: 3_000_000,
      statusCode: 400,
    });
    const owedNot = await codeOf(collect(owner, 1_000, { orderId: orderA }));
    expect(owedNot).toMatchObject({
      code: ErrorCode.CUSTOMER_DEBT_ORDER_NOT_OWED,
      statusCode: 409,
    });
    expect(await debtOf()).toBe(3_000_000);
  });

  it('two simultaneous collectors: one wins and the debt never goes negative', async () => {
    const results = await Promise.allSettled([
      collect(owner, 2_000_000),
      collect(staff, 2_000_000),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0].reason.getResponse().code).toBe(
      ErrorCode.CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT,
    );
    expect(await debtOf()).toBe(1_000_000);
  });

  it('keeps the ledger: PAYMENT rows with a running balance, filterable, newest first', async () => {
    const all = await collection.entries(tenantId, customerId, {
      page: 1,
      limit: 50,
    });
    expect(all.customer).toMatchObject({
      id: customerId,
      name: 'Khách nợ',
      outstandingDebt: 1_000_000,
      creditLimit: 0,
    });
    expect(all.data[0].balanceAfter).toBe(1_000_000);
    const payments = await collection.entries(tenantId, customerId, {
      page: 1,
      limit: 2,
      entryType: 'PAYMENT',
    });
    expect(payments.data).toHaveLength(2);
    expect(payments.data.every((e) => e.entryType === 'PAYMENT')).toBe(true);
    expect(payments.data.every((e) => e.amount < 0)).toBe(true);
    expect(payments.pagination.total).toBe(4);
  });

  it('lists customers with outstandingDebt, creditLimit and the hasDebt filter', async () => {
    const zero = await customers.create(tenantId, { name: 'Khách sạch' });
    const withDebt = await customers.findAll(tenantId, {
      page: 1,
      limit: 50,
      hasDebt: true,
    });
    expect(withDebt.data.map((c) => c.id)).toEqual([customerId]);
    expect(withDebt.data[0]).toMatchObject({
      outstandingDebt: 1_000_000,
      creditLimit: 0,
    });
    const all = await customers.findAll(tenantId, {
      page: 1,
      limit: 50,
    });
    expect(all.data.map((c) => c.id)).toContain(zero.id);
  });

  it('refuses to delete a customer who still owes (single and bulk), allows once settled', async () => {
    const single = await codeOf(customers.remove(tenantId, customerId));
    expect(single).toMatchObject({
      code: ErrorCode.CUSTOMER_HAS_DEBT,
      statusCode: 409,
    });
    const bulk = await codeOf(customers.removeMany(tenantId, [customerId]));
    expect(bulk?.code).toBe(ErrorCode.CUSTOMER_HAS_DEBT);

    await collect(owner, 1_000_000);
    expect(await debtOf()).toBe(0);
    expect(await collection.debtOrders(tenantId, customerId)).toEqual([]);
    await expect(customers.remove(tenantId, customerId)).resolves.toBeDefined();
  });

  it('guards the collect route with customers:collect_debt', () => {
    const meta = Reflect.getMetadata(
      PERMISSIONS_KEY,
      (CustomerController.prototype as unknown as Record<string, object>)
        .collectDebt,
    ) as { resource: string; actions: string[] };
    expect(meta.resource).toBe('customers');
    expect(meta.actions).toEqual(['collect_debt']);
    expect(can(staffNoPerm, 'customers', 'collect_debt')).toBe(false);
    expect(can(staff, 'customers', 'collect_debt')).toBe(true);
  });

  it('keeps every money invariant', async () => {
    await assertMoneyInvariants(prisma, tenantId);
  });
});
