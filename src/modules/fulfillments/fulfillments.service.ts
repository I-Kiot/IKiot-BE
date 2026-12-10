import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryService } from '../inventories/inventories.service';
import type { AuthUser } from '../../common/types/auth-user.type';
import type { OrderItem, Prisma } from '../../../generated/prisma/client';
import { PackOrderDto } from '../orders/dto/pack-order.dto';
import { requireTenantId } from '../../common/utils/tenant-scope';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  OrderStatus,
  STOCKED_LINE_TYPES,
} from '../../common/constants/order-status';
import {
  generateReference,
  REFERENCE_PREFIX,
} from '../../common/utils/reference-generator';
import { FulfillmentStatus } from '../../common/constants/fulfillment-status';
import { assertTransition } from '../orders/order-status';
import {
  assertOrderStepAccess,
  assigneeClaim,
  OrderStepPermission,
} from '../orders/order-handler';
import { OrderEventType } from '../../common/constants/order-event-type';
import { recordOrderEvent, userActor } from '../orders/order-events';
import { StockUnitLedger } from '../stock-units/stock-unit-ledger.service';
import { InventoryRefType } from '../../common/constants/inventory-ledger';

/** Đóng gói đơn: tạo fulfillment, thùng, khoá hàng tại kho xuất. */

@Injectable()
export class FulfillmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly units: StockUnitLedger,
  ) {}

  /** Kho xuất của các dòng. */
  private packLocationOf(lines: OrderItem[]): string {
    const ids = [
      ...new Set(
        lines
          .map((l) => l.sourceLocationId)
          .filter((id): id is string => id !== null),
      ),
    ];
    if (ids.length > 1) {
      throw new ConflictException({
        code: ErrorCode.FULFILLMENT_MULTIPLE_SOURCES,
        message:
          'Lines ship from more than one location - transfer the goods first',
      });
    }
    if (ids.length === 0 || lines.some((l) => l.sourceLocationId === null)) {
      throw new ConflictException({
        code: ErrorCode.FULFILLMENT_LINE_NO_SOURCE,
        message: 'Every line needs a location to ship from',
      });
    }
    return ids[0];
  }

  /** Số thùng theo kiện khai báo của SKU. */
  private async boxesFor(lines: OrderItem[]) {
    const declared = await this.prisma.productPackage.findMany({
      // ProductPackage không có tenantId – lọc qua SKU của chính đơn này nên không với sang shop khác.
      where: { productItemId: { in: lines.map((l) => l.productItemId) } },
      select: { id: true, productItemId: true },
      orderBy: { position: 'asc' },
    });
    const bySku = new Map<string, string[]>();
    for (const p of declared)
      bySku.set(p.productItemId, [...(bySku.get(p.productItemId) ?? []), p.id]);

    return lines.flatMap((l) => {
      const kinds: (string | null)[] = bySku.get(l.productItemId) ?? [null];
      return Array.from({ length: l.quantity }, () =>
        kinds.map((productPackageId) => ({ productPackageId })),
      ).flat();
    });
  }

  private findPacked(tenantId: string, id: string) {
    return this.prisma.fulfillment.findFirstOrThrow({
      where: { id, tenantId },
      include: {
        items: {
          include: { orderItem: { select: { productName: true, sku: true } } },
        },
        packages: { orderBy: { packedAt: 'asc' } },
      },
    });
  }

  /** SKU theo dõi từng chiếc: chọn chiếc (quét + tự chọn) rồi chuyển sang PACKED gắn với dòng đơn. */
  private async packUnits(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    actorId: string,
    lines: OrderItem[],
    locationId: string,
    dto: PackOrderDto,
  ) {
    const serialItems = await this.units.serialItemIds(
      tx,
      tenantId,
      lines.map((l) => l.productItemId),
    );
    const scanned = new Map<string, string[]>();
    for (const u of dto.units ?? []) {
      const line = lines.find((l) => l.id === u.orderItemId);
      if (!line || !serialItems.has(line.productItemId)) {
        throw new BadRequestException({
          code: ErrorCode.BAD_REQUEST,
          message: `Line ${u.orderItemId} is not a serial-tracked line of this order`,
        });
      }
      scanned.set(line.id, [...(scanned.get(line.id) ?? []), ...u.serials]);
    }
    for (const line of lines) {
      if (!serialItems.has(line.productItemId)) continue;
      const pick = await this.units.takeUnits(tx, {
        tenantId,
        productItemId: line.productItemId,
        locationId,
        quantity: line.quantity,
        serials: scanned.get(line.id),
        pool: 'SHELF',
        orderItemId: line.id,
        label: line.sku ?? line.productName ?? line.id,
      });
      await this.units.pack(tx, pick, line.id, {
        ref: { type: InventoryRefType.ORDER, id: orderId },
        actorId,
      });
    }
  }

  /** CONFIRMED → PACKED: khoá hàng, thiếu thì chặn cả đơn. */
  async packOrder(user: AuthUser, orderId: string, dto: PackOrderDto) {
    const tenantId = requireTenantId(user);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundException({
        code: ErrorCode.ORDER_NOT_FOUND,
        message: 'Order not found',
      });
    }

    // Chỉ để báo lỗi sớm; chốt chặn thật là bước "nhận đơn" trong transaction.
    assertTransition(order.status, OrderStatus.PACKED);

    // COMBO cha chỉ mang giá, SERVICE không có hàng – chỉ dòng có tồn mới đóng gói.
    const lines = order.items.filter((l) =>
      STOCKED_LINE_TYPES.includes(l.lineType),
    );
    if (lines.length === 0) {
      throw new ConflictException({
        code: ErrorCode.FULFILLMENT_NOTHING_TO_PACK,
        message: 'Nothing on this order needs packing',
      });
    }
    const locationId = this.packLocationOf(lines);
    const access = assertOrderStepAccess(
      user,
      order,
      OrderStepPermission.PACK,
      locationId,
    );
    const boxes = await this.boxesFor(lines);

    const { fulfillmentId, crossings } = await this.prisma.$transaction(
      async (tx) => {
        // Chiếm đơn bằng một câu ghi có điều kiện.
        const claimed = await tx.order.updateMany({
          where: {
            id: orderId,
            tenantId,
            status: OrderStatus.CONFIRMED,
            ...assigneeClaim(access, user),
          },
          data: { status: OrderStatus.PACKED },
        });
        if (claimed.count !== 1) {
          throw new ConflictException({
            code: ErrorCode.ORDER_STATUS_CONFLICT,
            message: 'The order status has just changed, please reload',
          });
        }

        const now = new Date();
        const fulfillment = await tx.fulfillment.create({
          data: {
            tenantId,
            orderId: order.id,
            locationId,
            status: FulfillmentStatus.PACKED,
            assigneeId: user.userId,
            verifiedById: user.userId,
            verifiedAt: now,
            packedAt: now,
            exceptionNote: dto.note ?? null,
            items: {
              create: lines.map((l) => ({
                orderItemId: l.id,
                quantity: l.quantity,
                qtyPicked: l.quantity,
                qtyPacked: l.quantity,
              })),
            },
          },
          select: { id: true },
        });
        await tx.fulfillmentPackage.createMany({
          data: boxes.map((box) => ({
            tenantId,
            fulfillmentId: fulfillment.id,
            code: generateReference(REFERENCE_PREFIX.PACKAGE),
            productPackageId: box.productPackageId,
            packedById: user.userId,
            packedAt: now,
          })),
        });

        await recordOrderEvent(tx, userActor(user), {
          tenantId,
          orderId: order.id,
          type: OrderEventType.PACKED,
          fromStatus: OrderStatus.CONFIRMED,
          toStatus: OrderStatus.PACKED,
          metadata: {
            fulfillmentId: fulfillment.id,
            packageCount: boxes.length,
          },
        });

        // Khoá hàng. Thiếu ở bất kỳ dòng nào thì INSUFFICIENT_STOCK, rollback cả hai bước trên.
        const locked = await this.inventory.lockStock(
          tx,
          lines.map((l) => ({
            tenantId,
            locationId,
            productItemId: l.productItemId,
            quantity: l.quantity,
            label: l.sku ?? l.productName ?? l.id,
          })),
        );
        await this.packUnits(
          tx,
          tenantId,
          order.id,
          user.userId,
          lines,
          locationId,
          dto,
        );
        return {
          fulfillmentId: fulfillment.id,
          crossings: locked.map(({ row, quantity }) =>
            this.inventory.lowStockCrossing(row, -quantity),
          ),
        };
      },
    );
    // Sau commit: một đơn bị rollback không được để lại cảnh báo.
    await this.inventory.notifyLowStock(crossings);
    return this.findPacked(tenantId, fulfillmentId);
  }
}
