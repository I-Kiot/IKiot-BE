import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  STOCK_HOLDING_TYPES,
  type StorageNodeType,
} from '../../common/constants/storage-node';
import { ErrorCode } from '../../common/errors/error-codes';
import type { AuthUser } from '../../common/types/auth-user.type';
import { canActAt } from '../../common/utils/location-access';
import { PrismaService } from '../../prisma/prisma.service';
import { UpsertPlacementDto } from './dto/placement.dto';

const DELETED = 'DELETED';

/** Thoát ký tự đại diện của LIKE (`\\`, `%`, `_`) để chữ tìm được hiểu nguyên văn. */
function escapeLike(text: string) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
/** Trần số kết quả mỗi loại (chiếc / nơi để hàng) của một lần tìm. */
const SEARCH_LIMIT = 200;

const NODE_SELECT = {
  id: true,
  parentId: true,
  type: true,
  code: true,
  name: true,
  status: true,
  posX: true,
  posY: true,
  posZ: true,
  width: true,
  depth: true,
  height: true,
  rotation: true,
  capacity: true,
  templateId: true,
  rackSpec: true,
  bayIndex: true,
  levelIndex: true,
  slotIndex: true,
  pickSequence: true,
} as const satisfies Prisma.StorageNodeSelect;

const UNIT_SELECT = {
  id: true,
  serialCode: true,
  manufacturerSerial: true,
  status: true,
  isSellable: true,
  transferCount: true,
  receivedAt: true,
  lastMovedAt: true,
  productItem: {
    select: { id: true, sku: true, productName: true, productCode: true },
  },
  location: { select: { id: true, name: true, type: true } },
  storageNode: { select: { id: true, code: true, name: true } },
} as const satisfies Prisma.StockUnitSelect;

const ITEM_SELECT = {
  id: true,
  sku: true,
  productCode: true,
  productName: true,
} as const;

/** Mã hiển thị của SKU: SKU, thiếu thì mã hàng. */
const skuOf = (i: { sku: string | null; productCode: string | null }) =>
  i.sku ?? i.productCode ?? '';

/** Độ đầy, tìm kiếm, nội dung ô và nơi để hàng khai báo (placement) của sơ đồ kho. */
@Injectable()
export class WarehouseOccupancyService {
  constructor(private readonly prisma: PrismaService) {}

  /** Độ đầy từng ô: chiếc IN_STOCK + số khai báo; ô chưa có hàng và không có sức chứa thì bỏ qua. */
  async occupancy(user: AuthUser, tenantId: string, locationId: string) {
    await this.assertLocation(user, tenantId, locationId);
    const [nodes, unitGroups, placements, unplacedUnits] = await Promise.all([
      this.prisma.storageNode.findMany({
        where: {
          tenantId,
          locationId,
          status: { not: DELETED },
          type: { in: [...STOCK_HOLDING_TYPES] },
        },
        select: { id: true, capacity: true },
      }),
      this.prisma.stockUnit.groupBy({
        by: ['storageNodeId', 'productItemId', 'isSellable'],
        where: {
          tenantId,
          locationId,
          status: 'IN_STOCK',
          storageNodeId: { not: null },
        },
        _count: { _all: true },
      }),
      this.prisma.skuPlacement.findMany({
        where: {
          tenantId,
          storageNode: { locationId, status: { not: DELETED } },
        },
        select: { storageNodeId: true, productItemId: true, quantity: true },
      }),
      this.prisma.stockUnit.count({
        where: {
          tenantId,
          locationId,
          status: 'IN_STOCK',
          storageNodeId: null,
        },
      }),
    ]);

    interface Acc {
      unitCount: number;
      damagedCount: number;
      placementQty: number;
      skus: Set<string>;
    }
    const acc = new Map<string, Acc>();
    const of = (id: string): Acc => {
      let a = acc.get(id);
      if (!a) {
        a = { unitCount: 0, damagedCount: 0, placementQty: 0, skus: new Set() };
        acc.set(id, a);
      }
      return a;
    };
    for (const g of unitGroups) {
      if (!g.storageNodeId) continue;
      const a = of(g.storageNodeId);
      a.unitCount += g._count._all;
      if (!g.isSellable) a.damagedCount += g._count._all;
      a.skus.add(g.productItemId);
    }
    for (const p of placements) {
      const a = of(p.storageNodeId);
      a.placementQty += p.quantity ?? 0;
      a.skus.add(p.productItemId);
    }

    const result = nodes
      .filter((n) => acc.has(n.id) || n.capacity !== null)
      .map((n) => {
        const a = acc.get(n.id);
        const unitCount = a?.unitCount ?? 0;
        const placementQty = a?.placementQty ?? 0;
        return {
          nodeId: n.id,
          unitCount,
          damagedCount: a?.damagedCount ?? 0,
          placementQty,
          skuCount: a?.skus.size ?? 0,
          capacity: n.capacity,
          fill:
            n.capacity && n.capacity > 0
              ? (unitCount + placementQty) / n.capacity
              : null,
        };
      });
    return { nodes: result, unplacedUnits };
  }

  /** Tìm theo serial (đầu mã, không phân biệt hoa thường) hoặc SKU / mã hàng / tên (chứa); trả ô đang chứa. */
  async search(
    user: AuthUser,
    tenantId: string,
    locationId: string,
    rawQuery: string,
  ) {
    await this.assertLocation(user, tenantId, locationId);
    const q = rawQuery.trim();
    if (!q) return { matches: [] };
    // Prisma không thoát % và _ trong contains / startsWith: gõ «%» khớp mọi hàng. Thoát để coi là chữ thường.
    const literal = escapeLike(q);
    const contains = { contains: literal, mode: 'insensitive' as const };
    const itemMatch: Prisma.ProductItemWhereInput = {
      OR: [
        { sku: contains },
        { productCode: contains },
        { productName: contains },
      ],
    };
    const [units, placements] = await Promise.all([
      this.prisma.stockUnit.findMany({
        where: {
          tenantId,
          locationId,
          status: 'IN_STOCK',
          storageNodeId: { not: null },
          OR: [
            { serialCode: { startsWith: literal, mode: 'insensitive' } },
            {
              manufacturerSerial: { startsWith: literal, mode: 'insensitive' },
            },
            { productItem: itemMatch },
          ],
        },
        select: {
          storageNodeId: true,
          serialCode: true,
          productItem: { select: ITEM_SELECT },
        },
        orderBy: [{ serialCode: 'asc' }],
        take: SEARCH_LIMIT,
      }),
      this.prisma.skuPlacement.findMany({
        where: {
          tenantId,
          storageNode: { locationId, status: { not: DELETED } },
          productItem: itemMatch,
        },
        select: {
          storageNodeId: true,
          quantity: true,
          productItem: { select: ITEM_SELECT },
        },
        take: SEARCH_LIMIT,
      }),
    ]);
    return {
      matches: [
        ...units.map((u) => ({
          nodeId: u.storageNodeId as string,
          kind: 'UNIT' as const,
          serialCode: u.serialCode,
          productItemId: u.productItem.id,
          sku: skuOf(u.productItem),
          productName: u.productItem.productName,
          quantity: 1,
        })),
        ...placements.map((p) => ({
          nodeId: p.storageNodeId,
          kind: 'PLACEMENT' as const,
          productItemId: p.productItem.id,
          sku: skuOf(p.productItem),
          productName: p.productItem.productName,
          quantity: p.quantity ?? 0,
        })),
      ],
    };
  }

  /** Nội dung một ô; kệ / tầng / khu thì gồm cả mọi ô con (chiếc IN_STOCK + placement). */
  async contents(user: AuthUser, tenantId: string, nodeId: string) {
    const node = await this.loadNode(user, tenantId, nodeId, true);
    const ids = await this.subtreeIds(tenantId, node.locationId, node.id);
    const [units, placements] = await Promise.all([
      this.prisma.stockUnit.findMany({
        where: {
          tenantId,
          status: 'IN_STOCK',
          storageNodeId: { in: ids },
        },
        select: UNIT_SELECT,
        orderBy: [{ serialCode: 'asc' }],
      }),
      this.prisma.skuPlacement.findMany({
        where: { tenantId, storageNodeId: { in: ids } },
        select: {
          productItemId: true,
          quantity: true,
          isDefault: true,
          productItem: { select: ITEM_SELECT },
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
    ]);
    const { locationId: _l, ...nodeDto } = node;
    void _l;
    return {
      node: nodeDto,
      units,
      placements: placements.map((p) => ({
        productItemId: p.productItemId,
        sku: skuOf(p.productItem),
        productName: p.productItem.productName,
        quantity: p.quantity,
        isDefault: p.isDefault,
      })),
    };
  }

  /** Khai báo (hoặc sửa) SKU để ở ô; isDefault = true thì bỏ mặc định của SKU đó ở ô khác cùng nơi. */
  async upsertPlacement(
    user: AuthUser,
    tenantId: string,
    nodeId: string,
    productItemId: string,
    dto: UpsertPlacementDto,
  ) {
    const node = await this.loadNode(user, tenantId, nodeId);
    this.assertHolding(node.type);
    const item = await this.prisma.productItem.findFirst({
      where: { id: productItemId, tenantId },
      select: ITEM_SELECT,
    });
    if (!item) {
      throw new NotFoundException({
        code: ErrorCode.PRODUCT_ITEM_NOT_FOUND,
        message: 'Product item not found',
      });
    }
    const placement = await this.prisma.$transaction(async (tx) => {
      // Ô ngừng dùng hoặc nằm dưới kệ / khu ngừng dùng không nhận thêm hàng.
      await this.assertActiveNodeTree(tx, tenantId, node.locationId, node.id);
      if (dto.isDefault === true) {
        await tx.skuPlacement.updateMany({
          where: {
            tenantId,
            productItemId,
            isDefault: true,
            storageNodeId: { not: nodeId },
            storageNode: { locationId: node.locationId },
          },
          data: { isDefault: false },
        });
      }
      const data: Prisma.SkuPlacementUncheckedUpdateInput = {};
      if (dto.quantity !== undefined) data.quantity = dto.quantity;
      if (dto.isDefault !== undefined) data.isDefault = dto.isDefault;
      return tx.skuPlacement.upsert({
        where: {
          storageNodeId_productItemId: { storageNodeId: nodeId, productItemId },
        },
        create: {
          tenantId,
          storageNodeId: nodeId,
          productItemId,
          quantity: dto.quantity ?? null,
          isDefault: dto.isDefault ?? false,
        },
        update: data,
        select: { quantity: true, isDefault: true },
      });
    });
    return {
      nodeId,
      productItemId,
      sku: skuOf(item),
      productName: item.productName,
      quantity: placement.quantity,
      isDefault: placement.isDefault,
    };
  }

  /** Xoá khai báo của SKU ở ô; chưa có thì 404. */
  async removePlacement(
    user: AuthUser,
    tenantId: string,
    nodeId: string,
    productItemId: string,
  ) {
    await this.loadNode(user, tenantId, nodeId);
    const { count } = await this.prisma.$transaction(async (tx) => {
      await this.lockNode(tx, nodeId);
      return tx.skuPlacement.deleteMany({
        where: { tenantId, storageNodeId: nodeId, productItemId },
      });
    });
    if (count === 0) {
      throw new NotFoundException({
        code: ErrorCode.STORAGE_NODE_NOT_FOUND,
        message: 'Placement not found',
      });
    }
    return { nodeId, productItemId };
  }

  /**
   * Khoá dòng ô (FOR UPDATE) trong transaction: cất hàng cũng khoá ô này trước khi kiểm sức chứa,
   * nên sửa / xoá «Hàng hay để ở đây» và cất hàng vào cùng ô chạy lần lượt, không đọc số ghi sẵn cũ.
   */
  private async lockNode(tx: Prisma.TransactionClient, nodeId: string) {
    await tx.$queryRaw`SELECT id FROM storage_nodes WHERE id = ${nodeId} FOR UPDATE`;
  }

  /** Không ghi được vào ô nếu chính nó hoặc một kệ / khu cha đã ngừng dùng. */
  private async assertActiveNodeTree(
    tx: Prisma.TransactionClient,
    tenantId: string,
    locationId: string,
    nodeId: string,
  ) {
    const rows = await tx.storageNode.findMany({
      where: { tenantId, locationId },
      select: { id: true, parentId: true, status: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const chain: string[] = [];
    const seen = new Set<string>();
    let current = byId.get(nodeId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      chain.push(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }

    const lockIds = [...chain].sort();
    await tx.$queryRaw`SELECT id FROM storage_nodes WHERE id = ANY(${lockIds}::text[]) ORDER BY id FOR UPDATE`;
    const locked = await tx.storageNode.findMany({
      where: { id: { in: chain }, tenantId, locationId },
      select: { status: true },
    });
    if (locked.some((row) => row.status !== 'ACTIVE')) {
      throw new ConflictException({
        code: ErrorCode.STORAGE_NODE_NOT_HOLDING,
        message: 'The storage node or one of its parents is not active',
      });
    }
  }

  /** Chỉ loại chứa hàng (BIN / FLOOR_ZONE / DISPLAY_ZONE) mới có nơi để hàng. */
  private assertHolding(type: string) {
    if (!STOCK_HOLDING_TYPES.includes(type as StorageNodeType)) {
      throw new ConflictException({
        code: ErrorCode.STORAGE_NODE_NOT_HOLDING,
        message: 'This storage node cannot hold stock',
      });
    }
  }

  /** Id của ô và mọi ô con chưa xoá (duyệt trong bộ nhớ theo cây của địa điểm). */
  private async subtreeIds(
    tenantId: string,
    locationId: string,
    rootId: string,
  ) {
    const all = await this.prisma.storageNode.findMany({
      where: { tenantId, locationId, status: { not: DELETED } },
      select: { id: true, parentId: true },
    });
    const children = new Map<string, string[]>();
    for (const n of all) {
      if (!n.parentId) continue;
      const list = children.get(n.parentId) ?? [];
      list.push(n.id);
      children.set(n.parentId, list);
    }
    const ids = [rootId];
    for (let i = 0; i < ids.length; i++) {
      ids.push(...(children.get(ids[i]) ?? []));
    }
    return ids;
  }

  /** Vị trí chưa xoá của shop, kèm kiểm quyền theo địa điểm của nó. */
  private async loadNode(
    user: AuthUser,
    tenantId: string,
    nodeId: string,
    full: true,
  ): Promise<
    Prisma.StorageNodeGetPayload<{ select: typeof NODE_SELECT }> & {
      locationId: string;
    }
  >;
  private async loadNode(
    user: AuthUser,
    tenantId: string,
    nodeId: string,
  ): Promise<{ id: string; type: string; locationId: string }>;
  private async loadNode(
    user: AuthUser,
    tenantId: string,
    nodeId: string,
    full?: boolean,
  ) {
    const node = await this.prisma.storageNode.findFirst({
      where: { id: nodeId, tenantId, status: { not: DELETED } },
      select: { ...NODE_SELECT, locationId: true },
    });
    if (!node) {
      throw new NotFoundException({
        code: ErrorCode.STORAGE_NODE_NOT_FOUND,
        message: 'Storage node not found',
      });
    }
    await this.assertLocation(user, tenantId, node.locationId);
    return full
      ? node
      : { id: node.id, type: node.type, locationId: node.locationId };
  }

  private async assertLocation(
    user: AuthUser,
    tenantId: string,
    locationId: string,
  ) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, tenantId },
      select: { id: true, type: true },
    });
    if (!location) {
      throw new NotFoundException({
        code: ErrorCode.LOCATION_NOT_FOUND,
        message: 'Location not found',
      });
    }
    if (!canActAt(user, location)) {
      throw new ForbiddenException({
        code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED,
        message: 'You cannot work on the layout of this location',
      });
    }
  }
}
