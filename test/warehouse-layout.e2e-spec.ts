import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { WarehouseLayoutsService } from './../src/modules/warehouse-layouts/warehouse-layouts.service';
import { WarehouseOccupancyService } from './../src/modules/warehouse-layouts/warehouse-occupancy.service';
import { RackTemplatesService } from './../src/modules/warehouse-layouts/rack-templates.service';
import { ErrorCode } from './../src/common/errors/error-codes';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';

/** Sơ đồ kho: mặt bằng, kệ từ mẫu, sắp xếp có khoá version, xoá mềm, quyền theo nơi. */
describe('Warehouse layout – WarehouseLayoutsService', () => {
  let prisma: PrismaService;
  let service: WarehouseLayoutsService;
  let templates: RackTemplatesService;
  let occ: WarehouseOccupancyService;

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
      providers: [
        WarehouseLayoutsService,
        RackTemplatesService,
        WarehouseOccupancyService,
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(WarehouseLayoutsService);
    templates = moduleRef.get(RackTemplatesService);
    occ = moduleRef.get(WarehouseOccupancyService);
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
    await prisma.skuPlacement.deleteMany({ where: { tenantId: tenants } });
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
      posY: 5,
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
      posX: 12,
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

  it('renaming a rack renames its levels and bins, freeing the old code', async () => {
    const spec = {
      rackType: 'SHELVING' as const,
      bays: 2,
      levels: 2,
      slotsPerBay: 1,
      sides: 1,
      bayWidth: 1,
      depth: 1,
      levelHeights: [1, 1],
    };
    const res = await service.createRack(owner, tenantId, locA, {
      code: 'RN-1',
      posX: 12,
      posY: 3,
      spec,
    });
    const renamed = await service.updateNode(owner, tenantId, res.rack.id, {
      code: 'RN-2',
    });
    expect(renamed.code).toBe('RN-2');
    const kids = await prisma.storageNode.findMany({
      where: { id: { in: res.children.map((c) => c.id) } },
      select: { code: true },
    });
    expect(kids.map((k) => k.code).sort()).toEqual([
      'RN-2-L1',
      'RN-2-L1-B01',
      'RN-2-L1-B02',
      'RN-2-L2',
      'RN-2-L2-B01',
      'RN-2-L2-B02',
    ]);
    await expect(
      service.createRack(owner, tenantId, locA, {
        code: 'RN-1',
        posX: 12,
        posY: 5,
        spec,
      }),
    ).resolves.toBeDefined();
  });

  it('places racks anywhere as a draft and refuses to save the floor until it is clear', async () => {
    // Sàn 20 x 15 x 6 m; RN-2 (2 x 1) nằm ở (12, 3).
    const spec = {
      rackType: 'SHELVING' as const,
      bays: 1,
      levels: 2,
      slotsPerBay: 1,
      sides: 1,
      bayWidth: 1,
      depth: 1,
      levelHeights: [1, 1],
    };
    const place = (posX: number, posY: number, s = spec, code = 'SP-1') =>
      service.createRack(owner, tenantId, locA, {
        code,
        posX,
        posY,
        spec: s,
      });
    // Đặt kệ không xét chỗ: đè RN-2, lòi ra ngoài sàn, cao hơn trần đều tạo được...
    const drafts = [
      await place(12.5, 3, spec, 'DR-1'),
      await place(19.5, 0, spec, 'DR-2'),
      await place(12, 12, { ...spec, levelHeights: [4, 3] }, 'DR-3'),
    ];
    // ...nhưng sàn chưa gọn thì không lưu sắp xếp được
    const before = await prisma.storageLayout.findFirstOrThrow({
      where: { tenantId, locationId: locA },
      select: { version: true },
    });
    await expect(
      service.saveArrangement(owner, tenantId, locA, {
        version: before.version,
        nodes: [{ id: drafts[1].rack.id, posX: 0, posY: 14 }],
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_TOO_TALL, nodeCode: 'DR-3' },
    });
    for (const d of drafts)
      await service.deleteNode(owner, tenantId, d.rack.id);
    const ok = await place(12, 10);

    // Kéo lên RN-2 thì không lưu, version giữ nguyên
    await expect(
      service.saveArrangement(owner, tenantId, locA, {
        version,
        nodes: [{ id: ok.rack.id, posX: 12, posY: 3 }],
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_OVERLAP },
    });

    // Tầng 1 cao lên 2 m: tầng 2 dịch lên, kệ cao 3 m
    const level1 = ok.children.find((c) => c.code === 'SP-1-L1')!;
    await service.updateNode(owner, tenantId, level1.id, { height: 2 });
    const after = await prisma.storageNode.findMany({
      where: { id: { in: [ok.rack.id, ...ok.children.map((c) => c.id)] } },
      select: { code: true, posZ: true, height: true, rackSpec: true },
    });
    const byCode = new Map(after.map((n) => [n.code, n]));
    expect(byCode.get('SP-1-L1')).toMatchObject({ posZ: 0, height: 2 });
    expect(byCode.get('SP-1-L1-B01')).toMatchObject({ posZ: 0, height: 2 });
    expect(byCode.get('SP-1-L2')).toMatchObject({ posZ: 2, height: 1 });
    expect(byCode.get('SP-1-L2-B01')).toMatchObject({ posZ: 2, height: 1 });
    expect(byCode.get('SP-1')).toMatchObject({
      height: 3,
      rackSpec: expect.objectContaining({ levelHeights: [2, 1] }),
    });
    await expect(
      service.updateNode(owner, tenantId, level1.id, { height: 5.5 }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_TOO_TALL },
    });

    // Đổi cả các tầng một lần, không dựng lại: giữ ô, kệ vẫn cao 3 m
    await service.setLevelHeights(owner, tenantId, ok.rack.id, [1.5, 1.5]);
    const restacked = await prisma.storageNode.findMany({
      where: { id: { in: [ok.rack.id, ...ok.children.map((c) => c.id)] } },
      select: { code: true, posZ: true, height: true, rackSpec: true },
    });
    const byCode2 = new Map(restacked.map((n) => [n.code, n]));
    expect(byCode2.get('SP-1-L2-B01')).toMatchObject({
      posZ: 1.5,
      height: 1.5,
    });
    expect(byCode2.get('SP-1')).toMatchObject({
      height: 3,
      rackSpec: expect.objectContaining({ levelHeights: [1.5, 1.5] }),
    });
    await expect(
      service.setLevelHeights(owner, tenantId, ok.rack.id, [1, 1, 1]),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.VALIDATION_FAILED },
    });
    await expect(
      service.setLevelHeights(owner, tenantId, ok.rack.id, [3, 3.5]),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_TOO_TALL },
    });

    // Ô và kích thước kệ đi theo thông số kệ
    const bin = ok.children.find((c) => c.type === 'BIN')!;
    for (const id of [bin.id, ok.rack.id]) {
      await expect(
        service.updateNode(owner, tenantId, id, { width: 3 }),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.STORAGE_NODE_SIZE_FROM_RACK },
      });
    }

    // Sửa kích thước chỉ cần vừa sàn: dài 8 m ở (12, 10) lòi ra ngoài sàn vẫn lưu được
    await service.setRackSpec(owner, tenantId, ok.rack.id, {
      ...spec,
      depth: 8,
    });
    // ...nhưng chưa dời ra chỗ hợp lệ thì không lưu sắp xếp, kể cả khi chỉ dời nút khác
    const layoutNow = await prisma.storageLayout.findFirstOrThrow({
      where: { tenantId, locationId: locA },
      select: { version: true },
    });
    const rn2 = await prisma.storageNode.findFirstOrThrow({
      where: { tenantId, locationId: locA, code: 'RN-2' },
      select: { id: true, posX: true, posY: true },
    });
    await expect(
      service.saveArrangement(owner, tenantId, locA, {
        version: layoutNow.version,
        nodes: [{ id: rn2.id, posX: Number(rn2.posX), posY: Number(rn2.posY) }],
      }),
    ).rejects.toMatchObject({
      response: {
        code: ErrorCode.STORAGE_NODE_OUTSIDE_FLOOR,
        nodeCode: 'SP-1',
      },
    });
    // Không vừa sàn theo cả hai chiều xoay thì không cho sửa
    await expect(
      service.setRackSpec(owner, tenantId, ok.rack.id, { ...spec, depth: 21 }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_TOO_BIG },
    });
    await service.setRackSpec(owner, tenantId, ok.rack.id, spec);
    version = layoutNow.version;

    // Thu nhỏ mặt bằng không được cắt mất kệ
    await expect(
      service.upsertLayout(owner, tenantId, locA, { width: 20, depth: 10.5 }),
    ).rejects.toMatchObject({
      response: {
        code: ErrorCode.STORAGE_LAYOUT_TOO_SMALL,
        nodeCodes: expect.arrayContaining(['SP-1']),
      },
    });
    await expect(
      service.upsertLayout(owner, tenantId, locA, {
        width: 20,
        depth: 15,
        // Kệ đang cao 2 m (spec [1, 1]) nên trần phải thấp hơn mức này.
        height: 1.5,
      }),
    ).rejects.toMatchObject({
      response: {
        code: ErrorCode.STORAGE_LAYOUT_TOO_SMALL,
        nodeCodes: expect.arrayContaining(['SP-1']),
      },
    });
    await service.deleteNode(owner, tenantId, ok.rack.id);
  });

  it('computes occupancy, unplaced units, search, contents and placements', async () => {
    const mkItem = async (name: string, sku: string) => {
      const productId = randomUUID();
      const id = randomUUID();
      await prisma.product.create({ data: { id: productId, tenantId, name } });
      await prisma.productItem.create({
        data: {
          id,
          tenantId,
          productId,
          productName: name,
          sku,
          productCode: `PC-${id}`,
          retailPrice: 1000,
          costPrice: 50,
        },
      });
      return id;
    };
    const itemA = await mkItem('Ghế gỗ', 'OCC-A');
    const itemB = await mkItem('Tủ sắt', 'OCC-B');
    const lotIds: Record<string, string> = {};
    for (const itemId of [itemA, itemB]) {
      lotIds[itemId] = randomUUID();
      await prisma.inventoryLot.create({
        data: {
          id: lotIds[itemId],
          tenantId,
          locationId: locA,
          productItemId: itemId,
          sourceType: 'SUPPLIER',
          unitCost: 100,
          receivedQuantity: 5,
          remainingQuantity: 5,
          receivedAt: new Date(),
        },
      });
    }
    const zone1 = await service.createNode(owner, tenantId, locA, {
      type: 'FLOOR_ZONE',
      code: 'OC-F1',
      posX: 15,
      posY: 0,
      width: 2,
      depth: 2,
      capacity: 10,
    });
    const zone2 = await service.createNode(owner, tenantId, locA, {
      type: 'FLOOR_ZONE',
      code: 'OC-F2',
      posX: 18,
      posY: 0,
      width: 2,
      depth: 2,
    });
    const mkUnit = (
      itemId: string,
      no: number,
      nodeId: string | null,
      over: Record<string, unknown> = {},
    ) =>
      prisma.stockUnit.create({
        data: {
          tenantId,
          productItemId: itemId,
          serialCode: `OCC-${itemId === itemA ? 'A' : 'B'}-U${no}`,
          unitNo: no,
          lotId: lotIds[itemId],
          locationId: locA,
          storageNodeId: nodeId,
          receivedAt: new Date(),
          lastMovedAt: new Date(),
          ...over,
        },
      });
    await mkUnit(itemA, 1, zone1.id);
    await mkUnit(itemA, 2, zone1.id, { isSellable: false });
    await mkUnit(itemB, 1, zone1.id);
    await mkUnit(itemB, 2, null);
    await mkUnit(itemB, 3, zone2.id, { status: 'SOLD', locationId: null });

    // Placement trên kệ (không chứa hàng) bị từ chối
    const rack = await service.createRack(owner, tenantId, locA, {
      code: 'OC-R1',
      posX: 10,
      posY: 10,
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
    });
    await expect(
      occ.upsertPlacement(owner, tenantId, rack.rack.id, itemA, {
        quantity: 1,
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_HOLDING },
    });
    const rackBin = rack.children.find((n) => n.type === 'BIN')!;
    await service.updateNode(owner, tenantId, rack.rack.id, {
      status: 'INACTIVE',
    });
    await expect(
      occ.upsertPlacement(owner, tenantId, rackBin.id, itemA, {
        quantity: 1,
      }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_HOLDING },
    });
    await service.updateNode(owner, tenantId, rack.rack.id, {
      status: 'ACTIVE',
    });
    const p1 = await occ.upsertPlacement(owner, tenantId, zone1.id, itemA, {
      quantity: 3,
      isDefault: true,
    });
    expect(p1).toMatchObject({ sku: 'OCC-A', quantity: 3, isDefault: true });
    // isDefault chuyển sang ô khác; sửa số lượng không đụng isDefault
    const p2 = await occ.upsertPlacement(owner, tenantId, zone2.id, itemA, {
      isDefault: true,
    });
    expect(p2).toMatchObject({ quantity: null, isDefault: true });
    const keep = await occ.upsertPlacement(owner, tenantId, zone1.id, itemA, {
      quantity: 4,
    });
    expect(keep).toMatchObject({ quantity: 4, isDefault: false });
    await expect(
      occ.upsertPlacement(owner, tenantId, zone1.id, randomUUID(), {}),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.PRODUCT_ITEM_NOT_FOUND },
    });

    const o = await occ.occupancy(owner, tenantId, locA);
    expect(o.unplacedUnits).toBe(1);
    const n1 = o.nodes.find((n) => n.nodeId === zone1.id)!;
    expect(n1).toMatchObject({
      unitCount: 3,
      damagedCount: 1,
      placementQty: 4,
      skuCount: 2,
      capacity: 10,
    });
    expect(n1.fill).toBeCloseTo(0.7);
    const n2 = o.nodes.find((n) => n.nodeId === zone2.id)!;
    expect(n2).toMatchObject({ unitCount: 0, placementQty: 0, skuCount: 1 });
    expect(n2.fill).toBeNull();

    // Tìm serial (không phân biệt hoa thường, theo đầu mã), SKU và tên
    const bySerial = await occ.search(owner, tenantId, locA, 'occ-b-u1');
    expect(bySerial.matches).toEqual([
      expect.objectContaining({
        nodeId: zone1.id,
        kind: 'UNIT',
        serialCode: 'OCC-B-U1',
        sku: 'OCC-B',
        quantity: 1,
      }),
    ]);
    const byName = await occ.search(owner, tenantId, locA, 'ghế');
    expect(byName.matches.filter((m) => m.kind === 'UNIT')).toHaveLength(2);
    expect(byName.matches.filter((m) => m.kind === 'PLACEMENT')).toHaveLength(
      2,
    );
    // WL-08: ghi sẵn chưa nhập số trả null (FE hiện "-"), có số thì trả đúng số
    const zone1Placement = byName.matches.find(
      (m) => m.kind === 'PLACEMENT' && m.nodeId === zone1.id,
    );
    const zone2Placement = byName.matches.find(
      (m) => m.kind === 'PLACEMENT' && m.nodeId === zone2.id,
    );
    expect(zone1Placement?.quantity).toBe(4);
    expect(zone2Placement?.quantity).toBeNull();
    const none = await occ.search(owner, tenantId, locA, 'khong-co-gi');
    expect(none.matches).toHaveLength(0);

    // Contents của ô; của cha thì gồm cả con
    const c = await occ.contents(owner, tenantId, zone1.id);
    expect(c.node.id).toBe(zone1.id);
    expect(c.units.map((u) => u.serialCode)).toEqual([
      'OCC-A-U1',
      'OCC-A-U2',
      'OCC-B-U1',
    ]);
    expect(c.placements).toHaveLength(1);
    const area = await service.createNode(owner, tenantId, locA, {
      type: 'AREA',
      code: 'OC-AREA',
      posX: 14,
      posY: 8,
      width: 5,
      depth: 5,
    });
    const child = await service.createNode(owner, tenantId, locA, {
      type: 'FLOOR_ZONE',
      parentId: area.id,
      code: 'OC-F3',
      posX: 14,
      posY: 8,
      width: 1,
      depth: 1,
    });
    await mkUnit(itemA, 3, child.id);
    const ca = await occ.contents(owner, tenantId, area.id);
    expect(ca.units.map((u) => u.serialCode)).toEqual(['OCC-A-U3']);

    // Quyền theo nơi và xoá placement
    await expect(occ.occupancy(staffB, tenantId, locA)).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED },
    });
    await occ.removePlacement(owner, tenantId, zone1.id, itemA);
    await expect(
      occ.removePlacement(owner, tenantId, zone1.id, itemA),
    ).rejects.toMatchObject({ status: 404 });
    const after = await occ.contents(owner, tenantId, zone1.id);
    expect(after.placements).toHaveLength(0);
  });

  // WL-07: số ghi sẵn ở «Hàng hay để ở đây» không được làm ô vượt sức chứa
  describe('placement quantity vs node capacity', () => {
    const mkItem = async (sku: string) => {
      const productId = randomUUID();
      const id = randomUUID();
      await prisma.product.create({
        data: { id: productId, tenantId, name: sku },
      });
      await prisma.productItem.create({
        data: {
          id,
          tenantId,
          productId,
          productName: sku,
          sku,
          productCode: `PC-${id}`,
          retailPrice: 1000,
          costPrice: 50,
        },
      });
      return id;
    };
    // Ô sức chứa 4, tạo thẳng trong DB để không vướng kiểm chỗ trên mặt bằng
    const mkBin = async () => {
      const id = randomUUID();
      await prisma.storageNode.create({
        data: {
          id,
          tenantId,
          locationId: locA,
          type: 'BIN',
          code: `CAP-${id.slice(0, 6)}`,
          capacity: 4,
        },
      });
      return id;
    };

    it('refuses a quantity that would overfill the node and keeps the old one', async () => {
      const chair = await mkItem('CAP-CHAIR');
      const table = await mkItem('CAP-TABLE');
      const bin = await mkBin();

      await occ.upsertPlacement(owner, tenantId, bin, table, { quantity: 1 });
      // 1 + 3 = 4: vừa khít thì được
      await occ.upsertPlacement(owner, tenantId, bin, chair, { quantity: 3 });

      await expect(
        occ.upsertPlacement(owner, tenantId, bin, chair, { quantity: 100000 }),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: ErrorCode.STORAGE_NODE_FULL,
          details: {
            capacity: 4,
            current: 0,
            declared: 1,
            free: 3,
            requested: 100000,
          },
        },
      });
      const kept = await prisma.skuPlacement.findUniqueOrThrow({
        where: {
          storageNodeId_productItemId: {
            storageNodeId: bin,
            productItemId: chair,
          },
        },
      });
      expect(kept.quantity).toBe(3);

      // Mặt hàng mới thêm vào ô đã đầy cũng bị chặn
      const sofa = await mkItem('CAP-SOFA');
      await expect(
        occ.upsertPlacement(owner, tenantId, bin, sofa, { quantity: 1 }),
      ).rejects.toMatchObject({
        response: { code: ErrorCode.STORAGE_NODE_FULL },
      });
    });

    it('still lets an overfilled node lower its quantity or change only isDefault', async () => {
      const chair = await mkItem('CAP-LOWER');
      const bin = await mkBin();
      // Dữ liệu cũ đã lỡ ghi quá sức chứa
      await prisma.skuPlacement.create({
        data: {
          tenantId,
          storageNodeId: bin,
          productItemId: chair,
          quantity: 10,
        },
      });

      const lowered = await occ.upsertPlacement(owner, tenantId, bin, chair, {
        quantity: 6,
      });
      expect(lowered.quantity).toBe(6);
      const starred = await occ.upsertPlacement(owner, tenantId, bin, chair, {
        isDefault: true,
      });
      expect(starred).toMatchObject({ quantity: 6, isDefault: true });
    });

    it('lets only one of two concurrent placements that together overfill the node succeed', async () => {
      for (let round = 0; round < 10; round++) {
        const first = await mkItem(`CAP-RACE-A-${round}`);
        const second = await mkItem(`CAP-RACE-B-${round}`);
        const bin = await mkBin();

        const results = await Promise.allSettled([
          occ.upsertPlacement(owner, tenantId, bin, first, { quantity: 3 }),
          occ.upsertPlacement(owner, tenantId, bin, second, { quantity: 3 }),
        ]);
        const succeeded = results.filter(
          (result) => result.status === 'fulfilled',
        );
        expect(succeeded).toHaveLength(1);

        const total = await prisma.skuPlacement.aggregate({
          where: { storageNodeId: bin },
          _sum: { quantity: true },
        });
        expect(total._sum.quantity).toBe(3);
      }
    });
  });
});
