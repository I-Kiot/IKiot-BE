import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  ACTIVE_UNIT_STATUSES,
  TrackingMode,
  SerialSource,
  UnitEventType,
  UnitStatus,
} from '../../common/constants/stock-unit';
import { ProductItemType } from '../../common/constants/product-status';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  StorageNodeType,
  STOCK_HOLDING_TYPES,
} from '../../common/constants/storage-node';
import type { AuthUser } from '../../common/types/auth-user.type';
import { canActAt } from '../../common/utils/location-access';
import { paginate, skipFor } from '../../common/utils/pagination';
import { personName } from '../../common/utils/user-profile';
import { PrismaService } from '../../prisma/prisma.service';
import { assertActiveNodeTree } from '../warehouse-layouts/storage-node-guards';
import { CorrectSerialDto } from './dto/correct-serial.dto';
import { MoveUnitsDto } from './dto/move-units.dto';
import { QueryStockUnitsDto } from './dto/query-stock-units.dto';
import { assertSerialsFree, parseManufacturerSerials } from './serial-code';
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
      serialSource: u.serialSource,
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
      ...(q.serialSource ? { serialSource: q.serialSource } : {}),
      ...(q.unplaced
        ? { storageNodeId: null, status: UnitStatus.IN_STOCK }
        : {}),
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
            AND: [{ serialCode: { contains: q.q, mode: 'insensitive' } }],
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

  /** Cất hàng / chuyển ô cho các chiếc IN_STOCK cùng một nơi; một transaction, khoá hàng chống tranh chấp. */
  async move(user: AuthUser, tenantId: string, dto: MoveUnitsDto) {
    const serials = dto.serials ?? [];
    const unitIds = dto.unitIds ?? [];
    if (serials.length + unitIds.length === 0) {
      throw new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Provide at least one serial or unit id',
      });
    }
    const dupes = [
      ...new Set([
        ...serials.filter((v, i) => serials.indexOf(v) !== i),
        ...unitIds.filter((v, i) => unitIds.indexOf(v) !== i),
      ]),
    ];
    if (dupes.length > 0) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
        message: `Duplicate units: ${dupes.join(', ')}`,
      });
    }
    const target = dto.toStorageNodeId ?? null;

    return this.prisma.$transaction(async (tx) => {
      // Khoá và đọc các chiếc theo serial / id
      const conds: Prisma.Sql[] = [];
      if (serials.length) {
        conds.push(Prisma.sql`u.serial_code IN (${Prisma.join(serials)})`);
      }
      if (unitIds.length) {
        conds.push(Prisma.sql`u.id IN (${Prisma.join(unitIds)})`);
      }
      const rows = await tx.$queryRaw<
        {
          id: string;
          serial_code: string;
          status: string;
          location_id: string | null;
          storage_node_id: string | null;
        }[]
      >(Prisma.sql`
        SELECT u.id, u.serial_code, u.status, u.location_id, u.storage_node_id
        FROM stock_units u
        WHERE u.tenant_id = ${tenantId} AND (${Prisma.join(conds, ' OR ')})
        ORDER BY u.id
        FOR UPDATE`);
      const known = new Set([
        ...rows.map((r) => r.serial_code),
        ...rows.map((r) => r.id),
      ]);
      const missing = [...serials, ...unitIds].filter((k) => !known.has(k));
      if (missing.length > 0) {
        throw new NotFoundException({
          code: ErrorCode.STOCK_UNIT_NOT_FOUND,
          message: `Stock unit not found: ${missing.join(', ')}`,
        });
      }
      // Một chiếc gửi cả bằng serial lẫn id thì coi là trùng
      if (rows.length !== serials.length + unitIds.length) {
        throw new BadRequestException({
          code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
          message: 'The same unit is given twice',
        });
      }
      const bad = rows.find(
        (r) => r.status !== UnitStatus.IN_STOCK || !r.location_id,
      );
      if (bad) {
        throw new ConflictException({
          code: ErrorCode.STOCK_UNIT_NOT_AVAILABLE,
          message: `Unit ${bad.serial_code} is ${bad.status} and cannot be placed`,
        });
      }
      const locationIds = new Set(rows.map((r) => r.location_id));
      if (locationIds.size !== 1) {
        throw new BadRequestException({
          code: ErrorCode.STORAGE_NODE_WRONG_LOCATION,
          message: 'All units must be at the same location',
        });
      }
      const locationId = rows[0].location_id as string;
      const location = await tx.location.findFirst({
        where: { id: locationId, tenantId },
        select: { id: true, type: true },
      });
      if (!location || !canActAt(user, location)) {
        throw new ForbiddenException({
          code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED,
          message: 'You cannot move units at this location',
        });
      }

      let toCode: string | null = null;
      if (target) {
        // Khoá ô đích để hai lần cất đồng thời không cùng qua kiểm sức chứa
        const nodes = await tx.$queryRaw<
          {
            id: string;
            code: string;
            type: string;
            status: string;
            location_id: string;
            capacity: number | null;
          }[]
        >(Prisma.sql`
          SELECT id, code, type, status, location_id, capacity
          FROM storage_nodes
          WHERE id = ${target} AND tenant_id = ${tenantId}`);
        const node = nodes[0];
        if (!node || node.status === 'DELETED') {
          throw new NotFoundException({
            code: ErrorCode.STORAGE_NODE_NOT_FOUND,
            message: 'Storage node not found',
          });
        }
        if (node.location_id !== locationId) {
          throw new BadRequestException({
            code: ErrorCode.STORAGE_NODE_WRONG_LOCATION,
            message: 'The storage node belongs to another location',
          });
        }
        if (!STOCK_HOLDING_TYPES.includes(node.type as StorageNodeType)) {
          throw new BadRequestException({
            code: ErrorCode.STORAGE_NODE_NOT_HOLDING,
            message: `A ${node.type} cannot hold units`,
          });
        }
        await assertActiveNodeTree(tx, tenantId, locationId, node.id);
        toCode = node.code;
        const incoming = rows.filter((r) => r.storage_node_id !== target);
        if (
          node.capacity !== null &&
          incoming.length > 0 &&
          !dto.allowOverCapacity
        ) {
          // Chiếc đang ở trong ô
          const current = await tx.stockUnit.count({
            where: {
              tenantId,
              storageNodeId: target,
              status: UnitStatus.IN_STOCK,
            },
          });
          // Hàng đã ghi sẵn ở «Hàng hay để ở đây» (không quét từng chiếc) cũng chiếm chỗ, cùng cách tính độ đầy của sơ đồ.
          // Ô đã bị khoá FOR UPDATE ở trên, và sửa / xoá ghi sẵn cũng khoá ô, nên số đọc ở đây không bị đổi giữa chừng.
          const declaredSum = await tx.skuPlacement.aggregate({
            where: { tenantId, storageNodeId: target },
            _sum: { quantity: true },
          });
          const declared = declaredSum._sum.quantity ?? 0;
          const used = current + declared;
          if (used + incoming.length > node.capacity) {
            throw new ConflictException({
              code: ErrorCode.STORAGE_NODE_FULL,
              message: `Storage node ${node.code} is full`,
              details: {
                capacity: node.capacity,
                current,
                declared,
                free: Math.max(0, node.capacity - used),
                requested: incoming.length,
              },
            });
          }
        }
      }

      const moving = rows.filter((r) => r.storage_node_id !== target);
      const now = new Date();
      // Gom theo ô cũ để updateMany có điều kiện trạng thái và ô cũ
      const res = await tx.stockUnit.updateMany({
        where: {
          tenantId,
          id: { in: moving.map((r) => r.id) },
          status: UnitStatus.IN_STOCK,
          locationId,
        },
        data: { storageNodeId: target, lastMovedAt: now },
      });
      if (res.count !== moving.length) {
        throw new ConflictException({
          code: ErrorCode.STOCK_UNIT_STATE_CONFLICT,
          message: 'Unit state changed concurrently (move)',
        });
      }
      if (moving.length > 0) {
        await tx.stockUnitEvent.createMany({
          data: moving.map((r) => ({
            tenantId,
            unitId: r.id,
            type: r.storage_node_id
              ? UnitEventType.MOVE_BIN
              : UnitEventType.PUTAWAY,
            fromStatus: UnitStatus.IN_STOCK,
            toStatus: UnitStatus.IN_STOCK,
            fromLocationId: locationId,
            toLocationId: locationId,
            fromStorageNodeId: r.storage_node_id,
            toStorageNodeId: target,
            autoAssigned: false,
            note: dto.note ?? null,
            actorId: user.userId,
          })),
        });
      }
      const units = await tx.stockUnit.findMany({
        where: { tenantId, id: { in: moving.map((r) => r.id) } },
        select: {
          id: true,
          serialCode: true,
          status: true,
          locationId: true,
          storageNode: { select: { id: true, code: true, name: true } },
        },
        orderBy: [{ unitNo: 'asc' }, { id: 'asc' }],
      });
      return { moved: moving.length, toCode, units };
    });
  }

  /** Trạng thái còn sửa được serial: chưa đóng gói, chưa rời kho, chưa bán (mã chưa đi vào đơn hay phiếu). */
  private static readonly SERIAL_EDITABLE_STATUSES: readonly string[] = [
    UnitStatus.IN_STOCK,
    UnitStatus.RETURNED,
  ];

  /**
   * Sửa serial hãng nhập sai. Chỉ mã `MANUFACTURER` (mã tự sinh gắn với SKU và số thứ tự nên không sửa),
   * chỉ khi chiếc còn trong kho và người sửa làm việc tại nơi đang giữ. Ghi một sự kiện SERIAL_CORRECTED
   * giữ mã cũ; nhãn QR cũ phải in lại.
   */
  async correctSerial(
    user: AuthUser,
    tenantId: string,
    id: string,
    dto: CorrectSerialDto,
  ) {
    const [serialCode] = parseManufacturerSerials([dto.serialCode]);
    if (!serialCode) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_UNIT_SERIAL_INVALID,
        message: 'The new serial is empty',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          serial_code: string;
          serial_source: string;
          status: string;
          location_id: string | null;
        }[]
      >(Prisma.sql`
        SELECT id, serial_code, serial_source, status, location_id
        FROM stock_units
        WHERE id = ${id} AND tenant_id = ${tenantId}
        FOR UPDATE`);
      const unit = rows[0];
      if (!unit) {
        throw new NotFoundException({
          code: ErrorCode.STOCK_UNIT_NOT_FOUND,
          message: 'Stock unit not found',
        });
      }
      if (unit.serial_source !== SerialSource.MANUFACTURER) {
        throw new ConflictException({
          code: ErrorCode.STOCK_UNIT_SERIAL_NOT_EDITABLE,
          message: `Unit ${unit.serial_code} has a generated code, which cannot be edited`,
        });
      }
      if (!StockUnitsService.SERIAL_EDITABLE_STATUSES.includes(unit.status)) {
        throw new ConflictException({
          code: ErrorCode.STOCK_UNIT_SERIAL_NOT_EDITABLE,
          message: `Unit ${unit.serial_code} is ${unit.status}; its serial can only change while it is IN_STOCK or RETURNED`,
        });
      }
      const location = unit.location_id
        ? await tx.location.findFirst({
            where: { id: unit.location_id, tenantId },
            select: { id: true, type: true },
          })
        : null;
      if (!canActAt(user, location)) {
        throw new ForbiddenException({
          code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED,
          message: 'You cannot edit units at this location',
        });
      }
      if (serialCode === unit.serial_code) {
        throw new BadRequestException({
          code: ErrorCode.VALIDATION_FAILED,
          message: 'The new serial is the same as the current one',
        });
      }
      // Đổi hoa/thường của chính mã này vẫn hợp lệ: chỉ chặn khi mã thuộc chiếc khác.
      if (serialCode.toLowerCase() !== unit.serial_code.toLowerCase()) {
        await assertSerialsFree(tx, tenantId, [serialCode]);
      }
      const updated = await tx.stockUnit.updateMany({
        where: {
          id,
          tenantId,
          serialSource: SerialSource.MANUFACTURER,
          status: unit.status,
        },
        data: { serialCode },
      });
      if (updated.count !== 1) {
        throw new ConflictException({
          code: ErrorCode.STOCK_UNIT_STATE_CONFLICT,
          message: 'Unit changed concurrently (serial)',
        });
      }
      await tx.stockUnitEvent.create({
        data: {
          tenantId,
          unitId: id,
          type: UnitEventType.SERIAL_CORRECTED,
          fromStatus: unit.status,
          toStatus: unit.status,
          fromLocationId: unit.location_id,
          toLocationId: unit.location_id,
          autoAssigned: false,
          note: `Sửa serial ${unit.serial_code} → ${serialCode}. Lý do: ${dto.reason}`,
          actorId: user.userId,
        },
      });
      return { id, serialCode, previousSerial: unit.serial_code };
    });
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
