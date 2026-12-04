import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  ACTIVE_UNIT_STATUSES,
  TrackingMode,
  UnitEventType,
  UnitStatus,
} from '../../common/constants/stock-unit';
import { ProductItemType } from '../../common/constants/product-status';
import { ErrorCode } from '../../common/errors/error-codes';
import { paginate, skipFor } from '../../common/utils/pagination';
import { personName } from '../../common/utils/user-profile';
import { PrismaService } from '../../prisma/prisma.service';
import { QueryStockUnitsDto } from './dto/query-stock-units.dto';
import { StockUnitLedger } from './stock-unit-ledger.service';

/** Trần số chiếc sinh đầu kỳ trong một lần bật theo dõi. */
export const MAX_OPENING_UNITS = 5000;

const UNIT_LIST_INCLUDE = {
  productItem: {
    select: { id: true, sku: true, productName: true, productCode: true },
  },
  location: { select: { id: true, name: true, type: true } },
  storageNode: { select: { id: true, code: true, name: true } },
  lot: {
    select: {
      id: true,
      receivedAt: true,
      sourceType: true,
      orderItemId: true,
      supplier: { select: { supplierName: true } },
    },
  },
  orderItem: {
    select: { order: { select: { id: true, code: true } } },
  },
  events: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { type: true, autoAssigned: true, createdAt: true },
  },
} as const satisfies Prisma.StockUnitInclude;

type UnitRow = Prisma.StockUnitGetPayload<{
  include: typeof UNIT_LIST_INCLUDE;
}>;

const EVENT_INCLUDE = {
  actor: {
    select: {
      id: true,
      phoneNumber: true,
      profileFirstName: true,
      profileLastName: true,
    },
  },
  fromLocation: { select: { id: true, name: true } },
  toLocation: { select: { id: true, name: true } },
  fromStorageNode: { select: { id: true, code: true } },
  toStorageNode: { select: { id: true, code: true } },
} as const satisfies Prisma.StockUnitEventInclude;

export interface UnitPathStep {
  location: { id: string; name: string };
  arrivedAt: Date;
  leftAt: Date | null;
  bins: string[];
}

/** Gom dòng thời gian (cũ trước) thành các chặng theo nơi; sự kiện không còn nơi đích thì đóng chặng. */
export function buildUnitPath(
  events: readonly {
    createdAt: Date;
    toLocation: { id: string; name: string } | null;
    toStorageNode: { code: string } | null;
  }[],
): UnitPathStep[] {
  const path: UnitPathStep[] = [];
  let current: UnitPathStep | null = null;
  for (const e of events) {
    const loc = e.toLocation;
    if (!loc) {
      if (current) current.leftAt = e.createdAt;
      current = null;
      continue;
    }
    if (!current || current.location.id !== loc.id) {
      if (current) current.leftAt = e.createdAt;
      current = {
        location: { id: loc.id, name: loc.name },
        arrivedAt: e.createdAt,
        leftAt: null,
        bins: [],
      };
      path.push(current);
    }
    const code = e.toStorageNode?.code;
    if (code && current.bins[current.bins.length - 1] !== code) {
      current.bins.push(code);
    }
  }
  return path;
}

@Injectable()
export class StockUnitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: StockUnitLedger,
  ) {}

  private toListItem(u: UnitRow) {
    const last = u.events[0] ?? null;
    return {
      id: u.id,
      serialCode: u.serialCode,
      manufacturerSerial: u.manufacturerSerial,
      status: u.status,
      isSellable: u.isSellable,
      transferCount: u.transferCount,
      receivedAt: u.receivedAt,
      lastMovedAt: u.lastMovedAt,
      productItem: u.productItem,
      location: u.location,
      storageNode: u.storageNode,
      lot: {
        id: u.lot.id,
        receivedAt: u.lot.receivedAt,
        sourceType: u.lot.sourceType,
        supplierName: u.lot.supplier?.supplierName ?? null,
        orderItemId: u.lot.orderItemId,
      },
      order: u.orderItem?.order ?? null,
      lastEvent: last,
    };
  }

  async findAll(tenantId: string, q: QueryStockUnitsDto) {
    const base: Prisma.StockUnitWhereInput = {
      tenantId,
      ...(q.productItemId ? { productItemId: q.productItemId } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.storageNodeId ? { storageNodeId: q.storageNodeId } : {}),
      ...(q.movementId
        ? {
            OR: [
              {
                events: {
                  some: {
                    referenceType: 'STOCK_MOVEMENT',
                    referenceId: q.movementId,
                  },
                },
              },
              {
                movementItems: { some: { item: { requestId: q.movementId } } },
              },
            ],
          }
        : {}),
      ...(q.q
        ? {
            AND: [
              {
                OR: [
                  { serialCode: { contains: q.q, mode: 'insensitive' } },
                  {
                    manufacturerSerial: { contains: q.q, mode: 'insensitive' },
                  },
                ],
              },
            ],
          }
        : {}),
    };
    const statuses = q.status
      ? q.status
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => s in UnitStatus)
      : [];
    const where: Prisma.StockUnitWhereInput = {
      ...base,
      ...(statuses.length ? { status: { in: statuses } } : {}),
    };

    const [rows, total, groups] = await Promise.all([
      this.prisma.stockUnit.findMany({
        where,
        include: UNIT_LIST_INCLUDE,
        orderBy: [{ unitNo: 'asc' }, { id: 'asc' }],
        skip: skipFor(q.page, q.limit),
        take: q.limit,
      }),
      this.prisma.stockUnit.count({ where }),
      // Tóm tắt theo trạng thái bỏ qua bộ lọc status để tab nào cũng có số
      this.prisma.stockUnit.groupBy({
        by: ['status'],
        where: base,
        _count: { _all: true },
      }),
    ]);
    const byStatus: Record<string, number> = {};
    for (const g of groups) byStatus[g.status] = g._count._all;
    return {
      ...paginate(
        rows.map((r) => this.toListItem(r)),
        total,
        q.page,
        q.limit,
      ),
      summary: { byStatus },
    };
  }

  findOne(tenantId: string, id: string) {
    return this.detail(tenantId, { id });
  }

  findBySerial(tenantId: string, serial: string) {
    return this.detail(tenantId, { serialCode: serial.trim() });
  }

  private async detail(
    tenantId: string,
    key: { id: string } | { serialCode: string },
  ) {
    const unit = await this.prisma.stockUnit.findFirst({
      where: { tenantId, ...key },
      include: UNIT_LIST_INCLUDE,
    });
    if (!unit) {
      throw new NotFoundException({
        code: ErrorCode.STOCK_UNIT_NOT_FOUND,
        message: 'Stock unit not found',
      });
    }
    const events = await this.prisma.stockUnitEvent.findMany({
      where: { unitId: unit.id, tenantId },
      include: EVENT_INCLUDE,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const codes = await this.referenceCodes(tenantId, events);
    return {
      ...this.toListItem(unit),
      events: events.map((e) => ({
        id: e.id,
        type: e.type,
        createdAt: e.createdAt,
        actor: e.actor ? { id: e.actor.id, name: personName(e.actor) } : null,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        fromLocation: e.fromLocation,
        toLocation: e.toLocation,
        fromStorageNode: e.fromStorageNode,
        toStorageNode: e.toStorageNode,
        referenceType: e.referenceType,
        referenceId: e.referenceId,
        referenceCode:
          e.referenceType && e.referenceId
            ? (codes.get(`${e.referenceType}:${e.referenceId}`) ?? null)
            : null,
        autoAssigned: e.autoAssigned,
        note: e.note,
      })),
      path: buildUnitPath(events),
    };
  }

  /** Tra mã hiển thị của chứng từ: mã đơn, mã đơn hoàn, mã YCSX, phiếu kho (#6 ký tự cuối của id). */
  private async referenceCodes(
    tenantId: string,
    events: readonly {
      referenceType: string | null;
      referenceId: string | null;
    }[],
  ): Promise<Map<string, string>> {
    const ids = (type: string) => [
      ...new Set(
        events
          .filter((e) => e.referenceType === type && e.referenceId)
          .map((e) => e.referenceId as string),
      ),
    ];
    const out = new Map<string, string>();
    const [orders, returns, requests] = await Promise.all([
      this.prisma.order.findMany({
        where: { tenantId, id: { in: ids('ORDER') } },
        select: { id: true, code: true },
      }),
      this.prisma.orderReturn.findMany({
        where: { tenantId, id: { in: ids('ORDER_RETURN') } },
        select: { id: true, code: true },
      }),
      this.prisma.productionRequest.findMany({
        where: { tenantId, id: { in: ids('PRODUCTION_REQUEST') } },
        select: { id: true, code: true },
      }),
    ]);
    for (const o of orders) out.set(`ORDER:${o.id}`, o.code);
    for (const r of returns) out.set(`ORDER_RETURN:${r.id}`, r.code);
    for (const r of requests) out.set(`PRODUCTION_REQUEST:${r.id}`, r.code);
    for (const id of ids('STOCK_MOVEMENT')) {
      out.set(`STOCK_MOVEMENT:${id}`, `#${id.slice(-6).toUpperCase()}`);
    }
    return out;
  }

  /** Bật / tắt theo dõi từng chiếc; bật thì sinh chiếc đầu kỳ cho mọi lô còn hàng. */
  async setTracking(
    tenantId: string,
    actorId: string,
    productItemId: string,
    mode: TrackingMode,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        // Khoá dòng SKU để hai lần bật cùng lúc không sinh trùng
        await tx.$queryRaw`SELECT id FROM product_items WHERE id = ${productItemId} AND tenant_id = ${tenantId} FOR UPDATE`;
        const item = await tx.productItem.findFirst({
          where: { id: productItemId, tenantId },
          select: {
            id: true,
            sku: true,
            productCode: true,
            itemType: true,
            trackingMode: true,
          },
        });
        if (!item) {
          throw new NotFoundException({
            code: ErrorCode.PRODUCT_ITEM_NOT_FOUND,
            message: 'Product item not found',
          });
        }
        const sku = item.sku?.trim() || item.productCode;
        const result = (createdUnits: number) => ({
          productItemId,
          sku,
          trackingMode: mode,
          createdUnits,
        });

        if (mode === TrackingMode.NONE) {
          if (item.trackingMode === TrackingMode.NONE) return result(0);
          const active = await tx.stockUnit.count({
            where: {
              tenantId,
              productItemId,
              status: { in: [...ACTIVE_UNIT_STATUSES] },
            },
          });
          if (active > 0) {
            throw new ConflictException({
              code: ErrorCode.STOCK_UNIT_TRACKING_IN_USE,
              message: `${active} units are still active`,
            });
          }
          await tx.productItem.update({
            where: { id: productItemId },
            data: { trackingMode: TrackingMode.NONE },
          });
          return result(0);
        }

        if (item.itemType !== ProductItemType.PRODUCT) {
          throw new ConflictException({
            code: ErrorCode.STOCK_UNIT_TRACKING_UNSUPPORTED,
            message: 'Only PRODUCT items can be tracked per unit',
          });
        }
        if (item.trackingMode === TrackingMode.SERIAL) return result(0);

        // Khoá các lô còn hàng, rồi so với số chiếc IN_STOCK / PACKED đã có (bật lại sau khi tắt)
        await tx.$queryRaw`SELECT id FROM inventory_lots WHERE tenant_id = ${tenantId} AND product_item_id = ${productItemId} AND remaining_quantity > 0 FOR UPDATE`;
        const lots = await tx.inventoryLot.findMany({
          where: { tenantId, productItemId, remainingQuantity: { gt: 0 } },
          orderBy: [{ receivedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            locationId: true,
            isSellable: true,
            remainingQuantity: true,
            receivedAt: true,
          },
        });
        const existing = await tx.stockUnit.groupBy({
          by: ['lotId'],
          where: {
            tenantId,
            productItemId,
            status: { in: [UnitStatus.IN_STOCK, UnitStatus.PACKED] },
          },
          _count: { _all: true },
        });
        const have = new Map(existing.map((g) => [g.lotId, g._count._all]));
        const plan = lots
          .map((l) => ({
            lot: l,
            need: l.remainingQuantity - (have.get(l.id) ?? 0),
          }))
          .filter((p) => p.need > 0);
        const total = plan.reduce((s, p) => s + p.need, 0);
        if (total > MAX_OPENING_UNITS) {
          throw new ConflictException({
            code: ErrorCode.STOCK_UNIT_OPENING_TOO_LARGE,
            message: `Opening would create ${total} units (max ${MAX_OPENING_UNITS})`,
          });
        }
        for (const { lot, need } of plan) {
          await this.ledger.mint(tx, {
            tenantId,
            productItemId,
            lotId: lot.id,
            locationId: lot.locationId,
            quantity: need,
            isSellable: lot.isSellable,
            type: UnitEventType.OPENING,
            ref: { type: 'INVENTORY', id: productItemId },
            actorId,
            autoAssigned: true,
            receivedAt: lot.receivedAt,
          });
        }
        await tx.productItem.update({
          where: { id: productItemId },
          data: { trackingMode: TrackingMode.SERIAL },
        });
        return result(total);
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }
}
