import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '../../../generated/prisma/client';
import { StorageNodeType } from '../../common/constants/storage-node';
import { ErrorCode } from '../../common/errors/error-codes';
import type { AuthUser } from '../../common/types/auth-user.type';
import { canActAt } from '../../common/utils/location-access';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateNodeDto,
  CreateRackDto,
  RackSpecDto,
  SaveArrangementDto,
  UpdateNodeDto,
  UpsertLayoutDto,
} from './dto/warehouse-layout.dto';
import {
  generateRackChildren,
  RackSpec,
  rackDimensions,
  validateRackSpec,
} from './rack-generator';
import { RackTemplatesService } from './rack-templates.service';

const DELETED = 'DELETED';
const CHUNK = 1000;

/** Loại không được làm cha (kệ, tầng, ô do generator quản lý). */
const NON_CONTAINER: readonly string[] = [
  StorageNodeType.RACK,
  StorageNodeType.LEVEL,
  StorageNodeType.BIN,
];

type Db = Prisma.TransactionClient;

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

const LAYOUT_SELECT = {
  width: true,
  depth: true,
  height: true,
  gridStep: true,
  version: true,
  updatedAt: true,
} as const satisfies Prisma.StorageLayoutSelect;

const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 'P2002';

/** Mặt bằng, vị trí và kệ của một địa điểm (kho hoặc chi nhánh). */
@Injectable()
export class WarehouseLayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly templates: RackTemplatesService,
  ) {}

  /** Mặt bằng (hoặc null), mọi vị trí chưa xoá (phẳng) và mẫu kệ. */
  async get(user: AuthUser, tenantId: string, locationId: string) {
    await this.assertLocation(user, tenantId, locationId);
    const [layout, nodes, templates] = await Promise.all([
      this.prisma.storageLayout.findUnique({
        where: { locationId },
        select: LAYOUT_SELECT,
      }),
      this.prisma.storageNode.findMany({
        where: { tenantId, locationId, status: { not: DELETED } },
        select: NODE_SELECT,
        orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
      }),
      this.templates.findAll(tenantId),
    ]);
    return { layout, nodes, templates };
  }

  /** Tạo mặt bằng hoặc đổi kích thước; có `version` thì phải khớp, mỗi lần ghi tăng version. */
  async upsertLayout(
    user: AuthUser,
    tenantId: string,
    locationId: string,
    dto: UpsertLayoutDto,
  ) {
    await this.assertLocation(user, tenantId, locationId);
    const existing = await this.prisma.storageLayout.findUnique({
      where: { locationId },
      select: { id: true },
    });
    if (!existing) {
      try {
        return await this.prisma.storageLayout.create({
          data: {
            tenantId,
            locationId,
            width: dto.width,
            depth: dto.depth,
            height: dto.height ?? 6,
            gridStep: dto.gridStep ?? 0.5,
            updatedById: user.userId,
          },
          select: LAYOUT_SELECT,
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw this.stale();
        throw error;
      }
    }
    const claimed = await this.prisma.storageLayout.updateMany({
      where: {
        id: existing.id,
        ...(dto.version !== undefined ? { version: dto.version } : {}),
      },
      data: {
        width: dto.width,
        depth: dto.depth,
        ...(dto.height !== undefined ? { height: dto.height } : {}),
        ...(dto.gridStep !== undefined ? { gridStep: dto.gridStep } : {}),
        version: { increment: 1 },
        updatedById: user.userId,
      },
    });
    if (claimed.count === 0) throw this.stale();
    return this.prisma.storageLayout.findUniqueOrThrow({
      where: { id: existing.id },
      select: LAYOUT_SELECT,
    });
  }

  /** Lưu vị trí / góc xoay / cha của nhiều vị trí; chiếm dòng layout theo version, lệch thì 409. */
  async saveArrangement(
    user: AuthUser,
    tenantId: string,
    locationId: string,
    dto: SaveArrangementDto,
  ) {
    await this.assertLocation(user, tenantId, locationId);
    const ids = dto.nodes.map((n) => n.id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Duplicate node id in arrangement',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.storageLayout.updateMany({
        where: { locationId, tenantId, version: dto.version },
        data: { version: { increment: 1 }, updatedById: user.userId },
      });
      if (claimed.count === 0) throw this.stale();

      const inLocation = await tx.storageNode.findMany({
        where: { tenantId, locationId, status: { not: DELETED } },
        select: { id: true, parentId: true, type: true },
      });
      const map = new Map(inLocation.map((n) => [n.id, { ...n }]));
      const wanted = new Set([
        ...ids,
        ...dto.nodes.flatMap((n) => (n.parentId ? [n.parentId] : [])),
      ]);
      const missing = [...wanted].filter((id) => !map.has(id));
      if (missing.length > 0) await this.explainMissing(tx, tenantId, missing);

      for (const n of dto.nodes) {
        const node = map.get(n.id)!;
        if (
          node.type === StorageNodeType.LEVEL ||
          node.type === StorageNodeType.BIN
        ) {
          throw new BadRequestException({
            code: ErrorCode.VALIDATION_FAILED,
            message: 'LEVEL / BIN follow their rack and cannot be arranged',
          });
        }
        if (n.parentId !== undefined) {
          this.assertParent(map, n.id, n.parentId);
          node.parentId = n.parentId;
        }
      }
      for (const n of dto.nodes) {
        await tx.storageNode.update({
          where: { id: n.id },
          data: {
            posX: n.posX,
            posY: n.posY,
            ...(n.rotation !== undefined ? { rotation: n.rotation } : {}),
            ...(n.parentId !== undefined ? { parentId: n.parentId } : {}),
          },
        });
      }
      const nodes = await tx.storageNode.findMany({
        where: { id: { in: ids } },
        select: NODE_SELECT,
      });
      return { version: dto.version + 1, nodes };
    });
  }

  /** Tạo AREA / AISLE / FLOOR_ZONE / DISPLAY_ZONE. */
  async createNode(
    user: AuthUser,
    tenantId: string,
    locationId: string,
    dto: CreateNodeDto,
  ) {
    await this.assertLocation(user, tenantId, locationId);
    if (dto.parentId)
      await this.requireParent(tenantId, locationId, dto.parentId);
    const holding =
      dto.type === StorageNodeType.FLOOR_ZONE ||
      dto.type === StorageNodeType.DISPLAY_ZONE;
    return this.guardCode(() =>
      this.prisma.storageNode.create({
        data: {
          tenantId,
          locationId,
          parentId: dto.parentId ?? null,
          type: dto.type,
          code: dto.code,
          name: dto.name ?? null,
          posX: dto.posX,
          posY: dto.posY,
          posZ: 0,
          width: dto.width,
          depth: dto.depth,
          height: dto.height ?? null,
          rotation: dto.rotation ?? 0,
          capacity: holding ? (dto.capacity ?? null) : null,
        },
        select: NODE_SELECT,
      }),
    );
  }

  /** Tạo kệ từ mẫu hoặc thông số, kèm LEVEL + BIN, trong một transaction. */
  async createRack(
    user: AuthUser,
    tenantId: string,
    locationId: string,
    dto: CreateRackDto,
  ) {
    await this.assertLocation(user, tenantId, locationId);
    if (dto.parentId)
      await this.requireParent(tenantId, locationId, dto.parentId);
    let spec: RackSpec;
    let templateId: string | null = null;
    if (dto.spec) {
      spec = this.toSpec(dto.spec);
      templateId = dto.templateId ?? null;
    } else if (dto.templateId) {
      const tpl = await this.templates.getOrThrow(tenantId, dto.templateId);
      templateId = tpl.id;
      spec = this.toSpec({
        rackType: tpl.rackType as RackSpec['rackType'],
        bays: tpl.bays,
        levels: tpl.levels,
        slotsPerBay: tpl.slotsPerBay,
        bayWidth: tpl.bayWidth,
        depth: tpl.depth,
        levelHeights: tpl.levelHeights,
        sides: tpl.sides,
        binCapacity: tpl.binCapacity,
      });
    } else {
      throw new BadRequestException({
        code: ErrorCode.RACK_TEMPLATE_INVALID,
        message: 'templateId or spec is required',
      });
    }
    if (dto.spec && templateId) {
      await this.templates.getOrThrow(tenantId, templateId);
    }
    const dims = rackDimensions(spec);
    const rackId = randomUUID();

    const created = await this.guardCode(() =>
      this.prisma.$transaction(
        async (tx) => {
          await tx.storageNode.create({
            data: {
              id: rackId,
              tenantId,
              locationId,
              parentId: dto.parentId ?? null,
              type: StorageNodeType.RACK,
              code: dto.code,
              name: dto.name ?? null,
              posX: dto.posX,
              posY: dto.posY,
              posZ: 0,
              width: dims.width,
              depth: dims.depth,
              height: dims.height,
              rotation: dto.rotation ?? 0,
              templateId,
              rackSpec: spec as unknown as Prisma.InputJsonValue,
            },
          });
          return this.insertChildren(
            tx,
            tenantId,
            locationId,
            rackId,
            spec,
            dto.code,
          );
        },
        { timeout: 60_000, maxWait: 10_000 },
      ),
    );
    return this.rackResult(rackId, created);
  }

  /** Sửa thuộc tính một vị trí. */
  async updateNode(
    user: AuthUser,
    tenantId: string,
    nodeId: string,
    dto: UpdateNodeDto,
  ) {
    await this.loadNode(user, tenantId, nodeId);
    const data: Prisma.StorageNodeUncheckedUpdateInput = {};
    for (const key of [
      'code',
      'name',
      'status',
      'capacity',
      'pickSequence',
      'posX',
      'posY',
      'posZ',
      'width',
      'depth',
      'height',
      'rotation',
    ] as const) {
      if (dto[key] !== undefined)
        (data as Record<string, unknown>)[key] = dto[key];
    }
    return this.guardCode(() =>
      this.prisma.storageNode.update({
        where: { id: nodeId },
        data,
        select: NODE_SELECT,
      }),
    );
  }

  /** Đổi thông số kệ: chụp spec mới, soft delete con cũ rồi dựng lại; còn chiếc / placement thì từ chối. */
  async setRackSpec(
    user: AuthUser,
    tenantId: string,
    nodeId: string,
    specDto: RackSpecDto,
  ) {
    const node = await this.loadNode(user, tenantId, nodeId);
    if (node.type !== StorageNodeType.RACK) {
      throw new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Only a RACK has a rack spec',
      });
    }
    const spec = this.toSpec(specDto);
    const dims = rackDimensions(spec);
    await this.guardCode(() =>
      this.prisma.$transaction(
        async (tx) => {
          const subtree = await this.subtree(
            tx,
            tenantId,
            node.locationId,
            nodeId,
          );
          const childIds = subtree.filter((id) => id !== nodeId);
          await this.assertEmpty(tx, tenantId, subtree);
          await this.softDelete(tx, childIds);
          await tx.storageNode.update({
            where: { id: nodeId },
            data: {
              rackSpec: spec as unknown as Prisma.InputJsonValue,
              width: dims.width,
              depth: dims.depth,
              height: dims.height,
            },
          });
          await this.insertChildren(
            tx,
            tenantId,
            node.locationId,
            nodeId,
            spec,
            node.code,
          );
        },
        { timeout: 60_000, maxWait: 10_000 },
      ),
    );
    return this.rackResult(nodeId);
  }

  /** Xoá mềm cả cây con và trả mã lại; còn chiếc / placement thì từ chối. */
  async deleteNode(user: AuthUser, tenantId: string, nodeId: string) {
    const node = await this.loadNode(user, tenantId, nodeId);
    const deleted = await this.prisma.$transaction(async (tx) => {
      const subtree = await this.subtree(tx, tenantId, node.locationId, nodeId);
      await this.assertEmpty(tx, tenantId, subtree);
      await this.softDelete(tx, subtree);
      return subtree.length;
    });
    return { id: nodeId, code: node.code, deleted };
  }

  // ---- nội bộ ----

  private stale() {
    return new ConflictException({
      code: ErrorCode.STORAGE_LAYOUT_STALE,
      message: 'The layout was changed by someone else, reload and retry',
    });
  }

  private toSpec(dto: RackSpecDto | RackSpec): RackSpec {
    const spec: RackSpec = {
      rackType: dto.rackType,
      bays: dto.bays,
      levels: dto.levels,
      slotsPerBay: dto.slotsPerBay,
      bayWidth: dto.bayWidth,
      depth: dto.depth,
      levelHeights: [...dto.levelHeights],
      sides: dto.sides,
      binCapacity: dto.binCapacity ?? null,
    };
    validateRackSpec(spec);
    return spec;
  }

  /** Địa điểm thuộc shop, và người gọi được thao tác ở đó. */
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
    return location;
  }

  /** Vị trí chưa xoá của shop, kèm kiểm quyền theo địa điểm của nó. */
  private async loadNode(user: AuthUser, tenantId: string, nodeId: string) {
    const node = await this.prisma.storageNode.findFirst({
      where: { id: nodeId, tenantId, status: { not: DELETED } },
      select: { id: true, type: true, code: true, locationId: true },
    });
    if (!node) {
      throw new NotFoundException({
        code: ErrorCode.STORAGE_NODE_NOT_FOUND,
        message: 'Storage node not found',
      });
    }
    await this.assertLocation(user, tenantId, node.locationId);
    return node;
  }

  /** Cha phải cùng địa điểm và là loại chứa được kệ / vùng. */
  private async requireParent(
    tenantId: string,
    locationId: string,
    parentId: string,
  ) {
    const map = new Map<
      string,
      { id: string; parentId: string | null; type: string }
    >();
    const parent = await this.prisma.storageNode.findFirst({
      where: { id: parentId, tenantId, status: { not: DELETED } },
      select: { id: true, parentId: true, type: true, locationId: true },
    });
    if (!parent) {
      throw new NotFoundException({
        code: ErrorCode.STORAGE_NODE_NOT_FOUND,
        message: 'Parent node not found',
      });
    }
    if (parent.locationId !== locationId) {
      throw new BadRequestException({
        code: ErrorCode.STORAGE_NODE_WRONG_LOCATION,
        message: 'Parent node belongs to another location',
      });
    }
    map.set(parent.id, parent);
    this.assertParent(map, randomUUID(), parentId);
  }

  /** Kiểm cha hợp lệ: tồn tại trong bản đồ, loại chứa được, không tạo vòng. */
  private assertParent(
    map: Map<string, { id: string; parentId: string | null; type: string }>,
    nodeId: string,
    parentId: string | null,
  ) {
    if (parentId === null) return;
    const parent = map.get(parentId);
    if (!parent || NON_CONTAINER.includes(parent.type)) {
      throw new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Parent must be an AREA, AISLE or zone',
      });
    }
    for (
      let cursor: string | null | undefined = parentId, hops = 0;
      cursor && hops < 1000;
      hops++
    ) {
      if (cursor === nodeId) {
        throw new BadRequestException({
          code: ErrorCode.VALIDATION_FAILED,
          message: 'A node cannot be placed inside itself',
        });
      }
      cursor = map.get(cursor)?.parentId;
    }
  }

  /** Nút không có trong địa điểm: khác địa điểm / tenant hay đã xoá thì báo đúng mã. */
  private async explainMissing(tx: Db, tenantId: string, ids: string[]) {
    const found = await tx.storageNode.findMany({
      where: { id: { in: ids }, tenantId, status: { not: DELETED } },
      select: { id: true },
    });
    if (found.length > 0) {
      throw new BadRequestException({
        code: ErrorCode.STORAGE_NODE_WRONG_LOCATION,
        message: 'Node belongs to another location',
      });
    }
    throw new NotFoundException({
      code: ErrorCode.STORAGE_NODE_NOT_FOUND,
      message: 'Storage node not found',
    });
  }

  /** Id của nút và mọi con cháu chưa xoá. */
  private async subtree(
    tx: Db,
    tenantId: string,
    locationId: string,
    rootId: string,
  ): Promise<string[]> {
    const rows = await tx.storageNode.findMany({
      where: { tenantId, locationId, status: { not: DELETED } },
      select: { id: true, parentId: true },
    });
    const kids = new Map<string, string[]>();
    for (const r of rows) {
      if (!r.parentId) continue;
      const list = kids.get(r.parentId) ?? [];
      list.push(r.id);
      kids.set(r.parentId, list);
    }
    const out = [rootId];
    for (let i = 0; i < out.length; i++) out.push(...(kids.get(out[i]) ?? []));
    return out;
  }

  /** Còn chiếc hoặc placement trong các vị trí này thì 409. */
  private async assertEmpty(tx: Db, tenantId: string, ids: string[]) {
    const [units, placements] = await Promise.all([
      tx.stockUnit.count({ where: { tenantId, storageNodeId: { in: ids } } }),
      tx.skuPlacement.count({
        where: { tenantId, storageNodeId: { in: ids } },
      }),
    ]);
    if (units > 0 || placements > 0) {
      throw new ConflictException({
        code: ErrorCode.STORAGE_NODE_NOT_EMPTY,
        message: 'The position still holds units or placements',
      });
    }
  }

  /** Soft delete: đổi status và gắn `#<8 ký tự id>` vào mã để trả mã lại. */
  private async softDelete(tx: Db, ids: string[]) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      await tx.$executeRaw`UPDATE storage_nodes
        SET status = ${DELETED}, code = code || '#' || left(id::text, 8), updated_at = now()
        WHERE id = ANY(${ids.slice(i, i + CHUNK)}::text[])`;
    }
  }

  /** Sinh LEVEL + BIN của kệ, gắn cha theo parentCode; trả id đã tạo. */
  private async insertChildren(
    tx: Db,
    tenantId: string,
    locationId: string,
    rackId: string,
    spec: RackSpec,
    rackCode: string,
  ): Promise<string[]> {
    const generated = generateRackChildren(spec, rackCode);
    const idByCode = new Map(generated.map((g) => [g.code, randomUUID()]));
    const rows = (type: string) =>
      generated
        .filter((g) => g.type === type)
        .map((g) => ({
          id: idByCode.get(g.code)!,
          tenantId,
          locationId,
          parentId: g.parentCode ? idByCode.get(g.parentCode)! : rackId,
          type: g.type,
          code: g.code,
          posX: g.posX,
          posY: g.posY,
          posZ: g.posZ,
          width: g.width,
          depth: g.depth,
          height: g.height,
          rotation: 0,
          capacity: g.capacity,
          bayIndex: g.bayIndex,
          levelIndex: g.levelIndex,
          slotIndex: g.slotIndex,
        }));
    // LEVEL trước để BIN trỏ được vào cha
    for (const type of [StorageNodeType.LEVEL, StorageNodeType.BIN]) {
      const list = rows(type);
      for (let i = 0; i < list.length; i += CHUNK) {
        await tx.storageNode.createMany({ data: list.slice(i, i + CHUNK) });
      }
    }
    return [...idByCode.values()];
  }

  /** Kệ và con trực tiếp / gián tiếp của nó, đúng dạng trả cho client. */
  private async rackResult(rackId: string, childIds?: string[]) {
    const rack = await this.prisma.storageNode.findUniqueOrThrow({
      where: { id: rackId },
      select: NODE_SELECT,
    });
    const children = await this.prisma.storageNode.findMany({
      where: childIds
        ? { id: { in: childIds } }
        : {
            status: { not: DELETED },
            OR: [{ parentId: rackId }, { parent: { parentId: rackId } }],
          },
      select: NODE_SELECT,
      orderBy: [{ levelIndex: 'asc' }, { code: 'asc' }],
    });
    return { rack, children };
  }

  /** Mã trùng trong địa điểm (unique locationId + code) thì 409 STORAGE_NODE_CODE_TAKEN. */
  private async guardCode<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: ErrorCode.STORAGE_NODE_CODE_TAKEN,
          message: 'A position with this code already exists here',
        });
      }
      throw error;
    }
  }
}
