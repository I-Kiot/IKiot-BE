import { postingOf } from '../../common/utils/tenant-scope';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryService } from '../inventories/inventories.service';
import { NotificationService } from '../notifications/notifications.service';
import { ShipmentNotificationTemplates } from '../notifications/templates/shipment.templates';
import { assertTransition } from '../orders/order-status';
import { assertNotStorePickup } from '../orders/order-pickup.rules';
import {
  assertOrderStepAccess,
  assigneeClaim,
  orderStepAccess,
  OrderStepPermission,
} from '../orders/order-handler';
import {
  loadShipmentDetail,
  localDayWindow,
  PERSON_SELECT,
  shipmentSearchWhere,
  SHIPMENT_SUMMARY_INCLUDE,
  toSummary,
} from './shipment-view';
import {
  deliveryActorAccess,
  ON_THE_ROAD_STATUSES,
  onTheRoadWhere,
  trackingActorAccess,
  type ShipmentActorAccess,
} from './shipment-actor';
import { CreateShipmentDto } from './dto/create-shipment.dto';
import { PickUpShipmentDto } from './dto/pick-up-shipment.dto';
import { ChangeDriverDto } from './dto/change-driver.dto';
import { ShipOrderDto } from './dto/ship-order.dto';
import { QueryShipmentDto } from './dto/query-shipment.dto';
import { AddShipmentEventDto } from './dto/add-shipment-event.dto';
import { FailShipmentDto } from './dto/fail-shipment.dto';
import {
  OrderItemStatus,
  OrderStatus,
} from '../../common/constants/order-status';
import { FulfillmentStatus } from '../../common/constants/fulfillment-status';
import {
  CarrierType,
  DRIVER_CHANGEABLE_STATUSES,
  FINAL_SHIPMENT_STATUSES,
  ShipmentEventSource,
  ShipmentStatus,
} from '../../common/constants/shipment-status';
import {
  InventoryRefType,
  InventoryTxType,
} from '../../common/constants/inventory-ledger';
import { SystemRole } from '../../common/constants/system-role';
import { UserStatus } from '../../common/constants/user-status';
import { ErrorCode } from '../../common/errors/error-codes';
import { can } from '../../common/utils/permission';
import { paginate } from '../../common/utils/pagination';
import { withNestedProfile } from '../../common/utils/user-profile';
import type { AuthUser } from '../../common/types/auth-user.type';
import { OrderEventType } from '../../common/constants/order-event-type';
import { StockUnitLedger } from '../stock-units/stock-unit-ledger.service';
import { pickUnitsToShip, sellPickedUnits } from '../orders/order-ship-units';
import {
  displayNamesOf,
  recordOrderEvent,
  shipmentRef,
  userActor,
} from '../orders/order-events';

const DRIVER_PERMISSION = { resource: 'shipments', action: 'deliver' } as const;

/** Service giao hàng: giao cho vận chuyển, đổi shipper, xuất kho, nhật trình. */
@Injectable()
export class ShipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly notifications: NotificationService,
    private readonly units: StockUnitLedger,
  ) {}

  /** Giao cho vận chuyển; tồn kho chưa đổi. */
  async create(user: AuthUser, tenantId: string, dto: CreateShipmentDto) {
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, tenantId },
      select: {
        id: true,
        code: true,
        status: true,
        assigneeId: true,
        recipientName: true,
        recipientPhone: true,
        deliveryAddress: true,
        fulfillmentType: true,
        fulfillments: {
          where: { status: FulfillmentStatus.PACKED },
          select: { id: true, locationId: true },
        },
      },
    });
    if (!order) {
      throw new NotFoundException({
        code: ErrorCode.ORDER_NOT_FOUND,
        message: 'Order not found',
      });
    }
    assertNotStorePickup(order);
    const [fulfillment] = order.fulfillments;
    if (order.status !== OrderStatus.PACKED || !fulfillment) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_ORDER_NOT_PACKED,
        message: 'Only a packed order can be handed to a carrier',
      });
    }
    const access = assertOrderStepAccess(
      user,
      order,
      OrderStepPermission.HAND_OVER,
      fulfillment.locationId,
    );

    if (dto.carrierType === CarrierType.INTERNAL && !dto.driverId) {
      throw new BadRequestException({
        code: ErrorCode.SHIPMENT_DRIVER_REQUIRED,
        message: 'An internal delivery needs a driver',
      });
    }
    if (dto.carrierType === CarrierType.EXTERNAL && dto.driverId) {
      throw new BadRequestException({
        code: ErrorCode.SHIPMENT_DRIVER_NOT_ALLOWED,
        message: 'A third-party carrier delivery has no driver of ours',
      });
    }
    if (dto.driverId) {
      await this.assertEligibleDriver(tenantId, dto.driverId, order);
    }
    await this.assertTrackingFree(dto.carrierName, dto.trackingCode);

    const pickedUpNow = dto.carrierType === CarrierType.EXTERNAL;
    const shipmentStatus = pickedUpNow
      ? ShipmentStatus.PICKED_UP
      : ShipmentStatus.CREATED;
    const now = new Date();
    const shipmentId = await this.prisma.$transaction(async (tx) => {
      // Giữ khoá dòng đơn tới hết transaction.
      const claimed = await tx.order.updateMany({
        where: {
          id: order.id,
          tenantId,
          status: OrderStatus.PACKED,
          ...assigneeClaim(access, user),
        },
        data: pickedUpNow
          ? { status: OrderStatus.PICKED_UP }
          : { updatedAt: now },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          code: ErrorCode.ORDER_STATUS_CONFLICT,
          message: 'The order has just changed, please reload',
        });
      }
      // Báo lỗi rõ khi đã có lần giao đang mở.
      const open = await tx.shipment.findFirst({
        where: {
          orderId: order.id,
          status: { notIn: [...FINAL_SHIPMENT_STATUSES] },
        },
        select: { id: true },
      });
      if (open) {
        throw new ConflictException({
          code: ErrorCode.SHIPMENT_ALREADY_OPEN,
          message: 'The order already has an open shipment, please reload',
        });
      }
      if (pickedUpNow) {
        await tx.fulfillment.updateMany({
          where: { id: fulfillment.id, status: FulfillmentStatus.PACKED },
          data: { status: FulfillmentStatus.HANDED_OVER, handedOverAt: now },
        });
      }
      const shipment = await tx.shipment.create({
        data: {
          tenantId,
          orderId: order.id,
          fulfillmentId: fulfillment.id,
          carrierType: dto.carrierType,
          carrierName: dto.carrierName ?? null,
          trackingCode: dto.trackingCode ?? null,
          driverId: dto.driverId ?? null,
          status: shipmentStatus,
          recipientName: order.recipientName,
          recipientPhone: order.recipientPhone,
          deliveryAddress: order.deliveryAddress,
          scheduledDate: dto.scheduledDate
            ? new Date(`${dto.scheduledDate.slice(0, 10)}T00:00:00Z`)
            : null,
          scheduledSlot: dto.scheduledSlot ?? null,
          requiresInstallation: dto.requiresInstallation ?? false,
          shippingCost: dto.shippingCost ?? null,
          note: dto.note ?? null,
          events: {
            create: {
              status: shipmentStatus,
              source: ShipmentEventSource.MANUAL,
              note: dto.note ?? null,
              createdById: user.userId,
            },
          },
        },
        select: { id: true },
      });
      const driverNames = await displayNamesOf(tx, [dto.driverId]);
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: order.id,
        type: OrderEventType.SHIPMENT_CREATED,
        // Giao nội bộ vẫn ở PACKED tới khi shipper xác nhận đã lấy hàng, nên không có chuyển trạng thái.
        fromStatus: pickedUpNow ? OrderStatus.PACKED : null,
        toStatus: pickedUpNow ? OrderStatus.PICKED_UP : null,
        changes: dto.driverId
          ? {
              driver: {
                from: null,
                to: driverNames.get(dto.driverId) ?? null,
              },
            }
          : undefined,
        metadata: {
          ...shipmentRef(shipment.id, dto.trackingCode),
          carrierType: dto.carrierType,
          carrierName: dto.carrierName ?? null,
          toId: dto.driverId ?? null,
        },
      });
      return shipment.id;
    });

    // Sau commit: transaction rollback thì không có thông báo nào.
    await this.notifyDriver(
      tenantId,
      dto.driverId,
      user,
      shipmentId,
      order.code,
    );
    return this.findDetail(tenantId, shipmentId);
  }

  /** Shipper xác nhận đã lấy hàng. */
  async pickUp(
    user: AuthUser,
    tenantId: string,
    id: string,
    dto: PickUpShipmentDto,
  ) {
    const shipment = await this.prisma.shipment.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        status: true,
        driverId: true,
        fulfillmentId: true,
        trackingCode: true,
        fulfillment: { select: { locationId: true } },
        order: {
          select: { id: true, code: true, status: true, assigneeId: true },
        },
      },
    });
    if (!shipment) {
      throw new NotFoundException({
        code: ErrorCode.SHIPMENT_NOT_FOUND,
        message: 'Shipment not found',
      });
    }
    const access = deliveryActorAccess(user, shipment);
    // Chỉ báo sớm; chốt chặn thật là hai câu ghi có điều kiện trong transaction.
    if (shipment.status !== ShipmentStatus.CREATED) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_STATUS_INVALID,
        message: `A ${shipment.status} shipment cannot be picked up`,
      });
    }
    assertTransition(shipment.order.status, OrderStatus.PICKED_UP);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Chiếm lần giao còn chờ lấy.
      const shipmentClaim: Prisma.ShipmentWhereInput = {
        id,
        tenantId,
        status: ShipmentStatus.CREATED,
      };
      if (access === 'DRIVER') {
        shipmentClaim.driverId = user.userId;
      }
      const claimedShipment = await tx.shipment.updateMany({
        where: shipmentClaim,
        data: { status: ShipmentStatus.PICKED_UP },
      });
      if (claimedShipment.count !== 1) {
        throw new ConflictException({
          code: ErrorCode.SHIPMENT_STATUS_INVALID,
          message: 'The shipment has just changed, please reload',
        });
      }
      // Nhận đơn: đơn vừa bị huỷ (hoặc người gọi vừa thôi phụ trách) thì cả transaction rollback.
      const claimedOrder = await tx.order.updateMany({
        where: {
          id: shipment.order.id,
          tenantId,
          status: OrderStatus.PACKED,
          ...(access === 'ASSIGNEE' ? { assigneeId: user.userId } : {}),
        },
        data: { status: OrderStatus.PICKED_UP },
      });
      if (claimedOrder.count !== 1) {
        throw new ConflictException({
          code: ErrorCode.ORDER_STATUS_CONFLICT,
          message: 'The order has just changed, please reload',
        });
      }
      await tx.fulfillment.updateMany({
        where: {
          id: shipment.fulfillmentId,
          status: FulfillmentStatus.PACKED,
        },
        data: { status: FulfillmentStatus.HANDED_OVER, handedOverAt: now },
      });
      await tx.shipmentEvent.create({
        data: {
          shipmentId: id,
          status: ShipmentStatus.PICKED_UP,
          source: ShipmentEventSource.MANUAL,
          note: dto.note ?? null,
          createdById: user.userId,
        },
      });
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: shipment.order.id,
        type: OrderEventType.PICKED_UP,
        fromStatus: OrderStatus.PACKED,
        toStatus: OrderStatus.PICKED_UP,
        metadata: shipmentRef(id, shipment.trackingCode),
      });
    });

    // Báo những người có thể bấm "Đang vận chuyển".
    const { assigneeId, code } = shipment.order;
    const [managers, owners] = await Promise.all([
      this.notifications.managersOfLocation({
        tenantId,
        locationId: shipment.fulfillment.locationId,
      }),
      this.notifications.tenantOwners(tenantId),
    ]);
    const recipientIds = [
      ...new Set([...(assigneeId ? [assigneeId] : []), ...managers, ...owners]),
    ].filter((recipient) => recipient !== user.userId);
    if (recipientIds.length > 0) {
      await this.notifications.notify({
        tenantId,
        recipientIds,
        referenceId: id,
        ...ShipmentNotificationTemplates.pickedUp(id, code),
      });
    }
    return this.findDetail(tenantId, id);
  }

  /** Đổi shipper / thợ của shipment INTERNAL chưa kết thúc (C-8). */
  async changeDriver(
    user: AuthUser,
    tenantId: string,
    id: string,
    dto: ChangeDriverDto,
  ) {
    const shipment = await this.prisma.shipment.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        status: true,
        carrierType: true,
        driverId: true,
        trackingCode: true,
        fulfillment: { select: { locationId: true } },
        order: { select: { id: true, code: true, assigneeId: true } },
      },
    });
    if (!shipment) {
      throw new NotFoundException({
        code: ErrorCode.SHIPMENT_NOT_FOUND,
        message: 'Shipment not found',
      });
    }
    const access = assertOrderStepAccess(
      user,
      shipment.order,
      OrderStepPermission.CHANGE_DRIVER,
      shipment.fulfillment.locationId,
    );
    if (shipment.carrierType !== CarrierType.INTERNAL) {
      throw new BadRequestException({
        code: ErrorCode.SHIPMENT_DRIVER_NOT_ALLOWED,
        message: 'A third-party carrier delivery has no driver of ours',
      });
    }
    if (!DRIVER_CHANGEABLE_STATUSES.includes(shipment.status)) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_STATUS_INVALID,
        message: `A ${shipment.status} shipment cannot change driver`,
      });
    }
    if (shipment.driverId === dto.driverId) {
      return this.findDetail(tenantId, id);
    }
    await this.assertEligibleDriver(tenantId, dto.driverId, shipment.order);

    // Ghi có điều kiện.
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.shipment.updateMany({
        where: {
          id,
          tenantId,
          status: { in: [...DRIVER_CHANGEABLE_STATUSES] },
          ...(access === 'ASSIGNEE'
            ? { order: { assigneeId: user.userId } }
            : {}),
        },
        data: { driverId: dto.driverId },
      });
      if (updated.count !== 1) {
        throw new ConflictException({
          code: ErrorCode.SHIPMENT_STATUS_INVALID,
          message: 'The shipment has just changed, please reload',
        });
      }
      const names = await displayNamesOf(tx, [shipment.driverId, dto.driverId]);
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: shipment.order.id,
        type: OrderEventType.DRIVER_CHANGED,
        changes: {
          driver: {
            from: shipment.driverId
              ? (names.get(shipment.driverId) ?? null)
              : null,
            to: names.get(dto.driverId) ?? null,
          },
        },
        metadata: {
          ...shipmentRef(id, shipment.trackingCode),
          fromId: shipment.driverId,
          toId: dto.driverId,
        },
      });
    });

    await this.notifyDriver(
      tenantId,
      dto.driverId,
      user,
      id,
      shipment.order.code,
    );
    return this.findDetail(tenantId, id);
  }

  /** PICKED_UP → SHIPPING: trừ tồn và hàng khoá. */
  async shipOrder(
    user: AuthUser,
    tenantId: string,
    orderId: string,
    dto: ShipOrderDto,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      select: {
        id: true,
        status: true,
        assigneeId: true,
        fulfillments: {
          where: { status: FulfillmentStatus.HANDED_OVER },
          select: {
            id: true,
            locationId: true,
            items: {
              select: {
                quantity: true,
                orderItemId: true,
                orderItem: {
                  select: { productItemId: true, sku: true, productName: true },
                },
              },
            },
          },
        },
        shipments: {
          where: { status: ShipmentStatus.PICKED_UP },
          select: { id: true, trackingCode: true },
        },
      },
    });
    if (!order) {
      throw new NotFoundException({
        code: ErrorCode.ORDER_NOT_FOUND,
        message: 'Order not found',
      });
    }
    // Chỉ để báo lỗi sớm; chốt chặn thật là bước nhận đơn trong transaction.
    assertTransition(order.status, OrderStatus.SHIPPING);
    const [fulfillment] = order.fulfillments;
    const [shipment] = order.shipments;
    if (!fulfillment || !shipment) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_FULFILLMENT_NOT_HANDED_OVER,
        message: 'The order has no handed-over fulfillment and open shipment',
      });
    }
    const access = assertOrderStepAccess(
      user,
      order,
      OrderStepPermission.SHIP,
      fulfillment.locationId,
    );

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: {
          id: orderId,
          tenantId,
          status: OrderStatus.PICKED_UP,
          ...assigneeClaim(access, user),
        },
        data: {
          status: OrderStatus.SHIPPING,
          shippedById: user.userId,
          shippedAt: now,
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          code: ErrorCode.ORDER_STATUS_CONFLICT,
          message: 'The order has just changed, please reload',
        });
      }

      // Trừ hàng khoá từng dòng có điều kiện.
      const serialItems = await this.units.serialItemIds(
        tx,
        tenantId,
        fulfillment.items.map((item) => item.orderItem.productItemId),
      );
      for (const item of fulfillment.items) {
        const label =
          item.orderItem.sku ?? item.orderItem.productName ?? item.orderItemId;
        // SKU theo dõi từng chiếc: rút đúng lô của các chiếc đã chọn.
        const shipped = serialItems.has(item.orderItem.productItemId)
          ? await pickUnitsToShip(tx, this.units, {
              tenantId,
              productItemId: item.orderItem.productItemId,
              locationId: fulfillment.locationId,
              quantity: item.quantity,
              orderItemId: item.orderItemId,
              label,
            })
          : null;
        await this.inventory.shipLockedStock(tx, {
          tenantId,
          locationId: fulfillment.locationId,
          productItemId: item.orderItem.productItemId,
          quantity: item.quantity,
          label,
          ledger: {
            type: InventoryTxType.SALE,
            referenceType: InventoryRefType.ORDER,
            referenceId: orderId,
            orderItemId: item.orderItemId,
            createdById: user.userId,
          },
          pinnedLots: shipped?.pinnedLots,
        });
        if (shipped) {
          await sellPickedUnits(tx, this.units, shipped.picks, {
            orderId: orderId,
            orderItemId: item.orderItemId,
            actorId: user.userId,
          });
        }
      }
      // Chỉ dòng có hàng đã trừ mới SHIPPED; dòng COMBO cha / dịch vụ không có tồn để trừ.
      await tx.orderItem.updateMany({
        where: {
          id: { in: fulfillment.items.map((item) => item.orderItemId) },
          status: OrderItemStatus.PENDING,
        },
        data: { status: OrderItemStatus.SHIPPED },
      });
      await tx.shipment.updateMany({
        where: { id: shipment.id, status: ShipmentStatus.PICKED_UP },
        data: { status: ShipmentStatus.IN_TRANSIT },
      });
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId,
        type: OrderEventType.SHIPPED,
        fromStatus: OrderStatus.PICKED_UP,
        toStatus: OrderStatus.SHIPPING,
        metadata: shipmentRef(shipment.id, shipment.trackingCode),
      });
      await tx.shipmentEvent.create({
        data: {
          shipmentId: shipment.id,
          status: ShipmentStatus.IN_TRANSIT,
          source: ShipmentEventSource.MANUAL,
          note: dto.note ?? null,
          createdById: user.userId,
        },
      });
    });

    return this.findDetail(tenantId, shipment.id);
  }

  /** Shipper được chọn phải nằm trong `eligibleDriverWhere` của đơn. */
  private async assertEligibleDriver(
    tenantId: string,
    driverId: string,
    order: { assigneeId: string | null },
  ) {
    const driver = await this.prisma.user.findFirst({
      where: { AND: [eligibleDriverWhere(tenantId, order), { id: driverId }] },
      select: { id: true },
    });
    if (!driver) {
      throw new BadRequestException({
        code: ErrorCode.SHIPMENT_DRIVER_INVALID,
        message:
          "The driver must be the shop owner, the order's person in charge, or an active staff member who can deliver",
      });
    }
  }

  /** Kiểm mã vận đơn trùng. */
  private async assertTrackingFree(
    carrierName: string | undefined,
    trackingCode: string | undefined,
  ) {
    if (!carrierName || !trackingCode) return;
    const taken = await this.prisma.shipment.findFirst({
      where: { carrierName, trackingCode },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_TRACKING_TAKEN,
        message: 'This tracking code is already on another shipment',
      });
    }
  }

  /** Báo người vừa được gán giao hàng. */
  private async notifyDriver(
    tenantId: string,
    driverId: string | undefined,
    actor: AuthUser,
    shipmentId: string,
    orderCode: string,
  ) {
    if (!driverId || driverId === actor.userId) return;
    await this.notifications.notify({
      tenantId,
      recipientIds: [driverId],
      referenceId: shipmentId,
      ...ShipmentNotificationTemplates.assigned(shipmentId, orderCode),
    });
  }

  /** Chi tiết lần giao. */
  private findDetail(tenantId: string, id: string) {
    return loadShipmentDetail(this.prisma, tenantId, id);
  }

  /** Người làm shipper được cho đơn. */
  async listDrivers(user: AuthUser, tenantId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      select: {
        assigneeId: true,
        fulfillments: {
          where: {
            status: {
              in: [FulfillmentStatus.PACKED, FulfillmentStatus.HANDED_OVER],
            },
          },
          select: { locationId: true },
        },
      },
    });
    if (!order) {
      throw new NotFoundException({
        code: ErrorCode.ORDER_NOT_FOUND,
        message: 'Order not found',
      });
    }
    const [fulfillment] = order.fulfillments;
    if (!fulfillment) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_ORDER_NOT_PACKED,
        message: 'Only a packed order has drivers to choose from',
      });
    }
    const canChoose =
      orderStepAccess(
        user,
        order,
        OrderStepPermission.HAND_OVER,
        fulfillment.locationId,
      ) ??
      orderStepAccess(
        user,
        order,
        OrderStepPermission.CHANGE_DRIVER,
        fulfillment.locationId,
      );
    if (!canChoose) {
      throw new ForbiddenException({
        code: ErrorCode.ORDER_STEP_DENIED,
        message:
          "Only the shop owner, the order's person in charge, or someone who can hand over or reassign this order at this location can list its drivers",
      });
    }

    const drivers = await this.prisma.user.findMany({
      where: eligibleDriverWhere(tenantId, order),
      select: { ...PERSON_SELECT, systemRole: true },
      orderBy: [{ profileFirstName: 'asc' }, { phoneNumber: 'asc' }],
    });
    return drivers.map((driver) => ({
      ...withNestedProfile(driver),
      isAssignee: driver.id === order.assigneeId,
    }));
  }

  /** GET /shipments: các shipment người gọi được xem (`visibleWhere`), mới nhất trước. */
  async findAll(user: AuthUser, tenantId: string, query: QueryShipmentDto) {
    const where: Prisma.ShipmentWhereInput = {
      AND: [
        this.visibleWhere(user, tenantId),
        {
          ...(query.status ? { status: query.status } : {}),
          ...(query.carrierType ? { carrierType: query.carrierType } : {}),
          ...(query.driverId ? { driverId: query.driverId } : {}),
          ...(query.locationId
            ? { fulfillment: { locationId: query.locationId } }
            : {}),
          ...createdWithin(query.from, query.to),
        },
        query.search ? shipmentSearchWhere(query.search) : {},
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        include: SHIPMENT_SUMMARY_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return paginate(rows.map(toSummary), total, query.page, query.limit);
  }

  /** GET /shipments/:id: ngoài phạm vi xem thì 404 – như không tồn tại. */
  async findOne(user: AuthUser, tenantId: string, id: string) {
    const visible = await this.prisma.shipment.findFirst({
      where: { AND: [this.visibleWhere(user, tenantId), { id }] },
      select: { id: true },
    });
    if (!visible) {
      throw new NotFoundException({
        code: ErrorCode.SHIPMENT_NOT_FOUND,
        message: 'Shipment not found',
      });
    }
    return this.findDetail(tenantId, id);
  }

  /** Ghi nhật trình "Đang đi giao". */
  async addEvent(
    user: AuthUser,
    tenantId: string,
    id: string,
    dto: AddShipmentEventDto,
  ) {
    const shipment = await this.loadOnTheRoad(user, tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      await this.claimOnTheRoad(tx, shipment, user, {
        status: ShipmentStatus.OUT_FOR_DELIVERY,
      });
      await tx.shipmentEvent.create({
        data: {
          shipmentId: id,
          status: dto.status,
          source: ShipmentEventSource.MANUAL,
          note: dto.note ?? null,
          latitude: dto.latitude ?? null,
          longitude: dto.longitude ?? null,
          createdById: user.userId,
        },
      });
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: shipment.order.id,
        type: OrderEventType.OUT_FOR_DELIVERY,
        metadata: {
          ...shipmentRef(id, shipment.trackingCode),
          note: dto.note ?? null,
        },
      });
    });
    return this.findDetail(tenantId, id);
  }

  /** Báo giao không thành; đơn vẫn SHIPPING. */
  async fail(
    user: AuthUser,
    tenantId: string,
    id: string,
    dto: FailShipmentDto,
  ) {
    const shipment = await this.loadOnTheRoad(user, tenantId, id);
    if (shipment.status === ShipmentStatus.FAILED) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_STATUS_INVALID,
        message: 'This delivery is already reported as failed',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await this.claimOnTheRoad(
        tx,
        shipment,
        user,
        { status: ShipmentStatus.FAILED },
        [ShipmentStatus.IN_TRANSIT, ShipmentStatus.OUT_FOR_DELIVERY],
      );
      await tx.shipmentEvent.create({
        data: {
          shipmentId: id,
          status: ShipmentStatus.FAILED,
          source: ShipmentEventSource.MANUAL,
          note: dto.note,
          createdById: user.userId,
        },
      });
      await recordOrderEvent(tx, userActor(user), {
        tenantId,
        orderId: shipment.order.id,
        type: OrderEventType.DELIVERY_FAILED,
        metadata: {
          ...shipmentRef(id, shipment.trackingCode),
          note: dto.note,
        },
      });
    });

    // Báo người phụ trách và chủ shop.
    const { assigneeId, code } = shipment.order;
    const owners = await this.notifications.tenantOwners(tenantId);
    const recipientIds = [
      ...new Set([...(assigneeId ? [assigneeId] : []), ...owners]),
    ].filter((recipient) => recipient !== user.userId);
    if (recipientIds.length > 0) {
      await this.notifications.notify({
        tenantId,
        recipientIds,
        referenceId: id,
        ...ShipmentNotificationTemplates.failed(id, code),
      });
    }
    return this.findDetail(tenantId, id);
  }

  /** Ai được xem lần giao nào. */
  private visibleWhere(
    user: AuthUser,
    tenantId: string,
  ): Prisma.ShipmentWhereInput {
    if (
      user.systemRole === SystemRole.TENANT_OWNER ||
      user.systemRole === SystemRole.ADMIN
    ) {
      return { tenantId };
    }
    const reachable: Prisma.ShipmentWhereInput[] = [
      { order: { assigneeId: user.userId } },
      { driverId: user.userId },
    ];
    const posting = postingOf(user);
    if (posting && can(user, 'shipments', 'read')) {
      reachable.push(
        { fulfillment: { locationId: posting } },
        { order: { branchId: posting } },
      );
    }
    return { tenantId, OR: reachable };
  }

  /** Nạp shipment cho ghi nhật trình / báo thất bại, kiểm ai được làm và shipment đang trên đường. */
  private async loadOnTheRoad(user: AuthUser, tenantId: string, id: string) {
    const shipment = await this.prisma.shipment.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        status: true,
        driverId: true,
        trackingCode: true,
        fulfillment: { select: { locationId: true } },
        order: {
          select: { id: true, code: true, status: true, assigneeId: true },
        },
      },
    });
    if (!shipment) {
      throw new NotFoundException({
        code: ErrorCode.SHIPMENT_NOT_FOUND,
        message: 'Shipment not found',
      });
    }
    const access = trackingActorAccess(user, shipment);
    // Chỉ báo sớm; chốt chặn thật là câu ghi có điều kiện trong `claimOnTheRoad`.
    if (
      shipment.order.status !== OrderStatus.SHIPPING ||
      !ON_THE_ROAD_STATUSES.includes(shipment.status)
    ) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_STATUS_INVALID,
        message: `A ${shipment.status} shipment of a ${shipment.order.status} order is not on the road`,
      });
    }
    return { ...shipment, access };
  }

  /** Ghi trạng thái khi lần giao vẫn đang trên đường. */
  private async claimOnTheRoad(
    tx: Prisma.TransactionClient,
    shipment: { id: string; access: ShipmentActorAccess },
    user: AuthUser,
    data: { status: string },
    /** Thu hẹp thêm "đang trên đường", ví dụ một lần giao không được báo thất bại hai lần. */
    from?: readonly string[],
  ) {
    const updated = await tx.shipment.updateMany({
      where: {
        ...onTheRoadWhere(shipment.id, shipment.access, user),
        ...(from ? { status: { in: [...from] } } : {}),
      },
      data,
    });
    if (updated.count !== 1) {
      throw new ConflictException({
        code: ErrorCode.SHIPMENT_STATUS_INVALID,
        message: 'The shipment has just changed, please reload',
      });
    }
  }
}

/** Điều kiện tài khoản làm shipper được cho đơn. */
function eligibleDriverWhere(
  tenantId: string,
  order: { assigneeId: string | null },
): Prisma.UserWhereInput {
  return {
    tenantId,
    status: UserStatus.ACTIVE,
    OR: [
      { systemRole: SystemRole.TENANT_OWNER },
      ...(order.assigneeId ? [{ id: order.assigneeId }] : []),
      {
        systemRole: SystemRole.STAFF,
        role: { permissions: { some: DRIVER_PERMISSION } },
      },
    ],
  };
}

/** Khoảng ngày `from`/`to` theo giờ Việt Nam. */
function createdWithin(
  from: string | undefined,
  to: string | undefined,
): Prisma.ShipmentWhereInput {
  const window = localDayWindow(from, to);
  return window ? { createdAt: window } : {};
}
