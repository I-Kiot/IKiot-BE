import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { assertMoneyInvariants } from './helpers/money-invariants';
import { deleteTenantMoneyTrail } from './helpers/cleanup-money';
import { StockUnitLedger } from './../src/modules/stock-units/stock-unit-ledger.service';
import { InvoiceService } from './../src/modules/invoices/invoices.service';
import { InventoryService } from './../src/modules/inventories/inventories.service';
import { NotificationService } from './../src/modules/notifications/notifications.service';
import { FulfillmentService } from './../src/modules/fulfillments/fulfillments.service';
import { ShipmentService } from './../src/modules/shipments/shipments.service';
import { ShipmentDeliveryService } from './../src/modules/shipments/shipment-delivery.service';
import { OrderService } from './../src/modules/orders/orders.service';
import { OrderPickupService } from './../src/modules/orders/order-pickup.service';
import { OrderReturnService } from './../src/modules/order-returns/order-returns.service';
import { CustomerDebtService } from './../src/modules/customers/customer-debt.service';
import { writePaymentCashFlow } from './../src/modules/orders/order-cash-flow';
import { syncOrderPaymentStatus } from './../src/modules/orders/payment-status';
import { CashFlowCategory } from './../src/common/constants/cash-flow-category';
import { userActor } from './../src/modules/orders/order-events';
import {
  InventoryRefType,
  InventoryTxType,
  LotSourceType,
} from './../src/common/constants/inventory-ledger';
import {
  FulfillmentType,
  OrderPaymentStatus,
  OrderStatus,
} from './../src/common/constants/order-status';
import {
  DeliveryCollectionMethod,
  PaymentKind,
  PaymentMethod,
  PaymentRecordStatus,
} from './../src/common/constants/payment-method';
import {
  OrderReturnReason,
  ReturnCondition,
} from './../src/common/constants/return-status';
import { CarrierType } from './../src/common/constants/shipment-status';
import { SystemRole } from './../src/common/constants/system-role';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';

/** Nối công nợ vào luồng giao / giao tại quầy / trả hàng (Postgres thật). */
describe('Customer debt in delivery, counter pickup and returns', () => {
  let prisma: PrismaService;
  let fulfillments: FulfillmentService;
  let shipments: ShipmentService;
  let delivery: ShipmentDeliveryService;
  let pickups: OrderPickupService;
  let returns: OrderReturnService;
  let debt: CustomerDebtService;
  let inventory: InventoryService;
  const notify = jest.fn();

  const tenantId = randomUUID();
  const ownerId = randomUUID();
  const driverId = randomUUID();
  const roleId = randomUUID();
  const branchId = randomUUID();
  const warehouseId = randomUUID();
  const productId = randomUUID();
  const itemId = randomUUID();
  const customerId = randomUUID();

  const owner = {
    userId: ownerId,
    tenantId,
    systemRole: SystemRole.TENANT_OWNER,
    permissions: new Set<string>(),
    branchId: null,
    warehouseId: null,
  } as unknown as AuthUser;
  const driver = {
    ...owner,
    userId: driverId,
    systemRole: SystemRole.STAFF,
    warehouseId,
    permissions: new Set(['shipments:deliver']),
  } as unknown as AuthUser;

  const proof = ['https://img.example/proof.jpg'];
  const none = {
    proofPhotoUrls: proof,
    paymentMethod: DeliveryCollectionMethod.NONE,
    collectedAmount: 0,
  };

  /** Đơn đã đóng gói: `qty` món giá `unit`, cọc `deposit` (ghi ở deposit_amount), CREDIT hoặc thường. */
  async function packedOrder(opts: {
    qty: number;
    unit: number;
    deposit: number;
    credit: boolean;
    fulfillmentType?: string;
  }) {
    const id = randomUUID();
    const total = opts.qty * opts.unit;
    await prisma.order.create({
      data: {
        id,
        code: `CD-${id}`,
        tenantId,
        branchId,
        customerId,
        userId: ownerId,
        assigneeId: ownerId,
        status: OrderStatus.CONFIRMED,
        fulfillmentType: opts.fulfillmentType ?? FulfillmentType.HOME_DELIVERY,
        paymentTerms: opts.credit ? 'CREDIT' : 'NORMAL',
        grandTotal: total,
        depositAmount: opts.deposit,
        paymentStatus:
          opts.deposit >= total
            ? OrderPaymentStatus.PAID
            : OrderPaymentStatus.PARTIALLY_PAID,
        recipientName: 'Anh Nam',
        recipientPhone: '0912345678',
        deliveryAddress: '1 Cầu Giấy, Hà Nội',
        items: {
          create: [
            {
              productItemId: itemId,
              sku: 'BAN-CD',
              quantity: opts.qty,
              listUnitPrice: opts.unit,
              unitPrice: opts.unit,
              lineTotal: total,
              sourceLocationId: warehouseId,
            },
          ],
        },
      },
    });
    if (opts.deposit > 0) {
      // Cọc là khoản thật có dòng sổ thu chi.
      await prisma.$transaction(async (tx) => {
        const payment = await tx.payment.create({
          data: {
            tenantId,
            orderId: id,
            kind: PaymentKind.DEPOSIT,
            method: PaymentMethod.BANK_TRANSFER,
            amount: opts.deposit,
            status: PaymentRecordStatus.PAID,
            paidAt: new Date(),
            locationId: branchId,
            createdById: ownerId,
          },
          select: { id: true, amount: true, method: true },
        });
        await writePaymentCashFlow(tx, {
          tenantId,
          payment,
          category: CashFlowCategory.ORDER_PAYMENT,
          orderId: id,
          orderCode: `CD-${id}`,
          locationId: branchId,
          createdById: ownerId,
          description: 'Cọc (fixture)',
        });
        await syncOrderPaymentStatus(tx, id);
      });
    }
    await fulfillments.packOrder(owner, id, {});
    return id;
  }

  /** Đơn đang giao (SHIPPING) với shipper nội bộ. */
  async function shipping(opts: Parameters<typeof packedOrder>[0]) {
    const orderId = await packedOrder(opts);
    const created = await shipments.create(owner, tenantId, {
      orderId,
      carrierType: CarrierType.INTERNAL,
      driverId,
    });
    await shipments.pickUp(driver, tenantId, created.id, {});
    await shipments.shipOrder(owner, tenantId, orderId, {});
    return { orderId, shipmentId: created.id };
  }

  const orderOf = (id: string) =>
    prisma.order.findUniqueOrThrow({ where: { id } });
  const customerDebt = async () =>
    Number(
      (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } }))
        .outstandingDebt,
    );
  const journalOf = (orderId: string) =>
    prisma.salesJournalEntry.findMany({
      where: { orderId },
      orderBy: { postedAt: 'asc' },
    });
  const entriesOf = (orderId: string) =>
    prisma.customerDebtEntry.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
  const vnDay = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
      d,
    );

  /** Trả `quantity` món của đơn rồi vào kiểm hàng (INSPECTING). */
  async function inspecting(orderId: string, quantity: number) {
    const line = await prisma.orderItem.findFirstOrThrow({
      where: { orderId },
    });
    const created = await returns.create(owner, tenantId, {
      orderId,
      reason: OrderReturnReason.CUSTOMER_RETURN,
      items: [{ orderItemId: line.id, quantity }],
    });
    await returns.receive(owner, tenantId, created.id);
    return { returnId: created.id, lineId: line.id };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        InvoiceService,
        CustomerDebtService,
        InventoryService,
        StockUnitLedger,
        FulfillmentService,
        ShipmentService,
        ShipmentDeliveryService,
        OrderPickupService,
        OrderReturnService,
        {
          provide: OrderService,
          useValue: {
            branchScope: () => ({}),
            findOne: (_user: AuthUser, _tenant: string, id: string) =>
              prisma.order.findUniqueOrThrow({ where: { id } }),
          },
        },
        {
          provide: NotificationService,
          useValue: {
            managersOfLocation: () => Promise.resolve([]),
            tenantOwners: () => Promise.resolve([ownerId]),
            transactionRecipients: () => Promise.resolve([]),
            notify,
          },
        },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    fulfillments = moduleRef.get(FulfillmentService);
    shipments = moduleRef.get(ShipmentService);
    delivery = moduleRef.get(ShipmentDeliveryService);
    pickups = moduleRef.get(OrderPickupService);
    returns = moduleRef.get(OrderReturnService);
    debt = moduleRef.get(CustomerDebtService);
    inventory = moduleRef.get(InventoryService);

    await prisma.tenant.create({
      data: {
        id: tenantId,
        name: 'customer-debt-e2e',
        bankingBankName: 'VCB',
        bankingAccountNumber: '0123456709',
        bankingAccountName: 'NOI THAT DEMO',
        bankingSepayLinkedAt: new Date(),
      },
    });
    await prisma.role.create({
      data: {
        id: roleId,
        tenantId,
        name: 'Shipper',
        permissions: { create: { resource: 'shipments', action: 'deliver' } },
      },
    });
    await prisma.user.create({
      data: {
        id: ownerId,
        tenantId,
        phoneNumber: `cd-${ownerId}`,
        systemRole: SystemRole.TENANT_OWNER,
      },
    });
    await prisma.user.create({
      data: {
        id: driverId,
        tenantId,
        roleId,
        phoneNumber: `cd-${driverId}`,
        systemRole: SystemRole.STAFF,
      },
    });
    await prisma.location.create({
      data: { id: branchId, tenantId, name: 'CN debt', type: 'BRANCH' },
    });
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.location.create({
      data: { id: warehouseId, tenantId, name: 'Kho debt', type: 'WAREHOUSE' },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Nội thất' },
    });
    await prisma.productItem.create({
      data: {
        id: itemId,
        tenantId,
        productId,
        productName: 'Bàn',
        productCode: `CD-${itemId}`,
        retailPrice: 1000,
        costPrice: 100,
      },
    });
    await prisma.customer.create({
      data: { id: customerId, tenantId, name: 'Khách nợ' },
    });
    await prisma.$transaction((tx) =>
      inventory.openLot(tx, {
        tenantId,
        locationId: warehouseId,
        productItemId: itemId,
        quantity: 500,
        unitCost: 100,
        sourceType: LotSourceType.SUPPLIER,
        ledger: {
          type: InventoryTxType.IMPORT,
          referenceType: InventoryRefType.STOCK_MOVEMENT,
          referenceId: 'customer-debt-e2e',
        },
      }),
    );
  });

  afterAll(async () => {
    await prisma.orderReturnItem.deleteMany({
      where: { orderReturn: { tenantId } },
    });
    await prisma.orderReturn.deleteMany({ where: { tenantId } });
    await prisma.shipment.deleteMany({ where: { tenantId } });
    await prisma.fulfillmentPackage.deleteMany({ where: { tenantId } });
    await prisma.fulfillmentItem.deleteMany({
      where: { fulfillment: { tenantId } },
    });
    await prisma.fulfillment.deleteMany({ where: { tenantId } });
    await deleteTenantMoneyTrail(prisma, tenantId);
    await prisma.payment.deleteMany({ where: { tenantId } });
    await prisma.inventoryTransaction.deleteMany({ where: { tenantId } });
    await prisma.inventoryLot.deleteMany({ where: { tenantId } });
    await prisma.invoice.deleteMany({ where: { tenantId } });
    await prisma.orderItem.deleteMany({ where: { order: { tenantId } } });
    await prisma.order.deleteMany({ where: { tenantId } });
    await prisma.inventory.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.productItem.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.branch.deleteMany({ where: { tenantId } });
    await prisma.location.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.role.deleteMany({ where: { tenantId } });
    await prisma.notification.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  beforeEach(() => notify.mockClear());

  describe('Ví dụ A: giao đơn công nợ rồi thu nợ', () => {
    it('shows amountDue 0 to the shipper, completes on delivery with SALE, invoice and debt 200', async () => {
      const before = await customerDebt();
      const { orderId, shipmentId } = await shipping({
        qty: 10,
        unit: 100,
        deposit: 800,
        credit: true,
      });
      const mine = await delivery.listMine(driver, tenantId);
      expect(mine.find((r) => r.id === shipmentId)?.order.amountDue).toBe(0);

      const shipment = await delivery.deliver(
        driver,
        tenantId,
        shipmentId,
        none,
      );
      expect(shipment.order.amountDue).toBe(0);
      const order = await orderOf(orderId);
      expect(order.status).toBe(OrderStatus.COMPLETED);
      expect(order.deliveredAt).not.toBeNull();
      expect(Number(order.debtAmount)).toBe(200);
      expect(Number(order.debtOutstanding)).toBe(200);
      expect(await customerDebt()).toBe(before + 200);

      const journal = await journalOf(orderId);
      expect(journal.map((j) => j.entryType)).toEqual(['SALE']);
      expect(Number(journal[0].totalAmount)).toBe(1000);
      expect(vnDay(journal[0].businessDate)).toBe(vnDay(order.deliveredAt!));
      expect(await prisma.invoice.count({ where: { orderId } })).toBe(1);
      const [charge] = await entriesOf(orderId);
      expect(charge).toMatchObject({ entryType: 'CHARGE' });
      expect(Number(charge.amount)).toBe(200);
      // Shipper không giữ khoản nào.
      expect(
        await prisma.payment.count({
          where: {
            orderId,
            status: PaymentRecordStatus.PAID,
            kind: { not: PaymentKind.DEPOSIT },
          },
        }),
      ).toBe(0);

      // Thu nợ 200: nợ về 0, quỹ +200, doanh thu không thêm.
      const result = await debt.collect({
        tenantId,
        customerId,
        amount: 200,
        method: 'BANK_TRANSFER',
        orderId,
        actor: userActor(owner),
      });
      expect(result.allocations).toHaveLength(1);
      expect(await customerDebt()).toBe(before);
      const paid = await orderOf(orderId);
      expect(Number(paid.debtOutstanding)).toBe(0);
      expect(Number(paid.debtPaid)).toBe(200);
      expect(paid.paymentStatus).toBe(OrderPaymentStatus.PAID);
      const debtPayment = await prisma.payment.findFirstOrThrow({
        where: { orderId, kind: PaymentKind.DEBT },
      });
      const flow = await prisma.cashFlow.findFirstOrThrow({
        where: { paymentId: debtPayment.id },
      });
      expect(Number(flow.amount)).toBe(200);
      expect(await journalOf(orderId)).toHaveLength(1);
    });

    it('refuses a shipper collection on a credit order and any later QR / cash top-up', async () => {
      const { orderId, shipmentId } = await shipping({
        qty: 10,
        unit: 100,
        deposit: 800,
        credit: true,
      });
      await expect(
        delivery.deliver(driver, tenantId, shipmentId, {
          proofPhotoUrls: proof,
          paymentMethod: DeliveryCollectionMethod.CASH,
          collectedAmount: 200,
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.ORDER_COLLECTION_AMOUNT_MISMATCH },
      });
      await delivery.deliver(driver, tenantId, shipmentId, none);
      await expect(
        delivery.payCash(driver, tenantId, shipmentId, {}),
      ).rejects.toBeDefined();
      await expect(
        delivery.reissueQr(driver, tenantId, shipmentId),
      ).rejects.toBeDefined();
      expect(
        await prisma.payment.count({
          where: {
            orderId,
            kind: { notIn: [PaymentKind.DEBT, PaymentKind.DEPOSIT] },
          },
        }),
      ).toBe(0);
    });

    it('leaves a normal order untouched: shipper still collects the balance', async () => {
      const { orderId, shipmentId } = await shipping({
        qty: 10,
        unit: 100,
        deposit: 800,
        credit: false,
      });
      const mine = await delivery.listMine(driver, tenantId);
      expect(mine.find((r) => r.id === shipmentId)?.order.amountDue).toBe(200);
      await delivery.deliver(driver, tenantId, shipmentId, {
        proofPhotoUrls: proof,
        paymentMethod: DeliveryCollectionMethod.CASH,
        collectedAmount: 200,
      });
      const order = await orderOf(orderId);
      expect(order.status).toBe(OrderStatus.RECEIVED);
      expect(Number(order.debtAmount)).toBe(0);
      expect(await entriesOf(orderId)).toHaveLength(0);
    });
  });

  describe('Ví dụ B: trả hàng khi còn nợ', () => {
    it('RETURN -100 cuts the debt by 100 and suggests no refund', async () => {
      const before = await customerDebt();
      const { orderId, shipmentId } = await shipping({
        qty: 10,
        unit: 100,
        deposit: 800,
        credit: true,
      });
      await delivery.deliver(driver, tenantId, shipmentId, none);
      const { returnId, lineId } = await inspecting(orderId, 1);

      const view = await returns.findOne(owner, tenantId, returnId);
      expect(view.refundSuggestion).toMatchObject({
        suggested: 0,
        max: 0,
        debtOffset: 100,
        goodsValue: 100,
      });
      await returns.inspect(owner, tenantId, returnId, {
        items: [{ orderItemId: lineId, condition: ReturnCondition.GOOD }],
      });

      const order = await orderOf(orderId);
      expect(Number(order.debtReturned)).toBe(100);
      expect(Number(order.debtOutstanding)).toBe(100);
      expect(await customerDebt()).toBe(before + 100);
      const journal = await journalOf(orderId);
      expect(journal.map((j) => j.entryType)).toEqual(['SALE', 'RETURN']);
      expect(Number(journal[1].totalAmount)).toBe(-100);
      const entries = await entriesOf(orderId);
      expect(entries.map((e) => e.entryType)).toEqual(['CHARGE', 'RETURN']);
      expect(Number(entries[1].amount)).toBe(-100);

      // Không hoàn được gì khi khách còn nợ.
      const second = await inspecting(orderId, 1);
      await expect(
        returns.inspect(owner, tenantId, second.returnId, {
          items: [
            { orderItemId: second.lineId, condition: ReturnCondition.GOOD },
          ],
          refund: { amount: 1, method: PaymentMethod.CASH },
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.ORDER_REFUND_EXCEEDS_PAID },
      });
    });
  });

  describe('Ví dụ C: trả vượt số còn nợ', () => {
    it('clears the debt, suggests the excess and refuses a refund above it', async () => {
      const before = await customerDebt();
      const { orderId, shipmentId } = await shipping({
        qty: 10,
        unit: 1000,
        deposit: 8000,
        credit: true,
      });
      await delivery.deliver(driver, tenantId, shipmentId, none);
      expect(await customerDebt()).toBe(before + 2000);

      const { returnId, lineId } = await inspecting(orderId, 5);
      const view = await returns.findOne(owner, tenantId, returnId);
      expect(view.refundSuggestion).toMatchObject({
        suggested: 3000,
        max: 3000,
        debtOffset: 2000,
      });
      const items = [{ orderItemId: lineId, condition: ReturnCondition.GOOD }];

      // Đơn công nợ phải nêu số hoàn khi có phần trả dư.
      await expect(
        returns.inspect(owner, tenantId, returnId, { items }),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.ORDER_RETURN_REFUND_REQUIRED },
      });
      await expect(
        returns.inspect(owner, tenantId, returnId, {
          items,
          refund: { amount: 3001, method: PaymentMethod.BANK_TRANSFER },
        }),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.ORDER_REFUND_EXCEEDS_PAID },
      });
      await returns.inspect(owner, tenantId, returnId, {
        items,
        refund: { amount: 3000, method: PaymentMethod.BANK_TRANSFER },
      });

      const order = await orderOf(orderId);
      expect(Number(order.debtOutstanding)).toBe(0);
      expect(Number(order.debtReturned)).toBe(2000);
      expect(await customerDebt()).toBe(before);
      const journal = await journalOf(orderId);
      expect(Number(journal[1].totalAmount)).toBe(-5000);
      expect(
        await prisma.payment.count({
          where: { orderId, kind: PaymentKind.REFUND },
        }),
      ).toBe(1);
    });
  });

  describe('Giao tại quầy', () => {
    it('hands over a credit pickup order with a balance due, cancels the open QR and charges the debt', async () => {
      const before = await customerDebt();
      const orderId = await packedOrder({
        qty: 10,
        unit: 100,
        deposit: 300,
        credit: true,
        fulfillmentType: FulfillmentType.STORE_PICKUP,
      });
      const collected = await pickups.collect(owner, tenantId, orderId, {
        method: DeliveryCollectionMethod.BANK_TRANSFER_QR,
      });
      expect(collected.payment).not.toBeNull();

      await pickups.handOver(owner, tenantId, orderId, {});
      const order = await orderOf(orderId);
      expect(order.status).toBe(OrderStatus.COMPLETED);
      expect(Number(order.debtAmount)).toBe(700);
      expect(await customerDebt()).toBe(before + 700);
      const qr = await prisma.payment.findMany({
        where: { orderId, method: PaymentMethod.SEPAY },
      });
      expect(qr.every((p) => p.status === PaymentRecordStatus.CANCELLED)).toBe(
        true,
      );
      const journal = await journalOf(orderId);
      expect(journal.map((j) => j.entryType)).toEqual(['SALE']);
      expect((await entriesOf(orderId)).map((e) => e.entryType)).toEqual([
        'CHARGE',
      ]);
      // Sau khi giao, không thu thêm tại quầy.
      await expect(
        pickups.collect(owner, tenantId, orderId, {
          method: DeliveryCollectionMethod.CASH,
        }),
      ).rejects.toBeDefined();
    });

    it('still blocks a normal pickup order with a balance due', async () => {
      const orderId = await packedOrder({
        qty: 10,
        unit: 100,
        deposit: 300,
        credit: false,
        fulfillmentType: FulfillmentType.STORE_PICKUP,
      });
      await expect(
        pickups.handOver(owner, tenantId, orderId, {}),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.ORDER_PICKUP_BALANCE_DUE },
      });
    });
  });

  it('keeps the money invariants (including customer debt)', async () => {
    await assertMoneyInvariants(prisma, tenantId);
  });
});
