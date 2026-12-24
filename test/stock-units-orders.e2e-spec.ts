import 'dotenv/config';
import { CustomerDebtService } from '../src/modules/customers/customer-debt.service';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { InventoryService } from './../src/modules/inventories/inventories.service';
import { InvoiceService } from './../src/modules/invoices/invoices.service';
import { NotificationService } from './../src/modules/notifications/notifications.service';
import { FulfillmentService } from './../src/modules/fulfillments/fulfillments.service';
import { ShipmentService } from './../src/modules/shipments/shipments.service';
import { ShipmentDeliveryService } from './../src/modules/shipments/shipment-delivery.service';
import { OrderService } from './../src/modules/orders/orders.service';
import { OrderPickupService } from './../src/modules/orders/order-pickup.service';
import { OrderCancelService } from './../src/modules/orders/order-cancel.service';
import { StockUnitLedger } from './../src/modules/stock-units/stock-unit-ledger.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import {
  InventoryRefType,
  InventoryTxType,
  LotSourceType,
} from './../src/common/constants/inventory-ledger';
import {
  FulfillmentType,
  OrderStatus,
} from './../src/common/constants/order-status';
import {
  PaymentKind,
  PaymentMethod,
  PaymentRecordStatus,
} from './../src/common/constants/payment-method';
import { CarrierType } from './../src/common/constants/shipment-status';
import { SystemRole } from './../src/common/constants/system-role';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';
import { stockUnitViolations } from './helpers/stock-unit-invariants';

/** Đóng gói, huỷ, vận chuyển và giao tại quầy với SKU theo dõi từng chiếc (Postgres thật). */
describe('Stock units – pack, cancel, ship and counter handover', () => {
  let prisma: PrismaService;
  let fulfillments: FulfillmentService;
  let shipments: ShipmentService;
  let pickups: OrderPickupService;
  let cancels: OrderCancelService;
  let inventory: InventoryService;
  let stockUnits: StockUnitsService;

  const tenantId = randomUUID();
  const ownerId = randomUUID();
  const driverId = randomUUID();
  const roleId = randomUUID();
  const branchId = randomUUID();
  const warehouseId = randomUUID();
  const productId = randomUUID();
  const chairId = randomUUID(); // SKU SERIAL ngay từ đầu
  const lateId = randomUUID(); // SKU đóng gói trước khi bật SERIAL
  const plainId = randomUUID(); // SKU không bao giờ bật SERIAL
  const customerId = randomUUID();
  const lotOld = randomUUID();
  const lotNew = randomUUID();
  const notify = jest.fn();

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

  /** Đơn CONFIRMED một dòng; `pickup` thì khách tới lấy và đã trả đủ. */
  async function confirmedOrder(
    productItemId: string,
    quantity: number,
    pickup = false,
  ) {
    const id = randomUUID();
    const total = 1000 * quantity;
    await prisma.order.create({
      data: {
        id,
        code: `SUO-${id}`,
        tenantId,
        branchId,
        customerId,
        userId: ownerId,
        assigneeId: ownerId,
        status: OrderStatus.CONFIRMED,
        fulfillmentType: pickup
          ? FulfillmentType.STORE_PICKUP
          : FulfillmentType.HOME_DELIVERY,
        grandTotal: total,
        depositAmount: pickup ? total : 0,
        recipientName: 'Anh Nam',
        recipientPhone: '0912345678',
        deliveryAddress: '1 Cầu Giấy, Hà Nội',
        items: {
          create: [
            {
              productItemId,
              sku: 'GHE-SU',
              quantity,
              listUnitPrice: 1000,
              unitPrice: 1000,
              lineTotal: total,
              sourceLocationId: warehouseId,
            },
          ],
        },
        payments: pickup
          ? {
              create: {
                tenantId,
                kind: PaymentKind.DEPOSIT,
                method: PaymentMethod.CASH,
                amount: total,
                status: PaymentRecordStatus.PAID,
                paidAt: new Date(),
              },
            }
          : undefined,
      },
    });
    return id;
  }

  /** Đơn CONFIRMED nhiều dòng giao tận nơi, cùng kho xuất; trả id đơn và id dòng theo thứ tự. */
  async function confirmedOrderLines(
    lines: { productItemId: string; sku: string; quantity: number }[],
  ) {
    const id = randomUUID();
    const lineIds = lines.map(() => randomUUID());
    const total = lines.reduce((sum, l) => sum + 1000 * l.quantity, 0);
    await prisma.order.create({
      data: {
        id,
        code: `SUO-${id}`,
        tenantId,
        branchId,
        customerId,
        userId: ownerId,
        assigneeId: ownerId,
        status: OrderStatus.CONFIRMED,
        fulfillmentType: FulfillmentType.HOME_DELIVERY,
        grandTotal: total,
        recipientName: 'Anh Nam',
        recipientPhone: '0912345678',
        deliveryAddress: '1 Cầu Giấy, Hà Nội',
        items: {
          create: lines.map((l, i) => ({
            id: lineIds[i],
            productItemId: l.productItemId,
            sku: l.sku,
            quantity: l.quantity,
            listUnitPrice: 1000,
            unitPrice: 1000,
            lineTotal: 1000 * l.quantity,
            sourceLocationId: warehouseId,
          })),
        },
      },
    });
    return { orderId: id, lineIds };
  }

  /** Chiếc ghế trên kệ theo đúng thứ tự tự gán: lô nhận trước, rồi số thứ tự. */
  const chairsFifo = () =>
    prisma.stockUnit.findMany({
      where: { tenantId, productItemId: chairId, status: 'IN_STOCK' },
      orderBy: [{ lot: { receivedAt: 'asc' } }, { unitNo: 'asc' }],
    });

  const lineOf = async (orderId: string) =>
    (await prisma.orderItem.findFirstOrThrow({ where: { orderId } })).id;
  const stockOf = (productItemId: string) =>
    prisma.inventory.findFirstOrThrow({
      where: { tenantId, locationId: warehouseId, productItemId },
    });
  const lotRemaining = async (id: string) =>
    (await prisma.inventoryLot.findUniqueOrThrow({ where: { id } }))
      .remainingQuantity;
  const unitsOf = (orderItemId: string) =>
    prisma.stockUnit.findMany({
      where: { tenantId, orderItemId },
      orderBy: { unitNo: 'asc' },
    });
  const unitByLot = (lotId: string) =>
    prisma.stockUnit.findMany({
      where: { tenantId, lotId, status: 'IN_STOCK' },
      orderBy: { unitNo: 'asc' },
    });

  /** Giao đơn vận chuyển: gán shipper, shipper lấy hàng, kho xác nhận xuất. */
  async function shipOut(orderId: string) {
    const created = await shipments.create(owner, tenantId, {
      orderId,
      carrierType: CarrierType.INTERNAL,
      driverId,
    });
    await shipments.pickUp(driver, tenantId, created.id, {});
    await shipments.shipOrder(owner, tenantId, orderId, {});
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        InvoiceService,
        CustomerDebtService,
        InventoryService,
        StockUnitLedger,
        StockUnitsService,
        FulfillmentService,
        ShipmentService,
        ShipmentDeliveryService,
        OrderPickupService,
        OrderCancelService,
        {
          provide: OrderService,
          useValue: {
            branchScope: () => ({}),
            findOne: (_u: AuthUser, _t: string, id: string) =>
              prisma.order.findUniqueOrThrow({ where: { id } }),
          },
        },
        {
          provide: NotificationService,
          useValue: {
            managersOfLocation: () => Promise.resolve([]),
            tenantOwners: () => Promise.resolve([ownerId]),
            notify,
          },
        },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    fulfillments = moduleRef.get(FulfillmentService);
    shipments = moduleRef.get(ShipmentService);
    pickups = moduleRef.get(OrderPickupService);
    cancels = moduleRef.get(OrderCancelService);
    inventory = moduleRef.get(InventoryService);
    stockUnits = moduleRef.get(StockUnitsService);

    await prisma.tenant.create({
      data: { id: tenantId, name: 'units-orders-e2e' },
    });
    await prisma.role.create({
      data: {
        id: roleId,
        tenantId,
        name: 'Shipper',
        permissions: { create: { resource: 'shipments', action: 'deliver' } },
      },
    });
    await prisma.user.createMany({
      data: [
        { id: ownerId, roleId: null, role: SystemRole.TENANT_OWNER },
        { id: driverId, roleId, role: SystemRole.STAFF },
      ].map(({ id, roleId: r, role }) => ({
        id,
        tenantId,
        roleId: r,
        phoneNumber: `suo-${id}`,
        systemRole: role,
      })),
    });
    await prisma.location.create({
      data: { id: branchId, tenantId, name: 'CN units', type: 'BRANCH' },
    });
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.location.create({
      data: { id: warehouseId, tenantId, name: 'Kho units', type: 'WAREHOUSE' },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Nội thất' },
    });
    for (const [id, sku] of [
      [chairId, 'GHE-SU'],
      [lateId, 'BAN-LATE'],
      [plainId, 'DEN-PLAIN'],
    ]) {
      await prisma.productItem.create({
        data: {
          id,
          tenantId,
          productId,
          productName: 'Ghế',
          productCode: `SU-${id}`,
          sku,
          retailPrice: 1000,
          costPrice: 100,
        },
      });
    }
    await prisma.customer.create({
      data: { id: customerId, tenantId, name: 'Khách' },
    });

    const open = (productItemId: string, quantity: number, unitCost: number) =>
      prisma.$transaction((tx) =>
        inventory.openLot(tx, {
          tenantId,
          locationId: warehouseId,
          productItemId,
          quantity,
          unitCost,
          sourceType: LotSourceType.SUPPLIER,
          ledger: {
            type: InventoryTxType.IMPORT,
            referenceType: InventoryRefType.STOCK_MOVEMENT,
            referenceId: 'units-orders-e2e',
          },
        }),
      );
    await open(chairId, 4, 100);
    await open(chairId, 4, 200);
    // Hai lô của ghế: lô cũ nhận trước, lô mới nhận sau.
    const lots = await prisma.inventoryLot.findMany({
      where: { tenantId, productItemId: chairId },
      orderBy: { unitCost: 'asc' },
    });
    await prisma.inventoryLot.update({
      where: { id: lots[0].id },
      data: { id: lotOld, receivedAt: new Date(Date.UTC(2026, 0, 1)) },
    });
    await prisma.inventoryLot.update({
      where: { id: lots[1].id },
      data: { id: lotNew, receivedAt: new Date(Date.UTC(2026, 0, 2)) },
    });
    await open(lateId, 5, 100);
    await open(plainId, 5, 100);
    await stockUnits.setTracking(tenantId, ownerId, chairId, 'SERIAL');
  });

  afterAll(async () => {
    await prisma.stockUnitEvent.deleteMany({ where: { tenantId } });
    await prisma.stockUnit.deleteMany({ where: { tenantId } });
    await prisma.shipment.deleteMany({ where: { tenantId } });
    await prisma.fulfillmentPackage.deleteMany({ where: { tenantId } });
    await prisma.fulfillmentItem.deleteMany({
      where: { fulfillment: { tenantId } },
    });
    await prisma.fulfillment.deleteMany({ where: { tenantId } });
    await prisma.inventoryTransaction.deleteMany({ where: { tenantId } });
    await prisma.inventoryLot.deleteMany({ where: { tenantId } });
    await prisma.cashFlow.deleteMany({ where: { tenantId } });
    await prisma.payment.deleteMany({ where: { tenantId } });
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
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  afterEach(async () => {
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  });

  it('packs without scanning: auto-picks FIFO units and cancel returns them to IN_STOCK', async () => {
    const orderId = await confirmedOrder(chairId, 2);
    const itemId = await lineOf(orderId);
    await fulfillments.packOrder(owner, orderId, {});

    const packed = await unitsOf(itemId);
    expect(packed).toHaveLength(2);
    expect(packed.every((u) => u.status === 'PACKED')).toBe(true);
    expect(packed.every((u) => u.lotId === lotOld)).toBe(true);
    expect(packed.every((u) => u.storageNodeId === null)).toBe(true);
    expect((await stockOf(chairId)).lockedStock).toBe(2);
    const events = await prisma.stockUnitEvent.findMany({
      where: { tenantId, orderItemId: itemId, type: 'PACK' },
    });
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.autoAssigned)).toBe(true);

    await cancels.cancel(owner, tenantId, orderId, { reason: 'Khách đổi ý' });
    const after = await prisma.stockUnit.findMany({
      where: { id: { in: packed.map((u) => u.id) } },
    });
    expect(after.every((u) => u.status === 'IN_STOCK')).toBe(true);
    expect(after.every((u) => u.orderItemId === null)).toBe(true);
    expect((await stockOf(chairId)).lockedStock).toBe(0);
    expect(
      await prisma.stockUnitEvent.count({
        where: {
          tenantId,
          type: 'UNPACK',
          unitId: { in: packed.map((u) => u.id) },
        },
      }),
    ).toBe(2);
  });

  it('packs scanned serials, rejects a wrong serial atomically, and ships the scanned unit own lot (not FIFO)', async () => {
    const [newUnit] = await unitByLot(lotNew);
    const orderId = await confirmedOrder(chairId, 1);
    const itemId = await lineOf(orderId);

    await expect(
      fulfillments.packOrder(owner, orderId, {
        units: [{ orderItemId: itemId, serials: ['NOPE-U1'] }],
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_NOT_FOUND },
    });
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    ).toBe(OrderStatus.CONFIRMED);

    await fulfillments.packOrder(owner, orderId, {
      units: [{ orderItemId: itemId, serials: [newUnit.serialCode] }],
    });
    const [packed] = await unitsOf(itemId);
    expect(packed).toMatchObject({ id: newUnit.id, status: 'PACKED' });
    const ev = await prisma.stockUnitEvent.findFirstOrThrow({
      where: { unitId: newUnit.id, type: 'PACK' },
    });
    expect(ev.autoAssigned).toBe(false);

    const oldBefore = await lotRemaining(lotOld);
    const newBefore = await lotRemaining(lotNew);
    await shipOut(orderId);

    // Lô mới bị trừ vì chiếc quét ở lô mới, dù FIFO sẽ rút lô cũ.
    expect(await lotRemaining(lotNew)).toBe(newBefore - 1);
    expect(await lotRemaining(lotOld)).toBe(oldBefore);
    const sold = await prisma.stockUnit.findUniqueOrThrow({
      where: { id: newUnit.id },
    });
    expect(sold).toMatchObject({
      status: 'SOLD',
      locationId: null,
      storageNodeId: null,
      orderItemId: itemId,
    });
    expect(
      await prisma.stockUnitEvent.count({
        where: { unitId: newUnit.id, type: 'SHIP', toStatus: 'SOLD' },
      }),
    ).toBe(1);
    expect((await stockOf(chairId)).lockedStock).toBe(0);
  });

  it('hands over at the counter: packed units become SOLD and lots are drawn per unit', async () => {
    const [newUnit] = await unitByLot(lotNew);
    const orderId = await confirmedOrder(chairId, 2, true);
    const itemId = await lineOf(orderId);
    await fulfillments.packOrder(owner, orderId, {
      units: [{ orderItemId: itemId, serials: [newUnit.serialCode] }],
    });
    const packed = await unitsOf(itemId);
    expect(packed).toHaveLength(2);
    const perLot = (lotId: string) =>
      packed.filter((u) => u.lotId === lotId).length;
    const before = [await lotRemaining(lotOld), await lotRemaining(lotNew)];

    await pickups.handOver(owner, tenantId, orderId, {});

    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    ).toBe(OrderStatus.COMPLETED);
    const sold = await prisma.stockUnit.findMany({
      where: { id: { in: packed.map((u) => u.id) } },
    });
    expect(sold.every((u) => u.status === 'SOLD')).toBe(true);
    expect([await lotRemaining(lotOld), await lotRemaining(lotNew)]).toEqual([
      before[0] - perLot(lotOld),
      before[1] - perLot(lotNew),
    ]);
  });

  it('ships an order packed before SERIAL was switched on, picking units from the shelf', async () => {
    const orderId = await confirmedOrder(lateId, 2);
    const itemId = await lineOf(orderId);
    await fulfillments.packOrder(owner, orderId, {});
    expect(
      await prisma.stockUnit.count({
        where: { tenantId, productItemId: lateId },
      }),
    ).toBe(0);

    await stockUnits.setTracking(tenantId, ownerId, lateId, 'SERIAL');
    expect(
      await prisma.stockUnit.count({
        where: { tenantId, productItemId: lateId, status: 'IN_STOCK' },
      }),
    ).toBe(5);

    await shipOut(orderId);
    const sold = await prisma.stockUnit.findMany({
      where: { tenantId, productItemId: lateId, status: 'SOLD' },
    });
    expect(sold).toHaveLength(2);
    expect(sold.every((u) => u.orderItemId === itemId)).toBe(true);
    const inv = await stockOf(lateId);
    expect([inv.stock, inv.lockedStock]).toEqual([3, 0]);
  });

  it('packs a mixed order: serial line partly scanned, the rest auto-assigned, plain line only locks stock', async () => {
    const fifo = await chairsFifo();
    const scannedUnit = fifo[fifo.length - 1]; // FIFO sẽ không chọn chiếc này trước
    const {
      orderId,
      lineIds: [chairLine, plainLine],
    } = await confirmedOrderLines([
      { productItemId: chairId, sku: 'GHE-SU', quantity: 2 },
      { productItemId: plainId, sku: 'DEN-PLAIN', quantity: 1 },
    ]);
    const plainLockedBefore = (await stockOf(plainId)).lockedStock;

    const result = await fulfillments.packOrder(owner, orderId, {
      units: [{ orderItemId: chairLine, serials: [scannedUnit.serialCode] }],
    });

    const packed = await unitsOf(chairLine);
    expect(packed).toHaveLength(2);
    expect(packed.map((u) => u.id)).toContain(scannedUnit.id);
    expect(packed.find((u) => u.id !== scannedUnit.id)?.id).toBe(fifo[0].id);
    expect(result.units).toHaveLength(2);
    expect(result.units).toEqual(
      expect.arrayContaining([
        {
          orderItemId: chairLine,
          serialCode: scannedUnit.serialCode,
          autoAssigned: false,
        },
        {
          orderItemId: chairLine,
          serialCode: fifo[0].serialCode,
          autoAssigned: true,
        },
      ]),
    );
    expect(await unitsOf(plainLine)).toHaveLength(0);
    expect((await stockOf(plainId)).lockedStock).toBe(plainLockedBefore + 1);

    await cancels.cancel(owner, tenantId, orderId, { reason: 'Dọn test' });
  });

  it('keeps a serial scanned on a later line away from an earlier line auto-pick of the same SKU', async () => {
    const [first] = await chairsFifo();
    const {
      orderId,
      lineIds: [autoLine, scanLine],
    } = await confirmedOrderLines([
      { productItemId: chairId, sku: 'GHE-SU', quantity: 1 },
      { productItemId: chairId, sku: 'GHE-SU', quantity: 1 },
    ]);

    // Cùng một serial trên hai dòng: từ chối, đơn vẫn CONFIRMED.
    await expect(
      fulfillments.packOrder(owner, orderId, {
        units: [
          { orderItemId: autoLine, serials: [first.serialCode] },
          { orderItemId: scanLine, serials: [first.serialCode] },
        ],
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST },
    });
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    ).toBe(OrderStatus.CONFIRMED);

    // Dòng sau quét đúng chiếc FIFO đầu tiên; dòng trước tự gán phải lấy chiếc khác.
    await fulfillments.packOrder(owner, orderId, {
      units: [{ orderItemId: scanLine, serials: [first.serialCode] }],
    });
    const [scanned] = await unitsOf(scanLine);
    const [auto] = await unitsOf(autoLine);
    expect(scanned.id).toBe(first.id);
    expect(auto.id).not.toBe(first.id);
    expect(auto.status).toBe('PACKED');

    await cancels.cancel(owner, tenantId, orderId, { reason: 'Dọn test' });
  });
});
