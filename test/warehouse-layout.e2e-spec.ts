import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { WarehouseLayoutsService } from './../src/modules/warehouse-layouts/warehouse-layouts.service';
import { RackTemplatesService } from './../src/modules/warehouse-layouts/rack-templates.service';
import { ErrorCode } from './../src/common/errors/error-codes';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';

/** Sơ đồ kho: mặt bằng, kệ từ mẫu, sắp xếp có khoá version, xoá mềm, quyền theo nơi. */
describe('Warehouse layout – WarehouseLayoutsService', () => {
  let prisma: PrismaService;
  let service: WarehouseLayoutsService;
  let templates: RackTemplatesService;

  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const locA = randomUUID();
  const locB = randomUUID();
  const otherLoc = randomUUID();

  const mkUser = (over: Partial<AuthUser>): AuthUser => ({
    userId: randomUUID(),
    tenantId,
    systemRole: SystemRole.TENANT_OWNER,
    roleId: null,
    branchId: null,
    warehouseId: null,
    permissions: new Set<string>(),
    shiftSupervision: null,
    email: null,
    displayName: null,
    phoneNumber: 'x',
    ...over,
  });
  const owner = mkUser({});
  const staffB = mkUser({
    systemRole: SystemRole.STAFF,
    warehouseId: locB,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [WarehouseLayoutsService, RackTemplatesService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(WarehouseLayoutsService);
    templates = moduleRef.get(RackTemplatesService);
    await prisma.tenant.createMany({
      data: [
        { id: tenantId, name: 'layout-e2e' },
        { id: otherTenantId, name: 'layout-e2e-other' },
      ],
    });
    await prisma.location.createMany({
      data: [
        { id: locA, tenantId, name: 'Kho A', type: 'WAREHOUSE' },
        { id: locB, tenantId, name: 'Kho B', type: 'WAREHOUSE' },
        {
          id: otherLoc,
          tenantId: otherTenantId,
          name: 'Kho X',
          type: 'WAREHOUSE',
        },
      ],
    });
  });

  afterAll(async () => {
    const tenants = { in: [tenantId, otherTenantId] };
    await prisma.stockUnitEvent
      .deleteMany({ where: { tenantId: tenants } })
      .catch(() => undefined);
    await prisma.stockUnit.deleteMany({ where: { tenantId: tenants } });
    await prisma.inventoryLot.deleteMany({ where: { tenantId: tenants } });
    await prisma.productItem.deleteMany({ where: { tenantId: tenants } });
    await prisma.product.deleteMany({ where: { tenantId: tenants } });
    await prisma.storageNode.updateMany({
      where: { tenantId: tenants },
      data: { parentId: null },
    });
    await prisma.storageNode.deleteMany({ where: { tenantId: tenants } });
    await prisma.storageLayout.deleteMany({ where: { tenantId: tenants } });
    await prisma.rackTemplate.deleteMany({ where: { tenantId: tenants } });
    await prisma.location.deleteMany({ where: { tenantId: tenants } });
    await prisma.tenant.deleteMany({ where: { id: tenants } });
    await prisma.$disconnect();
  });

  let version = 1;
  let rackId: string;
  let binId: string;

  it('returns null layout first, then creates one', async () => {
    const empty = await service.get(owner, tenantId, locA);
    expect(empty.layout).toBeNull();
    expect(empty.nodes).toEqual([]);
    const layout = await service.upsertLayout(owner, tenantId, locA, {
      width: 20,
      depth: 15,
    });
    expect(layout).toMatchObject({
      width: 20,
      depth: 15,
      height: 6,
      version: 1,
    });
  });

  it('builds a rack from a template with the right LEVEL / BIN count and codes', async () => {
    const tpl = await templates.create(tenantId, {
      name: 'Pallet 2x3',
      rackType: 'SELECTIVE_PALLET',
      bays: 2,
      levels: 3,
      slotsPerBay: 2,
      bayWidth: 2.7,
      depth: 1.1,
      levelHeights: [1.5, 1.2, 1],
      binCapacity: 4,
    });
    const area = await service.createNode(owner, tenantId, locA, {
      type: 'AREA',
      code: 'A1',
      posX: 0,
      posY: 0,
      width: 10,
      depth: 10,
    });
    const res = await service.createRack(owner, tenantId, locA, {
      code: 'A1-R1',
      parentId: area.id,
      posX: 1,
      posY: 1,
      templateId: tpl.id,
    });
    rackId = res.rack.id;
    expect(res.rack).toMatchObject({
      type: 'RACK',
      templateId: tpl.id,
      width: 5.4,
      parentId: area.id,
    });
    expect(res.rack.rackSpec).toMatchObject({ bays: 2, levels: 3 });
    const levels = res.children.filter((c) => c.type === 'LEVEL');
    const bins = res.children.filter((c) => c.type === 'BIN');
    expect(levels).toHaveLength(3);
    expect(bins).toHaveLength(12);
    expect(levels.every((l) => l.parentId === rackId)).toBe(true);
    const bin = bins.find((b) => b.code === 'A1-R1-L2-B03')!;
    expect(bin).toBeDefined();
    const level2 = levels.find((l) => l.code === 'A1-R1-L2')!;
    expect(bin.parentId).toBe(level2.id);
    expect(bin.capacity).toBe(4);
    binId = bin.id;

    const dup = service.createRack(owner, tenantId, locA, {
      code: 'A1-R1',
      posX: 0,
      posY: 0,
      templateId: tpl.id,
    });
    await expect(dup).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_CODE_TAKEN },
    });
    const all = await service.get(owner, tenantId, locA);
    expect(all.nodes.filter((n) => n.code.startsWith('A1-R1'))).toHaveLength(
      16,
    );
  });

  it('saves the arrangement once per version; the second save with the same version is 409', async () => {
    const body = {
      version,
      nodes: [{ id: rackId, posX: 3, posY: 4, rotation: 90 }],
    };
    const first = await service.saveArrangement(owner, tenantId, locA, body);
    expect(first.version).toBe(version + 1);
    expect(first.nodes[0]).toMatchObject({ posX: 3, posY: 4, rotation: 90 });
    await expect(
      service.saveArrangement(owner, tenantId, locA, body),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: ErrorCode.STORAGE_LAYOUT_STALE },
    });
    version = first.version;
  });

  it('refuses a node of another location or shop in the arrangement', async () => {
    const foreign = await prisma.storageNode.create({
      data: {
        tenantId,
        locationId: locB,
        type: 'AREA',
        code: 'B1',
        posX: 0,
        posY: 0,
        width: 1,
        depth: 1,
      },
    });
    await expect(
      service.saveArrangement(owner, tenantId, locA, {
        version,
        nodes: [{ id: foreign.id, posX: 1, posY: 1 }],
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_WRONG_LOCATION },
    });
    await expect(
      service.saveArrangement(owner, tenantId, locA, {
        version,
        nodes: [{ id: randomUUID(), posX: 1, posY: 1 }],
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_FOUND },
    });
    // Lần lỗi không làm tăng version
    const again = await service.saveArrangement(owner, tenantId, locA, {
      version,
      nodes: [],
    });
    expect(again.version).toBe(version + 1);
    version = again.version;
  });

  it('refuses to delete or rebuild a rack that still holds a unit', async () => {
    const productId = randomUUID();
    const itemId = randomUUID();
    const lotId = randomUUID();
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Bàn' },
    });
    await prisma.productItem.create({
      data: {
        id: itemId,
        tenantId,
        productId,
        productName: 'Bàn',
        productCode: `SP-${itemId}`,
        retailPrice: 1000,
        costPrice: 50,
      },
    });
    await prisma.inventoryLot.create({
      data: {
        id: lotId,
        tenantId,
        locationId: locA,
        productItemId: itemId,
        sourceType: 'SUPPLIER',
        unitCost: 100,
        receivedQuantity: 1,
        remainingQuantity: 1,
        receivedAt: new Date(),
      },
    });
    const unit = await prisma.stockUnit.create({
      data: {
        tenantId,
        productItemId: itemId,
        serialCode: `U-${itemId}`,
        unitNo: 1,
        lotId,
        locationId: locA,
        storageNodeId: binId,
        receivedAt: new Date(),
        lastMovedAt: new Date(),
      },
    });
    const notEmpty = {
      status: 409,
      response: { code: ErrorCode.STORAGE_NODE_NOT_EMPTY },
    };
    await expect(
      service.deleteNode(owner, tenantId, binId),
    ).rejects.toMatchObject(notEmpty);
    await expect(
      service.deleteNode(owner, tenantId, rackId),
    ).rejects.toMatchObject(notEmpty);
    const spec = {
      rackType: 'SHELVING' as const,
      bays: 1,
      levels: 1,
      slotsPerBay: 1,
      sides: 1,
      bayWidth: 1,
      depth: 1,
      levelHeights: [1],
    };
    await expect(
      service.setRackSpec(owner, tenantId, rackId, spec),
    ).rejects.toMatchObject(notEmpty);

    // Bỏ chiếc đi thì dựng lại và xoá được
    await prisma.stockUnit.delete({ where: { id: unit.id } });
    const rebuilt = await service.setRackSpec(owner, tenantId, rackId, spec);
    expect(rebuilt.children).toHaveLength(2);
    expect(rebuilt.rack.rackSpec).toMatchObject({ rackType: 'SHELVING' });
    const rest = await service.get(owner, tenantId, locA);
    expect(rest.nodes.filter((n) => n.code.startsWith('A1-R1'))).toHaveLength(
      3,
    );
  });

  it('soft deletes the subtree and lets the code be reused', async () => {
    const res = await service.deleteNode(owner, tenantId, rackId);
    expect(res).toMatchObject({ id: rackId, code: 'A1-R1', deleted: 3 });
    const gone = await prisma.storageNode.findUniqueOrThrow({
      where: { id: rackId },
    });
    expect(gone.status).toBe('DELETED');
    expect(gone.code).toBe(`A1-R1#${rackId.slice(0, 8)}`);
    const after = await service.get(owner, tenantId, locA);
    expect(after.nodes.some((n) => n.code.startsWith('A1-R1'))).toBe(false);
    await expect(
      service.createRack(owner, tenantId, locA, {
        code: 'A1-R1',
        posX: 0,
        posY: 0,
        spec: {
          rackType: 'SHELVING',
          bays: 1,
          levels: 1,
          slotsPerBay: 1,
          sides: 1,
          bayWidth: 1,
          depth: 1,
          levelHeights: [1],
        },
      }),
    ).resolves.toBeDefined();
    await expect(
      service.deleteNode(owner, tenantId, rackId),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_FOUND },
    });
  });

  it('denies staff of another location and hides other shops', async () => {
    await expect(service.get(staffB, tenantId, locA)).rejects.toMatchObject({
      status: 403,
      response: { code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED },
    });
    await expect(
      service.createNode(staffB, tenantId, locA, {
        type: 'AREA',
        code: 'Z',
        posX: 0,
        posY: 0,
        width: 1,
        depth: 1,
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED },
    });
    const a1 = await prisma.storageNode.findFirstOrThrow({
      where: { tenantId, locationId: locA, code: 'A1' },
    });
    await expect(
      service.updateNode(staffB, tenantId, a1.id, { name: 'x' }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED },
    });
    await expect(service.get(staffB, tenantId, locB)).resolves.toBeDefined();
    await expect(service.get(owner, tenantId, otherLoc)).rejects.toMatchObject({
      response: { code: ErrorCode.LOCATION_NOT_FOUND },
    });
    await expect(
      service.updateNode(owner, otherTenantId, a1.id, { name: 'x' }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_FOUND },
    });
  });

  it('patches a node and refuses a taken code', async () => {
    const a1 = await prisma.storageNode.findFirstOrThrow({
      where: { tenantId, locationId: locA, code: 'A1' },
    });
    const zone = await service.createNode(owner, tenantId, locA, {
      type: 'FLOOR_ZONE',
      code: 'F1',
      posX: 0,
      posY: 0,
      width: 2,
      depth: 2,
      capacity: 5,
    });
    expect(zone.capacity).toBe(5);
    const patched = await service.updateNode(owner, tenantId, zone.id, {
      name: 'Sàn',
      capacity: null,
      status: 'INACTIVE',
    });
    expect(patched).toMatchObject({
      name: 'Sàn',
      capacity: null,
      status: 'INACTIVE',
    });
    await expect(
      service.updateNode(owner, tenantId, zone.id, { code: a1.code }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_CODE_TAKEN },
    });
  });
});
