import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '../../../generated/prisma/client';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  UnitEventType,
  UnitStatus,
  TrackingMode,
} from '../../common/constants/stock-unit';
import { PrismaService } from '../../prisma/prisma.service';
import type { LotSlice, LotTrace } from '../inventories/lot-allocation';
import { allocateSerials, assertSerialsFree } from './serial-code';
import {
  groupPinnedLots,
  mapByTrace,
  orderForAutoPick,
  validateSerialBatch,
} from './unit-allocation';

type Tx = Prisma.TransactionClient;

/** Nguồn chiếc khi rút: hàng bán được trên kệ, hàng hỏng, hoặc hàng đã đóng gói cho đơn. */
export type TakePool = 'SHELF' | 'DAMAGED' | 'PACKED';

/** Chứng từ gây ra sự kiện (cùng bộ giá trị với InventoryTransaction.referenceType). */
export interface UnitRef {
  type: string;
  id: string;
}

export interface TakeUnitsArgs {
  tenantId: string;
  productItemId: string;
  locationId: string;
  quantity: number;
  /** Serial đã quét; thiếu thì hệ thống tự chọn phần còn lại. */
  serials?: readonly string[];
  pool: TakePool;
  orderItemId?: string | null;
  /** Chỉ lấy lô của đúng dòng đơn này (giống `exactly` của drawLots). */
  exactOrderItem?: boolean;
  /** Tên dòng để đưa vào thông báo lỗi. */
  label?: string;
  /**
   * Serial đã quét cho dòng khác chưa rút (cùng đơn, cùng SKU): phần tự chọn bỏ qua chúng, kẻo lấy mất chiếc của
   * dòng sau. Không kiểm gì thêm - serial lạ chỉ đơn giản không khớp chiếc nào.
   */
  reservedSerials?: readonly string[];
}

export interface PickedUnit {
  id: string;
  unitNo: number;
  serialCode: string;
  lotId: string;
  locationId: string | null;
  storageNodeId: string | null;
  /** false = hệ thống tự chọn, không ai quét. */
  scanned: boolean;
}

export interface UnitPick {
  tenantId: string;
  productItemId: string;
  locationId: string;
  /** Trạng thái chung của các chiếc lúc rút. */
  fromStatus: UnitStatus;
  units: PickedUnit[];
  /** Gom theo lô, tổng đúng bằng quantity; truyền thẳng vào `pinnedLots` của InventoryService. */
  pinnedLots: LotSlice[];
}

export interface LeaveOptions {
  type: UnitEventType;
  toStatus: UnitStatus;
  /** Đặt `orderItemId` của chiếc (vd. SOLD cho dòng đơn); bỏ trống thì giữ nguyên. */
  orderItemId?: string | null;
  ref: UnitRef;
  actorId?: string | null;
  note?: string;
}

export interface RestoreArgs {
  tenantId: string;
  productItemId: string;
  /** Chiếc ứng viên: IN_TRANSIT của phiếu hoặc SOLD của dòng đơn. */
  candidates: readonly { id: string }[];
  trace: LotTrace;
  toLocationId: string;
  isSellable: boolean;
  type: UnitEventType;
  /** true: tăng `transferCount` (chỉ TRANSFER_IN). */
  countTransfer?: boolean;
  ref: UnitRef;
  actorId?: string | null;
  note?: string;
}

export interface SplitOptions {
  isSellable: boolean;
  type: UnitEventType;
  /** Trạng thái mới; bỏ trống thì giữ nguyên. */
  toStatus?: UnitStatus;
  ref: UnitRef;
  actorId?: string | null;
  note?: string;
}

export interface MintArgs {
  tenantId: string;
  productItemId: string;
  lotId: string;
  locationId: string;
  quantity: number;
  isSellable: boolean;
  type: UnitEventType;
  ref: UnitRef;
  actorId?: string | null;
  /** true: hệ thống tự sinh, không ai quét (đặt cờ trên sự kiện). */
  autoAssigned: boolean;
  /** true: chiếc sinh ra đã tính một lần TRANSFER_IN. */
  countTransfer?: boolean;
  /** Serial hãng đã chuẩn hoá (`parseManufacturerSerials`) cho các chiếc đầu; chiếc còn lại tự sinh mã. */
  manufacturerSerials?: readonly string[];
  /** Ngày nhập của lô; bỏ trống thì đọc từ lô. */
  receivedAt?: Date;
  note?: string;
}

interface UnitRow {
  id: string;
  unit_no: number;
  serial_code: string;
  product_item_id: string;
  lot_id: string;
  location_id: string | null;
  storage_node_id: string | null;
  status: string;
  order_item_id: string | null;
  received_at: Date;
  lot_order_item_id: string | null;
  is_sellable: boolean;
}

interface EventRow {
  unitId: string;
  type: UnitEventType;
  fromStatus: string | null;
  toStatus: string;
  fromLocationId?: string | null;
  toLocationId?: string | null;
  fromStorageNodeId?: string | null;
  toStorageNodeId?: string | null;
  fromLotId?: string | null;
  toLotId?: string | null;
  orderItemId?: string | null;
  autoAssigned: boolean;
}

const RESTORABLE_STATUSES: readonly string[] = [
  UnitStatus.IN_TRANSIT,
  UnitStatus.SOLD,
  UnitStatus.RETURNED,
];

const POOL_STATUS: Record<TakePool, UnitStatus> = {
  SHELF: UnitStatus.IN_STOCK,
  DAMAGED: UnitStatus.IN_STOCK,
  PACKED: UnitStatus.PACKED,
};

const UNIT_SELECT = Prisma.sql`
  u.id, u.unit_no, u.serial_code, u.product_item_id, u.lot_id, u.location_id,
  u.storage_node_id, u.status, u.order_item_id,
  l.received_at, l.order_item_id AS lot_order_item_id, l.is_sellable`;

/** Sổ từng chiếc: mọi hàm chạy trong transaction của caller, chỉ phụ thuộc PrismaService. */
@Injectable()
export class StockUnitLedger {
  // Giữ để module inject được; mọi hàm dùng `tx` của caller.
  constructor(private readonly prisma: PrismaService) {}

  /** Trong các SKU đã cho, những SKU đang theo dõi từng chiếc (SERIAL). */
  async serialItemIds(
    tx: Tx,
    tenantId: string,
    productItemIds: readonly string[],
  ): Promise<Set<string>> {
    if (productItemIds.length === 0) return new Set();
    const rows = await tx.productItem.findMany({
      where: {
        tenantId,
        id: { in: [...new Set(productItemIds)] },
        trackingMode: TrackingMode.SERIAL,
      },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** Chọn đúng `quantity` chiếc: serial đã quét (kiểm hợp lệ), phần còn lại tự chọn FIFO và khoá dòng. */
  async takeUnits(tx: Tx, args: TakeUnitsArgs): Promise<UnitPick> {
    const { tenantId, productItemId, locationId, quantity, pool } = args;
    const label = args.label ?? productItemId;
    const serials = (args.serials ?? []).map((s) => s.trim()).filter(Boolean);
    const fromStatus = POOL_STATUS[pool];
    const sellable = pool !== 'DAMAGED';
    const exact = !!args.exactOrderItem;
    const orderItemId = args.orderItemId ?? null;

    const batchError = validateSerialBatch(serials, quantity);
    if (batchError) {
      throw new BadRequestException({
        code: batchError.code,
        message:
          batchError.code === ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST
            ? `Duplicate serials for ${label}: ${batchError.duplicates.join(', ')}`
            : `More than ${batchError.max} serials for ${label}`,
      });
    }

    // Lô may riêng chỉ dùng cho đúng dòng đơn; hàng hỏng và hàng đã đóng gói không lọc theo lô.
    const lotFilter = (): Prisma.Sql => {
      if (pool !== 'SHELF') return Prisma.empty;
      return exact
        ? Prisma.sql`AND l.order_item_id IS NOT DISTINCT FROM ${orderItemId}::text`
        : Prisma.sql`AND (l.order_item_id IS NULL OR l.order_item_id = ${orderItemId}::text)`;
    };

    const chosen: PickedUnit[] = [];
    const taken = new Set<string>();

    if (serials.length > 0) {
      const rows = await tx.$queryRaw<UnitRow[]>(Prisma.sql`
        SELECT ${UNIT_SELECT}
        FROM stock_units u JOIN inventory_lots l ON l.id = u.lot_id
        WHERE u.tenant_id = ${tenantId}
          AND u.serial_code IN (${Prisma.join(serials)})
        FOR UPDATE OF u`);
      const bySerial = new Map(rows.map((r) => [r.serial_code, r]));
      for (const code of serials) {
        const row = bySerial.get(code);
        if (!row) {
          throw new NotFoundException({
            code: ErrorCode.STOCK_UNIT_NOT_FOUND,
            message: `Serial ${code} not found`,
          });
        }
        if (row.product_item_id !== productItemId) {
          throw new BadRequestException({
            code: ErrorCode.STOCK_UNIT_WRONG_ITEM,
            message: `Serial ${code} does not belong to ${label}`,
          });
        }
        const lotOk = this.lotRuleOk(row, pool, exact, orderItemId);
        const packedOk =
          pool !== 'PACKED' ||
          orderItemId === null ||
          row.order_item_id === orderItemId;
        if (
          row.status !== fromStatus ||
          row.location_id !== locationId ||
          row.is_sellable !== sellable ||
          !lotOk ||
          !packedOk
        ) {
          throw new ConflictException({
            code: ErrorCode.STOCK_UNIT_NOT_AVAILABLE,
            message: `Serial ${code} is not available (${row.status}) for ${label}`,
          });
        }
        chosen.push(this.toPicked(row, true));
        taken.add(row.id);
      }
    }

    const need = quantity - chosen.length;
    if (need > 0) {
      const exclude =
        taken.size > 0
          ? Prisma.sql`AND u.id NOT IN (${Prisma.join([...taken])})`
          : Prisma.empty;
      const reserved = (args.reservedSerials ?? []).filter(
        (code) => !serials.includes(code),
      );
      const excludeReserved =
        reserved.length > 0
          ? Prisma.sql`AND u.serial_code NOT IN (${Prisma.join(reserved)})`
          : Prisma.empty;
      const packedFilter =
        pool === 'PACKED' && orderItemId
          ? Prisma.sql`AND u.order_item_id = ${orderItemId}`
          : Prisma.empty;
      // Lô may riêng của dòng đơn đi trước, rồi lô dùng chung theo ngày nhập (khớp orderForAutoPick).
      const ownFirst = pool === 'SHELF' && !exact && orderItemId !== null;
      const orderBy = ownFirst
        ? Prisma.sql`ORDER BY
            CASE WHEN l.order_item_id = ${orderItemId}::text THEN 0 ELSE 1 END,
            CASE WHEN l.order_item_id IS NOT NULL THEN NULL ELSE l.received_at END,
            l.id, u.unit_no`
        : Prisma.sql`ORDER BY l.received_at, l.id, u.unit_no`;
      const rows = await tx.$queryRaw<UnitRow[]>(Prisma.sql`
        SELECT ${UNIT_SELECT}
        FROM stock_units u JOIN inventory_lots l ON l.id = u.lot_id
        WHERE u.tenant_id = ${tenantId}
          AND u.product_item_id = ${productItemId}
          AND u.location_id = ${locationId}
          AND u.status = ${fromStatus}
          AND l.is_sellable = ${sellable}
          ${lotFilter()} ${packedFilter} ${exclude} ${excludeReserved}
        ${orderBy}
        LIMIT ${need}
        FOR UPDATE OF u`);
      // Lô may riêng của dòng khác không lọt vào đây; hàng hỏng / lô đúng dòng coi như lô dùng chung.
      const ordered = orderForAutoPick(
        rows.map((r) => ({
          row: r,
          id: r.id,
          unitNo: r.unit_no,
          lotId: r.lot_id,
          lotReceivedAt: r.received_at,
          lotOrderItemId:
            pool !== 'SHELF' || exact ? null : r.lot_order_item_id,
        })),
        exact ? null : orderItemId,
      );
      for (const o of ordered) chosen.push(this.toPicked(o.row, false));
    }

    if (chosen.length !== quantity) {
      throw new ConflictException({
        code: ErrorCode.STOCK_UNIT_STATE_CONFLICT,
        message: `Only ${chosen.length}/${quantity} units of ${label} are available`,
      });
    }

    return {
      tenantId,
      productItemId,
      locationId,
      fromStatus,
      units: chosen,
      pinnedLots: groupPinnedLots(chosen),
    };
  }

  /** Chiếc rời nơi đang ở (xuất chuyển kho, bán, thất lạc, huỷ hỏng): xoá nơi và ô, ghi ô cũ vào sự kiện. */
  async leave(tx: Tx, pick: UnitPick, opts: LeaveOptions): Promise<void> {
    if (pick.units.length === 0) return;
    const now = new Date();
    await this.transition(tx, pick, pick.fromStatus, {
      status: opts.toStatus,
      locationId: null,
      storageNodeId: null,
      lastMovedAt: now,
      ...(opts.orderItemId !== undefined
        ? { orderItemId: opts.orderItemId }
        : {}),
    });
    await this.writeEvents(
      tx,
      pick.tenantId,
      opts,
      pick.units.map((u) => ({
        unitId: u.id,
        type: opts.type,
        fromStatus: pick.fromStatus,
        toStatus: opts.toStatus,
        fromLocationId: u.locationId,
        fromStorageNodeId: u.storageNodeId,
        fromLotId: u.lotId,
        toLotId: u.lotId,
        orderItemId: opts.orderItemId ?? null,
        autoAssigned: !u.scanned,
      })),
    );
  }

  /** IN_STOCK -> PACKED cho dòng đơn: giữ nơi, bỏ ô. */
  async pack(
    tx: Tx,
    pick: UnitPick,
    orderItemId: string,
    opts: { ref: UnitRef; actorId?: string | null; note?: string },
  ): Promise<void> {
    if (pick.units.length === 0) return;
    await this.transition(tx, pick, UnitStatus.IN_STOCK, {
      status: UnitStatus.PACKED,
      storageNodeId: null,
      orderItemId,
      lastMovedAt: new Date(),
    });
    await this.writeEvents(
      tx,
      pick.tenantId,
      opts,
      pick.units.map((u) => ({
        unitId: u.id,
        type: UnitEventType.PACK,
        fromStatus: UnitStatus.IN_STOCK,
        toStatus: UnitStatus.PACKED,
        fromLocationId: u.locationId,
        toLocationId: u.locationId,
        fromStorageNodeId: u.storageNodeId,
        fromLotId: u.lotId,
        toLotId: u.lotId,
        orderItemId,
        autoAssigned: !u.scanned,
      })),
    );
  }

  /** PACKED -> IN_STOCK cho mọi chiếc đã đóng gói của dòng đơn tại nơi này (huỷ đơn); trả số chiếc. */
  async unpack(
    tx: Tx,
    args: {
      tenantId: string;
      orderItemId: string;
      locationId: string;
      ref?: UnitRef;
      actorId?: string | null;
      note?: string;
    },
  ): Promise<number> {
    const rows = await tx.$queryRaw<{ id: string; lot_id: string }[]>`
      SELECT id, lot_id FROM stock_units
      WHERE tenant_id = ${args.tenantId}
        AND order_item_id = ${args.orderItemId}
        AND location_id = ${args.locationId}
        AND status = ${UnitStatus.PACKED}
      FOR UPDATE`;
    if (rows.length === 0) return 0;
    const res = await tx.stockUnit.updateMany({
      where: {
        id: { in: rows.map((r) => r.id) },
        tenantId: args.tenantId,
        status: UnitStatus.PACKED,
      },
      data: {
        status: UnitStatus.IN_STOCK,
        orderItemId: null,
        lastMovedAt: new Date(),
      },
    });
    if (res.count !== rows.length) this.stateConflict('unpack');
    await this.writeEvents(
      tx,
      args.tenantId,
      { ref: args.ref, actorId: args.actorId, note: args.note },
      rows.map((r) => ({
        unitId: r.id,
        type: UnitEventType.UNPACK,
        fromStatus: UnitStatus.PACKED,
        toStatus: UnitStatus.IN_STOCK,
        fromLocationId: args.locationId,
        toLocationId: args.locationId,
        fromLotId: r.lot_id,
        toLotId: r.lot_id,
        orderItemId: args.orderItemId,
        autoAssigned: false,
      })),
    );
    return rows.length;
  }

  /** Chiếc quay về kho theo vết lô của returnDrawn; phần trace thiếu chiếc thì sinh chiếc mới (autoAssigned). */
  async restore(
    tx: Tx,
    args: RestoreArgs,
  ): Promise<{ restored: number; minted: number }> {
    const ids = args.candidates.map((c) => c.id);
    const units = ids.length
      ? await tx.stockUnit.findMany({
          where: { id: { in: ids }, tenantId: args.tenantId },
          select: {
            id: true,
            lotId: true,
            status: true,
            locationId: true,
            storageNodeId: true,
            orderItemId: true,
          },
        })
      : [];
    if (units.length !== ids.length) this.stateConflict('restore candidates');
    for (const u of units) {
      if (!RESTORABLE_STATUSES.includes(u.status)) {
        throw new ConflictException({
          code: ErrorCode.STOCK_UNIT_NOT_AVAILABLE,
          message: `Unit ${u.id} is ${u.status} and cannot be restored`,
        });
      }
    }

    const { assignments, mint, unmatched } = mapByTrace(units, args.trace);
    if (unmatched.length > 0) this.stateConflict('restore trace');

    const byId = new Map(units.map((u) => [u.id, u]));
    const groups = new Map<
      string,
      { toLotId: string; status: string; ids: string[] }
    >();
    for (const a of assignments) {
      const status = byId.get(a.unitId)!.status;
      const key = `${a.toLotId}|${status}`;
      const g = groups.get(key) ?? { toLotId: a.toLotId, status, ids: [] };
      g.ids.push(a.unitId);
      groups.set(key, g);
    }
    const now = new Date();
    for (const g of groups.values()) {
      const res = await tx.stockUnit.updateMany({
        where: {
          id: { in: g.ids },
          tenantId: args.tenantId,
          status: g.status,
        },
        data: {
          status: UnitStatus.IN_STOCK,
          lotId: g.toLotId,
          locationId: args.toLocationId,
          storageNodeId: null,
          isSellable: args.isSellable,
          orderItemId: null,
          lastMovedAt: now,
          ...(args.countTransfer ? { transferCount: { increment: 1 } } : {}),
        },
      });
      if (res.count !== g.ids.length) this.stateConflict('restore');
    }

    const lotOf = new Map(assignments.map((a) => [a.unitId, a.toLotId]));
    await this.writeEvents(
      tx,
      args.tenantId,
      args,
      assignments.map((a) => {
        const u = byId.get(a.unitId)!;
        return {
          unitId: u.id,
          type: args.type,
          fromStatus: u.status,
          toStatus: UnitStatus.IN_STOCK,
          fromLocationId: u.locationId,
          toLocationId: args.toLocationId,
          fromStorageNodeId: u.storageNodeId,
          fromLotId: u.lotId,
          toLotId: lotOf.get(u.id) ?? u.lotId,
          orderItemId: u.orderItemId,
          autoAssigned: false,
        };
      }),
    );

    let minted = 0;
    for (const m of mint) {
      await this.mint(tx, {
        tenantId: args.tenantId,
        productItemId: args.productItemId,
        lotId: m.lotId,
        locationId: args.toLocationId,
        quantity: m.quantity,
        isSellable: args.isSellable,
        type: args.type,
        ref: args.ref,
        actorId: args.actorId,
        autoAssigned: true,
        countTransfer: args.countTransfer,
        note: args.note,
      });
      minted += m.quantity;
    }
    return { restored: assignments.length, minted };
  }

  /** Hàng hỏng / sửa xong: chiếc đổi sang lô con theo vết lô, giữ nguyên ô. */
  async split(
    tx: Tx,
    pick: UnitPick,
    trace: LotTrace,
    opts: SplitOptions,
  ): Promise<void> {
    if (pick.units.length === 0) return;
    const { assignments, mint, unmatched } = mapByTrace(pick.units, trace);
    if (unmatched.length > 0 || mint.length > 0) this.stateConflict('split');

    const toStatus = opts.toStatus ?? pick.fromStatus;
    const groups = new Map<string, string[]>();
    for (const a of assignments) {
      groups.set(a.toLotId, [...(groups.get(a.toLotId) ?? []), a.unitId]);
    }
    const now = new Date();
    for (const [toLotId, ids] of groups) {
      const res = await tx.stockUnit.updateMany({
        where: {
          id: { in: ids },
          tenantId: pick.tenantId,
          status: pick.fromStatus,
        },
        data: {
          lotId: toLotId,
          isSellable: opts.isSellable,
          status: toStatus,
          lastMovedAt: now,
        },
      });
      if (res.count !== ids.length) this.stateConflict('split');
    }
    const byId = new Map(pick.units.map((u) => [u.id, u]));
    await this.writeEvents(
      tx,
      pick.tenantId,
      opts,
      assignments.map((a) => {
        const u = byId.get(a.unitId)!;
        return {
          unitId: u.id,
          type: opts.type,
          fromStatus: pick.fromStatus,
          toStatus,
          fromLocationId: u.locationId,
          toLocationId: u.locationId,
          fromStorageNodeId: u.storageNodeId,
          toStorageNodeId: u.storageNodeId,
          fromLotId: u.lotId,
          toLotId: a.toLotId,
          autoAssigned: !u.scanned,
        };
      }),
    );
  }

  /** Sinh `quantity` chiếc IN_STOCK mới vào lô (nhập kho, đầu kỳ, kiểm kê thừa, hàng đi trước khi bật SERIAL). */
  async mint(tx: Tx, args: MintArgs): Promise<{ unitIds: string[] }> {
    if (args.quantity <= 0) return { unitIds: [] };
    const receivedAt =
      args.receivedAt ??
      (
        await tx.inventoryLot.findUniqueOrThrow({
          where: { id: args.lotId },
          select: { receivedAt: true },
        })
      ).receivedAt;
    const given = args.manufacturerSerials ?? [];
    if (given.length > args.quantity) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_UNIT_COUNT_EXCEEDS,
        message: `${given.length} serials for ${args.quantity} units`,
        max: args.quantity,
      });
    }
    await assertSerialsFree(tx, args.tenantId, given);
    const serials = await allocateSerials(
      tx,
      args.productItemId,
      args.quantity,
      given,
    );
    const now = new Date();
    const ids = serials.map(() => randomUUID());
    await tx.stockUnit.createMany({
      data: serials.map((s, i) => ({
        id: ids[i],
        tenantId: args.tenantId,
        productItemId: args.productItemId,
        serialCode: s.serialCode,
        serialSource: s.serialSource,
        unitNo: s.unitNo,
        lotId: args.lotId,
        locationId: args.locationId,
        storageNodeId: null,
        status: UnitStatus.IN_STOCK,
        isSellable: args.isSellable,
        transferCount: args.countTransfer ? 1 : 0,
        receivedAt,
        lastMovedAt: now,
      })),
    });
    await this.writeEvents(
      tx,
      args.tenantId,
      args,
      ids.map((unitId, i) => ({
        unitId,
        type: args.type,
        fromStatus: null,
        toStatus: UnitStatus.IN_STOCK,
        toLocationId: args.locationId,
        toLotId: args.lotId,
        // Chiếc mang serial hãng là có người nhập hoặc quét mã.
        autoAssigned: args.autoAssigned && i >= given.length,
      })),
    );
    return { unitIds: ids };
  }

  /** Luật lô may riêng cho chiếc được quét, giống bộ lọc của drawLots. */
  private lotRuleOk(
    row: UnitRow,
    pool: TakePool,
    exact: boolean,
    orderItemId: string | null,
  ): boolean {
    if (pool !== 'SHELF') return true;
    if (exact) return row.lot_order_item_id === orderItemId;
    return (
      row.lot_order_item_id === null || row.lot_order_item_id === orderItemId
    );
  }

  private toPicked(row: UnitRow, scanned: boolean): PickedUnit {
    return {
      id: row.id,
      unitNo: row.unit_no,
      serialCode: row.serial_code,
      lotId: row.lot_id,
      locationId: row.location_id,
      storageNodeId: row.storage_node_id,
      scanned,
    };
  }

  /** updateMany có điều kiện trạng thái cũ; lệch số dòng nghĩa là có người đổi trước. */
  private async transition(
    tx: Tx,
    pick: UnitPick,
    fromStatus: UnitStatus,
    data: Prisma.StockUnitUpdateManyMutationInput &
      Prisma.StockUnitUncheckedUpdateManyInput,
  ): Promise<void> {
    const res = await tx.stockUnit.updateMany({
      where: {
        id: { in: pick.units.map((u) => u.id) },
        tenantId: pick.tenantId,
        status: fromStatus,
      },
      data,
    });
    if (res.count !== pick.units.length) this.stateConflict('transition');
  }

  private async writeEvents(
    tx: Tx,
    tenantId: string,
    common: { ref?: UnitRef; actorId?: string | null; note?: string },
    rows: EventRow[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await tx.stockUnitEvent.createMany({
      data: rows.map((r) => ({
        tenantId,
        unitId: r.unitId,
        type: r.type,
        fromStatus: r.fromStatus,
        toStatus: r.toStatus,
        fromLocationId: r.fromLocationId ?? null,
        toLocationId: r.toLocationId ?? null,
        fromStorageNodeId: r.fromStorageNodeId ?? null,
        toStorageNodeId: r.toStorageNodeId ?? null,
        fromLotId: r.fromLotId ?? null,
        toLotId: r.toLotId ?? null,
        referenceType: common.ref?.type ?? null,
        referenceId: common.ref?.id ?? null,
        orderItemId: r.orderItemId ?? null,
        autoAssigned: r.autoAssigned,
        note: common.note ?? null,
        actorId: common.actorId ?? null,
      })),
    });
  }

  private stateConflict(what: string): never {
    throw new ConflictException({
      code: ErrorCode.STOCK_UNIT_STATE_CONFLICT,
      message: `Unit state changed concurrently (${what})`,
    });
  }
}
