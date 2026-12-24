import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceService } from '../invoices/invoices.service';
import { lockOrder } from '../orders/order-lock';
import { postOtherIncome, postReturn } from '../orders/sales-journal';
import {
  SalesJournalEntryType,
  SalesJournalSource,
} from '../../common/constants/sales-journal';
import {
  CustomerDebtService,
  refundableFor,
} from '../customers/customer-debt.service';
import { PaymentTerms } from '../../common/constants/customer-debt';
import { recordRefund, refundSuggestionOf } from '../orders/order-refund';
import { lockOpenDrawer } from '../cash-drawer-sessions/drawer-balance';
import { derivePaymentStatus, paymentRowsOf } from '../orders/payment-status';
import { netLineValues } from '../orders/sales-math';
import { sliceValue, toDong } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { StockUnitLedger } from '../stock-units/stock-unit-ledger.service';
import { returnLineStock } from '../orders/order-line-units';
import { UnitEventType, UnitStatus } from '../../common/constants/stock-unit';
import { InventoryService } from '../inventories/inventories.service';
import { OrderService } from '../orders/orders.service';
import { NotificationService } from '../notifications/notifications.service';
import { OrderReturnNotificationTemplates } from '../notifications/templates/order-return.templates';
import { canTransition } from '../orders/order-status';
import {
  ConfirmFailedDeliveryDto,
  CreateOrderReturnDto,
  InspectOrderReturnDto,
  QueryOrderReturnDto,
} from './dto/order-return.dto';
import {
  OrderItemStatus,
  OrderStatus,
  STOCKED_LINE_TYPES,
} from '../../common/constants/order-status';
import { ShipmentStatus } from '../../common/constants/shipment-status';
import { LocationStatus } from '../../common/constants/location-status';
import {
  OrderReturnStatus,
  ReturnCondition,
} from '../../common/constants/return-status';
import {
  InventoryRefType,
  InventoryTxType,
  LotSourceType,
} from '../../common/constants/inventory-ledger';
import { ErrorCode } from '../../common/errors/error-codes';
import { paginate, skipFor } from '../../common/utils/pagination';
import { can } from '../../common/utils/permission';
import { narrowToScope } from '../../common/utils/scope-filter';
import {
  REFERENCE_PREFIX,
  generateReference,
} from '../../common/utils/reference-generator';
import type { Prisma } from '../../../generated/prisma/client';
import type { AuthUser } from '../../common/types/auth-user.type';
import {
  OrderEventRefType,
  OrderEventType,
} from '../../common/constants/order-event-type';
import {
  recordOrderEvent,
  recordOrderEvents,
  returnRef,
  userActor,
} from '../orders/order-events';

/** Đơn đã trừ kho (`ship`): chỉ các đơn này mới hoàn về được. */
export const RETURNABLE_ORDER_STATUSES: readonly string[] = [
  OrderStatus.SHIPPING,
  OrderStatus.RECEIVED,
  OrderStatus.COMPLETED,
];

/** Đơn hoàn đã mở nhưng chưa chốt: số lượng của nó đã bị giữ. */
const OPEN_RETURN_STATUSES: readonly string[] = [
  OrderReturnStatus.REQUESTED,
  OrderReturnStatus.INSPECTING,
];

const USER_SELECT = {
  id: true,
  phoneNumber: true,
  profileFirstName: true,
  profileLastName: true,
} as const;

const RETURN_INCLUDE = {
  order: {
    select: {
      id: true,
      code: true,
      branchId: true,
      assigneeId: true,
      customer: { select: { name: true } },
    },
  },
  replacementOrder: { select: { id: true, code: true } },
  createdBy: { select: USER_SELECT },
  inspectedBy: { select: USER_SELECT },
  receivedBy: { select: USER_SELECT },
  items: {
    include: {
      orderItem: { select: { sku: true, productName: true } },
      location: { select: { id: true, name: true } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.OrderReturnInclude;

type ReturnRow = Prisma.OrderReturnGetPayload<{
  include: typeof RETURN_INCLUDE;
}>;

interface UserRow {
  id: string;
  phoneNumber: string;
  profileFirstName: string | null;
  profileLastName: string | null;
}

/** Tên Việt đọc họ trước (`lastName firstName`); tài khoản chưa có tên thì hiện SĐT. */
function toUserRef(user: UserRow | null) {
  if (!user) return null;
  const name = [user.profileLastName, user.profileFirstName]
    .filter(Boolean)
    .join(' ')
    .trim();
  return { id: user.id, name: name || user.phoneNumber };
}

export function toOrderReturn(row: ReturnRow) {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    reason: row.reason,
    order: {
      id: row.order.id,
      code: row.order.code,
      customerName: row.order.customer.name,
      assigneeId: row.order.assigneeId,
    },
    shipmentId: row.shipmentId,
    note: row.note,
    replacementOrder: row.replacementOrder,
    createdBy: toUserRef(row.createdBy),
    receivedBy: toUserRef(row.receivedBy),
    receivedAt: row.receivedAt,
    inspectedBy: toUserRef(row.inspectedBy),
    inspectedAt: row.inspectedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    items: row.items.map((item) => ({
      id: item.id,
      orderItemId: item.orderItemId,
      productName: item.orderItem.productName,
      sku: item.orderItem.sku,
      quantity: item.quantity,
      condition: item.condition,
      location: item.location,
      note: item.note,
    })),
  };
}

/** Service đơn hoàn hàng; kiểm hàng đưa từng dòng về kho. */
@Injectable()
export class OrderReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly orders: OrderService,
    private readonly invoices: InvoiceService,
    private readonly units: StockUnitLedger,
    private readonly customerDebt: CustomerDebtService,
    private readonly notifications: NotificationService,
  ) {}

  async findAll(user: AuthUser, tenantId: string, query: QueryOrderReturnDto) {
    const scope = this.orders.branchScope(user);
    const branchId = narrowToScope(
      scope.branchId,
      query.branchId,
      'You can only view returns for your own branch',
    );
    const where: Prisma.OrderReturnWhereInput = {
      tenantId,
      order: branchId ? { branchId } : {},
    };
    if (query.status) where.status = query.status;
    if (query.orderId) where.orderId = query.orderId;
    if (query.search) {
      const contains = { contains: query.search, mode: 'insensitive' as const };
      where.OR = [
        { code: contains },
        { order: { code: contains } },
        { order: { customer: { name: contains } } },
        { order: { customer: { phone: contains } } },
      ];
    }
    const [rows, total] = await Promise.all([
      this.prisma.orderReturn.findMany({
        where,
        include: RETURN_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: skipFor(query.page, query.limit),
        take: query.limit,
      }),
      this.prisma.orderReturn.count({ where }),
    ]);
    return paginate(rows.map(toOrderReturn), total, query.page, query.limit);
  }

  async findOne(user: AuthUser, tenantId: string, id: string) {
    const row = await this.load(user, tenantId, id);
    const base = toOrderReturn(row);
    const lineIds = row.items.map((item) => item.orderItemId);
    // Chờ nhận / đang kiểm: các chiếc đã bán của dòng (người kiểm chọn trong đó). Đã xong: đúng các chiếc đã nhận lại.
    const open =
      row.status === OrderReturnStatus.REQUESTED ||
      row.status === OrderReturnStatus.INSPECTING;
    const empty = new Map<
      string,
      { serialCode: string; serialSource: string }[]
    >();
    const sold = open ? await this.soldSerials(tenantId, lineIds) : empty;
    const returned =
      row.status === OrderReturnStatus.COMPLETED
        ? await this.returnedSerials(tenantId, id, lineIds)
        : empty;
    // Đang kiểm hàng: kèm gợi ý số hoàn để màn hình điền sẵn (người kiểm quyết số cuối).
    return {
      ...base,
      items: base.items.map((item) => ({
        ...item,
        soldSerials: sold.get(item.orderItemId) ?? [],
        returnedSerials: returned.get(item.orderItemId) ?? [],
      })),
      refundSuggestion:
        row.status === OrderReturnStatus.INSPECTING
          ? await this.refundSuggestion(row)
          : null,
    };
  }

  /**
   * Các chiếc đang ở trạng thái đã bán của từng dòng đơn, cùng tập mà `returnLineStock` chọn khi nhận lại:
   * serial người kiểm gửi lên phải nằm trong đây, nên màn hình chỉ cho chọn từ danh sách này.
   */
  private async soldSerials(tenantId: string, orderItemIds: string[]) {
    const units = await this.prisma.stockUnit.findMany({
      where: {
        tenantId,
        orderItemId: { in: orderItemIds },
        status: UnitStatus.SOLD,
      },
      orderBy: { unitNo: 'asc' },
      select: { orderItemId: true, serialCode: true, serialSource: true },
    });
    const byLine = new Map<
      string,
      { serialCode: string; serialSource: string }[]
    >();
    for (const unit of units) {
      if (!unit.orderItemId) continue;
      const list = byLine.get(unit.orderItemId) ?? [];
      list.push({
        serialCode: unit.serialCode,
        serialSource: unit.serialSource,
      });
      byLine.set(unit.orderItemId, list);
    }
    return byLine;
  }

  /**
   * Các chiếc đã nhận lại của đơn hoàn này, đọc từ sự kiện RETURN mang đúng chứng từ. Chiếc sinh thêm khi trả
   * nhiều hơn số đã bán không gắn dòng đơn nên không hiện ở đây.
   */
  private async returnedSerials(
    tenantId: string,
    returnId: string,
    orderItemIds: string[],
  ) {
    const events = await this.prisma.stockUnitEvent.findMany({
      where: {
        tenantId,
        type: UnitEventType.RETURN,
        referenceType: InventoryRefType.ORDER_RETURN,
        referenceId: returnId,
        orderItemId: { in: orderItemIds },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        orderItemId: true,
        unit: { select: { serialCode: true, serialSource: true } },
      },
    });
    const byLine = new Map<
      string,
      { serialCode: string; serialSource: string }[]
    >();
    for (const event of events) {
      if (!event.orderItemId) continue;
      const list = byLine.get(event.orderItemId) ?? [];
      list.push(event.unit);
      byLine.set(event.orderItemId, list);
    }
    return byLine;
  }

  /** Gợi ý số hoàn khi kiểm hàng trả. */
  private async refundSuggestion(row: ReturnRow) {
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: row.order.id },
      select: {
        grandTotal: true,
        depositAmount: true,
        shippingFee: true,
        discountType: true,
        discountValue: true,
        paymentTerms: true,
        debtOutstanding: true,
        payments: { select: { kind: true, status: true, amount: true } },
        items: {
          select: {
            id: true,
            lineType: true,
            lineTotal: true,
            quantity: true,
            returnedQuantity: true,
          },
        },
      },
    });
    const derived = derivePaymentStatus(order.grandTotal, paymentRowsOf(order));
    const net = netLineValues(order, order.items);
    const lines = new Map(order.items.map((item) => [item.id, item]));
    let goodsValue = 0;
    for (const line of row.items) {
      const item = lines.get(line.orderItemId);
      if (!item) continue;
      goodsValue += sliceValue(
        net.get(item.id) ?? 0,
        item.quantity,
        item.returnedQuantity,
        line.quantity,
      );
    }
    // Đơn công nợ: trả hàng giảm nợ trước, chỉ phần khách trả dư mới hoàn.
    let debtOffset = 0;
    let refundable: number | null = null;
    if (order.paymentTerms === PaymentTerms.CREDIT) {
      const netRevenue = await this.customerDebt.netRevenueOf(
        this.prisma,
        row.order.id,
      );
      debtOffset = Math.min(goodsValue, toDong(order.debtOutstanding));
      refundable = refundableFor({
        paymentTerms: order.paymentTerms,
        net: derived.net,
        netRevenue: netRevenue - goodsValue,
      });
    }
    return refundSuggestionOf({
      held: derived.net,
      goodsValue,
      shippingFee: toDong(order.shippingFee),
      received: derived.received,
      refunded: derived.refunded,
      debtOffset,
      refundable,
    });
  }

  /** `POST /order-returns`: tạo ở `REQUESTED`, chưa đụng tồn. */
  async create(
    user: AuthUser,
    tenantId: string,
    dto: CreateOrderReturnDto,
    /** Người gọi đã quyết ai được mở đơn hoàn (`confirmFailedDelivery`) thì truyền cờ này. */
    options: { skipPermission?: boolean } = {},
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, tenantId },
    });
    if (!order)
      throw new NotFoundException({
        code: ErrorCode.ORDER_NOT_FOUND,
        message: 'Order not found',
      });
    const scope = this.orders.branchScope(user);
    if (scope.branchId !== undefined && order.branchId !== scope.branchId) {
      throw new ForbiddenException({
        code: ErrorCode.ORDER_BRANCH_DENIED,
        message: 'This order does not belong to your branch',
      });
    }
    if (
      !options.skipPermission &&
      !can(user, 'returns', 'create') &&
      order.assigneeId !== user.userId
    ) {
      throw new ForbiddenException({
        code: ErrorCode.ORDER_RETURN_DENIED,
        message:
          'Only the order’s person in charge or someone allowed to create returns can open one',
      });
    }
    if (!RETURNABLE_ORDER_STATUSES.includes(order.status)) {
      throw new ConflictException({
        code: ErrorCode.ORDER_RETURN_ORDER_NOT_RETURNABLE,
        message: `An order in ${order.status} has not left stock - cancel it instead of returning it`,
      });
    }

    const ids = dto.items.map((item) => item.orderItemId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({
        code: ErrorCode.ORDER_RETURN_EMPTY,
        message: 'A line may appear only once in a return',
      });
    }
    if (dto.shipmentId) {
      const shipment = await this.prisma.shipment.findFirst({
        where: { id: dto.shipmentId, tenantId, orderId: order.id },
        select: { id: true },
      });
      if (!shipment)
        throw new NotFoundException({
          code: ErrorCode.SHIPMENT_NOT_FOUND,
          message: 'Shipment not found on this order',
        });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      // Khoá đơn trước khi đếm: hai người tạo cùng lúc phải chờ nhau, người sau thấy số đã bị giữ.
      await lockOrder(tx, tenantId, order.id);
      await this.assertReturnable(tx, order.id, dto.items);

      const row = await tx.orderReturn.create({
        data: {
          tenantId,
          code: generateReference(REFERENCE_PREFIX.ORDER_RETURN),
          orderId: order.id,
          shipmentId: dto.shipmentId ?? null,
          reason: dto.reason,
          status: OrderReturnStatus.REQUESTED,
          note: dto.note ?? null,
          createdById: user.userId,
          items: {
            create: dto.items.map((item) => ({
              orderItemId: item.orderItemId,
              quantity: item.quantity,
              note: item.note ?? null,
            })),
          },
        },
        select: { id: true, code: true },
      });
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: order.id,
        type: OrderEventType.RETURN_CREATED,
        metadata: {
          ...returnRef(row),
          reason: dto.reason,
          shipmentId: dto.shipmentId ?? null,
        },
      });
      return row;
    });

    await this.notifyCreated(user, tenantId, {
      id: created.id,
      returnCode: created.code,
      orderCode: order.code,
      branchId: order.branchId,
      reason: dto.reason,
    });
    return this.findOne(user, tenantId, created.id);
  }

  /** Từ chối dòng chưa giao hoặc số lượng vượt phần còn được hoàn; gọi sau khi đã khoá đơn. */
  private async assertReturnable(
    tx: Prisma.TransactionClient,
    orderId: string,
    items: CreateOrderReturnDto['items'],
  ) {
    // Số lượng mà các đơn hoàn đang mở của đơn này đã giữ: hai nhân viên không được cùng hoàn một đơn vị.
    const reserved = await tx.orderReturnItem.groupBy({
      by: ['orderItemId'],
      where: {
        orderItemId: { in: items.map((item) => item.orderItemId) },
        orderReturn: { status: { in: [...OPEN_RETURN_STATUSES] } },
      },
      _sum: { quantity: true },
    });
    const reservedBy = new Map(
      reserved.map((row) => [row.orderItemId, row._sum.quantity ?? 0]),
    );
    const rows = await tx.orderItem.findMany({
      where: { orderId },
      select: {
        id: true,
        status: true,
        lineType: true,
        quantity: true,
        returnedQuantity: true,
        sku: true,
        productName: true,
      },
    });
    const lines = new Map(rows.map((row) => [row.id, row]));

    for (const item of items) {
      const line = lines.get(item.orderItemId);
      if (
        !line ||
        line.status !== OrderItemStatus.SHIPPED ||
        !STOCKED_LINE_TYPES.includes(line.lineType)
      ) {
        throw new ConflictException({
          code: ErrorCode.ORDER_RETURN_ORDER_NOT_RETURNABLE,
          message: `Line ${item.orderItemId} is not a shipped line of this order`,
        });
      }
      const left =
        line.quantity - line.returnedQuantity - (reservedBy.get(line.id) ?? 0);
      if (item.quantity > left) {
        throw new ConflictException({
          code: ErrorCode.ORDER_RETURN_QTY_EXCEEDS,
          message: `Cannot return ${item.quantity} of ${line.sku ?? line.productName ?? line.id}: only ${Math.max(left, 0)} left to return`,
        });
      }
    }
  }

  /** Báo chủ shop, quản lý chi nhánh bán và nhân viên có quyền hoàn hàng tại đó, trừ người tạo. */
  private async notifyCreated(
    user: AuthUser,
    tenantId: string,
    args: {
      id: string;
      returnCode: string;
      orderCode: string;
      branchId: string;
      reason: string;
    },
  ) {
    const recipients = await this.notifications.transactionRecipients({
      tenantId,
      resource: 'returns',
      actions: ['create', 'read', 'inspect', 'cancel'],
      locationIds: [args.branchId],
    });
    await this.notifications.notify({
      ...OrderReturnNotificationTemplates.created(args),
      tenantId,
      recipientIds: recipients.filter((id) => id !== user.userId),
      referenceId: args.id,
    });
  }

  /** `POST /order-returns/:id/receive`: hàng đã về shop. `REQUESTED` → `INSPECTING`. */
  async receive(user: AuthUser, tenantId: string, id: string) {
    const orderReturn = await this.load(user, tenantId, id);
    await this.prisma.$transaction((tx) =>
      this.claimReceived(tx, user, tenantId, {
        id,
        code: orderReturn.code,
        orderId: orderReturn.order.id,
      }),
    );
    return this.findOne(user, tenantId, id);
  }

  /** Bước "hàng đã về": REQUESTED → INSPECTING. */
  private async claimReceived(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    tenantId: string,
    orderReturn: { id: string; code: string; orderId: string },
  ) {
    const claimed = await tx.orderReturn.updateMany({
      where: {
        id: orderReturn.id,
        tenantId,
        status: OrderReturnStatus.REQUESTED,
      },
      data: {
        status: OrderReturnStatus.INSPECTING,
        receivedById: user.userId,
        receivedAt: new Date(),
      },
    });
    if (claimed.count !== 1) this.statusInvalid('received', 'REQUESTED');
    await recordOrderEvent(tx, userActor(user), {
      tenantId,
      orderId: orderReturn.orderId,
      type: OrderEventType.RETURN_RECEIVED,
      metadata: returnRef(orderReturn),
    });
  }

  /** Xác nhận hàng giao thất bại đã về shop: mở, nhận và kiểm đơn hoàn trong một lần. */
  async confirmFailedDelivery(
    user: AuthUser,
    tenantId: string,
    dto: ConfirmFailedDeliveryDto,
  ) {
    const shipment = await this.prisma.shipment.findFirst({
      where: { id: dto.shipmentId, tenantId },
      select: {
        id: true,
        status: true,
        order: {
          select: {
            id: true,
            branchId: true,
            assigneeId: true,
            status: true,
            items: {
              select: {
                id: true,
                status: true,
                lineType: true,
                quantity: true,
                returnedQuantity: true,
              },
            },
          },
        },
      },
    });
    if (!shipment)
      throw new NotFoundException({
        code: ErrorCode.SHIPMENT_NOT_FOUND,
        message: 'Shipment not found',
      });
    const { order } = shipment;
    const scope = this.orders.branchScope(user);
    if (scope.branchId !== undefined && order.branchId !== scope.branchId) {
      throw new ForbiddenException({
        code: ErrorCode.ORDER_BRANCH_DENIED,
        message: 'This order does not belong to your branch',
      });
    }
    if (!can(user, 'orders', 'read') && order.assigneeId !== user.userId) {
      throw new ForbiddenException({
        code: ErrorCode.ORDER_RETURN_DENIED,
        message:
          'Only the order’s person in charge or someone who can view the order can confirm the goods are back',
      });
    }
    if (
      shipment.status !== ShipmentStatus.FAILED ||
      order.status !== OrderStatus.SHIPPING
    ) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_STATUS_INVALID,
        message: `Only a failed delivery of a SHIPPING order can be confirmed returned (shipment ${shipment.status}, order ${order.status})`,
      });
    }

    const lines = order.items
      .filter(
        (item) =>
          item.status === OrderItemStatus.SHIPPED &&
          STOCKED_LINE_TYPES.includes(item.lineType) &&
          item.quantity - item.returnedQuantity > 0,
      )
      .map((item) => ({
        orderItemId: item.id,
        quantity: item.quantity - item.returnedQuantity,
      }));
    if (lines.length === 0) {
      throw new ConflictException({
        code: ErrorCode.ORDER_RETURN_ORDER_NOT_RETURNABLE,
        message: 'There is nothing left on this order to bring back',
      });
    }

    const created = await this.create(
      user,
      tenantId,
      {
        orderId: order.id,
        reason: 'DELIVERY_FAILED',
        shipmentId: shipment.id,
        note: dto.note,
        items: lines,
      },
      { skipPermission: true },
    );
    await this.prisma.$transaction((tx) =>
      this.claimReceived(tx, user, tenantId, {
        id: created.id,
        code: created.code,
        orderId: order.id,
      }),
    );

    const verdicts = new Map(
      (dto.items ?? []).map((item) => [item.orderItemId, item]),
    );
    return this.inspect(
      user,
      tenantId,
      created.id,
      {
        items: lines.map((line) => ({
          ...verdicts.get(line.orderItemId),
          orderItemId: line.orderItemId,
          condition:
            verdicts.get(line.orderItemId)?.condition ?? ReturnCondition.GOOD,
        })),
        refund: dto.refund,
      },
      async (tx) => {
        const closed = await tx.shipment.updateMany({
          where: { id: shipment.id, status: ShipmentStatus.FAILED },
          data: { status: ShipmentStatus.RETURNED },
        });
        if (closed.count !== 1) {
          throw new ConflictException({
            code: ErrorCode.SHIPMENT_STATUS_INVALID,
            message: 'The shipment has just changed, please reload',
          });
        }
        await tx.shipmentEvent.create({
          data: {
            shipmentId: shipment.id,
            status: ShipmentStatus.RETURNED,
            source: 'MANUAL',
            note: dto.note ?? null,
            createdById: user.userId,
          },
        });
      },
      { refundOptional: true },
    );
  }

  /** `POST /order-returns/:id/cancel`: chỉ trước khi hàng được đưa về, nên tồn chưa bị đụng tới. */
  async cancel(user: AuthUser, tenantId: string, id: string) {
    const orderReturn = await this.load(user, tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.orderReturn.updateMany({
        where: { id, tenantId, status: { in: [...OPEN_RETURN_STATUSES] } },
        data: { status: OrderReturnStatus.CANCELLED },
      });
      if (claimed.count !== 1)
        this.statusInvalid('cancelled', 'REQUESTED or INSPECTING');
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: orderReturn.order.id,
        type: OrderEventType.RETURN_CANCELLED,
        metadata: returnRef(orderReturn),
      });
    });
    return this.findOne(user, tenantId, id);
  }

  /** Kiểm hàng trả: mỗi dòng có kết luận và về kho. */
  async inspect(
    user: AuthUser,
    tenantId: string,
    id: string,
    dto: InspectOrderReturnDto,
    /** Chạy trong transaction chốt, nên ghi của người gọi lên cùng hoặc không lên gì. */
    within?: (tx: Prisma.TransactionClient) => Promise<void>,
    /** `refundOptional`: bỏ qua việc bắt buộc nêu số hoàn (hàng giao thất bại chưa tới tay khách). */
    options: { refundOptional?: boolean } = {},
  ) {
    const orderReturn = await this.load(user, tenantId, id);
    if (orderReturn.status !== OrderReturnStatus.INSPECTING) {
      this.statusInvalid('inspected', 'INSPECTING - receive the goods first');
    }

    const verdicts = new Map(dto.items.map((item) => [item.orderItemId, item]));
    const missing = orderReturn.items.filter(
      (item) => !verdicts.get(item.orderItemId)?.condition,
    );
    if (missing.length > 0) {
      throw new BadRequestException({
        code: ErrorCode.ORDER_RETURN_CONDITION_REQUIRED,
        message: `Every line needs a condition (GOOD or DAMAGED); missing for ${missing
          .map(
            (item) =>
              item.orderItem.sku ??
              item.orderItem.productName ??
              item.orderItemId,
          )
          .join(', ')}`,
      });
    }
    const known = new Set(orderReturn.items.map((item) => item.orderItemId));
    const stray = dto.items.filter((item) => !known.has(item.orderItemId));
    if (stray.length > 0) {
      throw new BadRequestException({
        code: ErrorCode.ORDER_RETURN_CONDITION_REQUIRED,
        message: `Lines not part of this return: ${stray.map((item) => item.orderItemId).join(', ')}`,
      });
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Khoá đơn trước khi kiểm hàng.
      await lockOrder(tx, tenantId, orderReturn.order.id);
      // Khoá két trước khi đụng tồn kho (xem `assertDrawerCovers`). Chỉ khoá: hoàn vượt mức phải báo trước thiếu két,
      // nên số dư do `recordRefund` kiểm sau khi biết trần hoàn; thiếu thì cả giao dịch được huỷ.
      if (dto.refund?.method === 'CASH' && dto.refund.amount > 0) {
        await lockOpenDrawer(tx, tenantId, orderReturn.order.branchId);
      }
      const held = await this.heldMoney(tx, orderReturn.order.id);
      const credit = await tx.order.findUniqueOrThrow({
        where: { id: orderReturn.order.id },
        select: { paymentTerms: true },
      });
      const onCredit = credit.paymentTerms === PaymentTerms.CREDIT;
      // Đơn công nợ: bắt nêu số hoàn sau khi trả hàng đã trừ nợ (phần trả dư), không theo tiền đang giữ.
      if (held > 0 && !dto.refund && !options.refundOptional && !onCredit) {
        throw new BadRequestException({
          code: ErrorCode.ORDER_RETURN_REFUND_REQUIRED,
          message: `The order holds ${held}; say how much is refunded (refund.amount, 0 keeps it)`,
          held,
        });
      }
      const claimed = await tx.orderReturn.updateMany({
        where: { id, tenantId, status: OrderReturnStatus.INSPECTING },
        data: {
          status: OrderReturnStatus.COMPLETED,
          inspectedById: user.userId,
          inspectedAt: now,
          completedAt: now,
        },
      });
      if (claimed.count !== 1) this.statusInvalid('inspected', 'INSPECTING');

      for (const line of orderReturn.items) {
        const verdict = verdicts.get(line.orderItemId)!;
        const item = await tx.orderItem.findUniqueOrThrow({
          where: { id: line.orderItemId },
          select: { productItemId: true, quantity: true },
        });
        const label =
          line.orderItem.sku ?? line.orderItem.productName ?? line.orderItemId;
        const origin = await this.shippedFrom(tx, tenantId, line.orderItemId);
        const condition = verdict.condition as ReturnCondition;
        const toLocationId = await this.destination(
          tx,
          tenantId,
          verdict.locationId,
          origin,
          label,
        );

        const serialIds = await this.units.serialItemIds(tx, tenantId, [
          item.productItemId,
        ]);
        await returnLineStock(tx, this.inventory, this.units, {
          tenantId,
          productItemId: item.productItemId,
          toLocationId,
          quantity: line.quantity,
          orderItemId: line.orderItemId,
          serial: serialIds.has(item.productItemId),
          serials: verdict.serials,
          eventType: UnitEventType.RETURN,
          ref: { type: InventoryRefType.ORDER_RETURN, id },
          actorId: user.userId,
          ledger: {
            type:
              condition === ReturnCondition.GOOD
                ? InventoryTxType.RETURN_GOOD
                : InventoryTxType.RETURN_DAMAGED,
            referenceType: InventoryRefType.ORDER_RETURN,
            referenceId: id,
            createdById: user.userId,
            note: verdict.note ?? line.note ?? null,
          },
          // Bán trước khi hàng có lot: không có gì để lần ngược, nên hoàn thành một lot mới.
          ifNeverDrawn: { sourceType: LotSourceType.OPENING },
          // Hỏng: lô con hỏng tại nơi nhận, không cộng `stock`, không gộp vào lô cha bán được.
          isSellable: condition === ReturnCondition.GOOD,
        });

        // Có điều kiện theo số lượng: hai đơn hoàn chốt cùng dòng không thể đẩy số hoàn vượt số đã bán.
        const bumped = await tx.orderItem.updateMany({
          where: {
            id: line.orderItemId,
            returnedQuantity: { lte: item.quantity - line.quantity },
          },
          data: { returnedQuantity: { increment: line.quantity } },
        });
        if (bumped.count !== 1) {
          throw new ConflictException({
            code: ErrorCode.ORDER_RETURN_QTY_EXCEEDS,
            message: `Returning ${line.quantity} of ${label} would exceed what was sold`,
          });
        }
        await tx.orderItem.updateMany({
          where: {
            id: line.orderItemId,
            returnedQuantity: item.quantity,
            status: OrderItemStatus.SHIPPED,
          },
          data: { status: OrderItemStatus.RETURNED },
        });
        await tx.orderReturnItem.update({
          where: { id: line.id },
          data: {
            condition,
            locationId: toLocationId,
            note: verdict.note ?? line.note ?? null,
          },
        });
      }

      const settled = await this.settleOrder(
        tx,
        tenantId,
        orderReturn.order.id,
      );
      // Chuyển trạng thái chỉ có khi lần kiểm này hoàn nốt các dòng cuối và đơn thật sự sang RETURNED.
      const quantityOf = (wanted: ReturnCondition) =>
        orderReturn.items
          .filter(
            (line) => verdicts.get(line.orderItemId)?.condition === wanted,
          )
          .reduce((sum, line) => sum + line.quantity, 0);
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: orderReturn.order.id,
        type: OrderEventType.RETURN_INSPECTED,
        fromStatus: settled?.from ?? null,
        toStatus: settled?.to ?? null,
        metadata: {
          ...returnRef(orderReturn),
          good: quantityOf(ReturnCondition.GOOD),
          damaged: quantityOf(ReturnCondition.DAMAGED),
        },
      });
      await within?.(tx);
      // Hoá đơn đã xuất thì hàng hoàn là điều chỉnh theo giá trị (hoá đơn PENDING sẽ tự trừ khi xuất).
      await this.invoices.adjustForReturn(
        tx,
        orderReturn.order.id,
        `Hoàn hàng ${orderReturn.code}`,
        user.userId,
        orderReturn.items.map((line) => ({
          orderItemId: line.orderItemId,
          quantity: line.quantity,
        })),
      );

      // Ghi sổ doanh thu cho hàng trả (trước khi hoàn tiền: đơn công nợ tính phần trả dư theo doanh thu ròng mới).
      const hasSale = await tx.salesJournalEntry.findFirst({
        where: {
          orderId: orderReturn.order.id,
          entryType: SalesJournalEntryType.SALE,
        },
        select: { id: true },
      });
      if (hasSale) {
        const returned = await postReturn(tx, {
          orderId: orderReturn.order.id,
          orderReturnId: id,
          returning: orderReturn.items.map((line) => ({
            orderItemId: line.orderItemId,
            quantity: line.quantity,
          })),
          ledgerRef: {
            referenceType: InventoryRefType.ORDER_RETURN,
            referenceId: id,
          },
          actor: { id: user.userId },
          now,
          source: SalesJournalSource.RETURN_INSPECTION,
        });
        // Đơn công nợ: trả hàng giảm nợ trước (no-op với đơn thường).
        if (returned) {
          await this.customerDebt.recordReturn(tx, {
            orderId: orderReturn.order.id,
            orderReturnId: id,
            returnTotal: returned.total,
            actor: userActor(user),
          });
        }
        if (onCredit && !dto.refund && !options.refundOptional) {
          const refundable = await this.customerDebt.refundableOf(
            tx,
            orderReturn.order.id,
          );
          if ((refundable ?? 0) > 0) {
            throw new BadRequestException({
              code: ErrorCode.ORDER_RETURN_REFUND_REQUIRED,
              message: `The customer overpaid ${refundable}; say how much is refunded (refund.amount, 0 keeps it)`,
              held: refundable,
            });
          }
        }
      }
      if (dto.refund && dto.refund.amount > 0) {
        await recordRefund(tx, {
          order: {
            id: orderReturn.order.id,
            tenantId,
            code: orderReturn.order.code,
            branchId: orderReturn.order.branchId,
          },
          amount: dto.refund.amount,
          method: dto.refund.method!,
          cap: 'HELD',
          actor: user,
          reason: 'RETURN_INSPECTION',
          note: dto.refund.note ?? null,
          description: `Hoàn tiền trả hàng ${orderReturn.code} (đơn ${orderReturn.order.code})`,
          now,
          metadata: returnRef(orderReturn),
        });
      }
      if (!hasSale && settled?.to === OrderStatus.RETURNED && dto.refund) {
        // Chỉ ghi khi người kiểm đã nêu số hoàn.
        await postOtherIncome(tx, {
          orderId: orderReturn.order.id,
          kept: await this.heldMoney(tx, orderReturn.order.id),
          actor: { id: user.userId },
          now,
          source: SalesJournalSource.RETURN_KEPT,
        });
      }
    });

    return this.findOne(user, tenantId, id);
  }

  /** Tiền shop đang giữ của đơn (thu trừ hoàn trừ thối), đọc trong transaction đã khoá đơn. */
  private async heldMoney(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<number> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        grandTotal: true,
        depositAmount: true,
        payments: { select: { kind: true, status: true, amount: true } },
      },
    });
    return derivePaymentStatus(order.grandTotal, paymentRowsOf(order)).net;
  }

  /** `PATCH /order-returns/:id/replacement-order`: gắn đơn khách đặt để mua lại hàng. */
  async setReplacementOrder(
    user: AuthUser,
    tenantId: string,
    id: string,
    replacementOrderId: string,
  ) {
    const orderReturn = await this.load(user, tenantId, id);
    if (replacementOrderId === orderReturn.order.id) {
      throw new BadRequestException({
        code: ErrorCode.ORDER_RETURN_STATUS_INVALID,
        message: 'A replacement order cannot be the returned order itself',
      });
    }
    const replacement = await this.prisma.order.findFirst({
      where: { id: replacementOrderId, tenantId },
      select: { id: true, code: true },
    });
    if (!replacement)
      throw new NotFoundException({
        code: ErrorCode.ORDER_NOT_FOUND,
        message: 'Replacement order not found',
      });
    await this.prisma.$transaction(async (tx) => {
      await tx.orderReturn.update({
        where: { id },
        data: { replacementOrderId },
      });
      // Gắn lại đúng đơn đã gắn thì không có gì mới để ghi.
      if (orderReturn.replacementOrderId === replacementOrderId) return;
      // Hai đơn cùng thấy liên kết: đơn bị hoàn dẫn tới đơn mua lại, đơn mua lại dẫn ngược về phiếu hoàn.
      await recordOrderEvents(tx, userActor(user), [
        {
          tenantId,
          orderId: orderReturn.order.id,
          type: OrderEventType.REPLACEMENT_LINKED,
          metadata: {
            refType: OrderEventRefType.ORDER,
            refId: replacement.id,
            refCode: replacement.code,
            returnId: orderReturn.id,
            returnCode: orderReturn.code,
          },
        },
        {
          tenantId,
          orderId: replacement.id,
          type: OrderEventType.REPLACEMENT_LINKED,
          metadata: returnRef(orderReturn),
        },
      ]);
    });
    return this.findOne(user, tenantId, id);
  }

  /** Đơn hoàn khác tenant hoặc khác chi nhánh đều 404 (contract §0). */
  private async load(user: AuthUser, tenantId: string, id: string) {
    const scope = this.orders.branchScope(user);
    const row = await this.prisma.orderReturn.findFirst({
      where: { id, tenantId, order: { ...scope } },
      include: RETURN_INCLUDE,
    });
    if (!row)
      throw new NotFoundException({
        code: ErrorCode.ORDER_RETURN_NOT_FOUND,
        message: 'Order return not found',
      });
    return row;
  }

  private statusInvalid(action: string, needs: string): never {
    throw new ConflictException({
      code: ErrorCode.ORDER_RETURN_STATUS_INVALID,
      message: `This return cannot be ${action} in its current status (needs ${needs})`,
    });
  }

  /** Nơi hàng của dòng đã xuất. */
  private async shippedFrom(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderItemId: string,
  ): Promise<string | null> {
    const out = await tx.inventoryTransaction.findFirst({
      where: {
        tenantId,
        orderItemId,
        type: InventoryTxType.SALE,
        quantity: { lt: 0 },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { locationId: true },
    });
    if (out) return out.locationId;
    const item = await tx.orderItem.findUnique({
      where: { id: orderItemId },
      select: { sourceLocationId: true },
    });
    return item?.sourceLocationId ?? null;
  }

  /** Nơi hàng trả về, mặc định nơi đã xuất. */
  private async destination(
    tx: Prisma.TransactionClient,
    tenantId: string,
    requested: string | undefined,
    origin: string | null,
    label: string,
  ): Promise<string> {
    const locationId = requested ?? origin;
    if (!locationId) {
      throw new BadRequestException({
        code: ErrorCode.LOCATION_REQUIRED,
        message: `Say which location ${label} goes back to - it has no recorded shipping location`,
      });
    }
    const target = await tx.location.findFirst({
      where: {
        id: locationId,
        tenantId,
        status: { not: LocationStatus.DELETED },
      },
      select: { id: true },
    });
    if (!target)
      throw new NotFoundException({
        code: ErrorCode.LOCATION_NOT_FOUND,
        message: 'Location not found',
      });
    return locationId;
  }

  /** Đơn → RETURNED khi mọi dòng đã hoàn đủ. */
  private async settleOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ): Promise<{ from: string; to: string } | null> {
    const order = await tx.order.findFirst({
      where: { id: orderId, tenantId },
      select: {
        status: true,
        items: { select: { status: true, lineType: true } },
      },
    });
    if (!order) return null;
    const stocked = order.items.filter(
      (item) =>
        STOCKED_LINE_TYPES.includes(item.lineType) &&
        (item.status === OrderItemStatus.SHIPPED ||
          item.status === OrderItemStatus.RETURNED),
    );
    const allBack =
      stocked.length > 0 &&
      stocked.every((item) => item.status === OrderItemStatus.RETURNED);
    if (allBack && canTransition(order.status, OrderStatus.RETURNED)) {
      const moved = await tx.order.updateMany({
        where: { id: orderId, tenantId, status: order.status },
        data: { status: OrderStatus.RETURNED },
      });
      // Hoàn đủ trước khi đơn kịp hoàn thành: chưa xuất hoá đơn nên rút hoá đơn PENDING.
      await this.invoices.voidPending(tx, orderId);
      if (moved.count === 1) {
        return { from: order.status, to: OrderStatus.RETURNED };
      }
    }
    return null;
  }
}
