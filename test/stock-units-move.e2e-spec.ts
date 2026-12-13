import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import { StockUnitLedger } from './../src/modules/stock-units/stock-unit-ledger.service';
import { WarehouseLayoutsService } from './../src/modules/warehouse-layouts/warehouse-layouts.service';
import { RackTemplatesService } from './../src/modules/warehouse-layouts/rack-templates.service';
import { QueryStockUnitsDto } from './../src/modules/stock-units/dto/query-stock-units.dto';
import { MoveUnitsDto } from './../src/modules/stock-units/dto/move-units.dto';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';
import { stockUnitViolations } from './helpers/stock-unit-invariants';

/** Cất hàng / chuyển ô từng chiếc trên Postgres thật. */
describe('Stock units – putaway and move between bins', () => {
  let prisma: PrismaService;
  let service: StockUnitsService;
  let layouts: WarehouseLayoutsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const locA = randomUUID();
  const locB = randomUUID();
  const productId = randomUUID();
  const item = randomUUID();
  const node = {
    bin1: randomUUID(), // sức chứa 2
    bin2: randomUUID(), // không giới hạn
    rack: randomUUID(),
    rackBin: randomUUID(), // ô con của kệ
    binB: randomUUID(), // ở kho B
    off: randomUUID(), // INACTIVE
    binDeclared: randomUUID(), // sức chứa 2, có «Hàng hay để ở đây»
  };

  const owner = {
    userId,
    tenantId,
    systemRole: 'TENANT_OWNER',
    branchId: null,
    warehouseId: null,
    permissions: new Set<string>(),
    shiftSupervision: null,
  } as unknown as AuthUser;
  const staffB = {
    ...owner,
    systemRole: 'STAFF',
    warehouseId: locB,
  } as unknown as AuthUser;

  const mv = (over: Partial<MoveUnitsDto>, user = owner) =>
    service.move(
      user,
      tenantId,
      Object.assign(new MoveUnitsDto(), { toStorageNodeId: node.bin2 }, over),
    );
  const list = (over: Partial<QueryStockUnitsDto> = {}) =>
    service.findAll(
      tenantId,
      Object.assign(new QueryStockUnitsDto(), { locationId: locA }, over),
    );
  const mkNode = (id: string, locationId: string, type: string, extra = {}) =>
    prisma.storageNode.create({
      data: {
        id,
        tenantId,
        locationId,
        type,
        code: `N-${id.slice(0, 6)}`,
        ...extra,
      },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        StockUnitsService,
        StockUnitLedger,
        WarehouseLayoutsService,
        RackTemplatesService,
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(StockUnitsService);
    layouts = moduleRef.get(WarehouseLayoutsService);

    await prisma.tenant.create({ data: { id: tenantId, name: 'move-e2e' } });
    await prisma.user.create({
      data: {
        id: userId,
        tenantId,
        phoneNumber: `move-${userId}`,
        systemRole: 'TENANT_OWNER',
      },
    });
    await prisma.location.createMany({
      data: [
        { id: locA, tenantId, name: 'Kho A', type: 'WAREHOUSE' },
        { id: locB, tenantId, name: 'Kho B', type: 'WAREHOUSE' },
      ],
    });
    await mkNode(node.bin1, locA, 'BIN', { capacity: 2 });
    await mkNode(node.bin2, locA, 'BIN');
    await mkNode(node.rack, locA, 'RACK');
    await mkNode(node.rackBin, locA, 'BIN', { parentId: node.rack });
    await mkNode(node.binB, locB, 'BIN');
    await mkNode(node.off, locA, 'BIN', { status: 'INACTIVE' });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Bàn' },
    });
    await prisma.productItem.create({
      data: {
        id: item,
        tenantId,
        productId,
        productName: 'Bàn',
        productCode: `SP-${item}`,
        sku: 'MV-01',
        itemType: 'PRODUCT',
        retailPrice: 1000,
        costPrice: 50,
      },
    });
    await prisma.inventoryLot.create({
      data: {
        id: randomUUID(),
        tenantId,
        locationId: locA,
        productItemId: item,
        sourceType: 'SUPPLIER',
        unitCost: 100,
        receivedQuantity: 5,
        remainingQuantity: 5,
        receivedAt: new Date(Date.UTC(2026, 8, 1)),
      },
    });
    await service.setTracking(tenantId, userId, item, 'SERIAL');
  });

  afterAll(async () => {
    await prisma.stockUnitEvent
      .deleteMany({ where: { tenantId } })
      .catch(() => undefined);
    await prisma.stockUnit.deleteMany({ where: { tenantId } });
    await prisma.skuPlacement.deleteMany({ where: { tenantId } });
    await prisma.inventoryLot.deleteMany({ where: { tenantId } });
    await prisma.productItem.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.storageNode.deleteMany({ where: { tenantId } });
    await prisma.location.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  it('lists unplaced units, then PUTAWAY and MOVE_BIN leave both bins on the timeline', async () => {
    expect((await list({ unplaced: true })).pagination.total).toBe(5);

    const put = await mv({
      serials: ['MV-01-U1', 'MV-01-U2'],
      toStorageNodeId: node.bin1,
    });
    expect(put.moved).toBe(2);
    expect((await list({ unplaced: true })).pagination.total).toBe(3);

    const moved = await mv({
      serials: ['MV-01-U1'],
      toStorageNodeId: node.bin2,
      note: 'đổi ô',
    });
    expect(moved.moved).toBe(1);
    const u1 = await service.findBySerial(tenantId, 'MV-01-U1');
    expect(u1.storageNode?.id).toBe(node.bin2);
    const types = u1.events.map((e) => e.type);
    expect(types.slice(-2)).toEqual(['PUTAWAY', 'MOVE_BIN']);
    const last = u1.events[u1.events.length - 1];
    expect(last.fromStorageNode?.id).toBe(node.bin1);
    expect(last.toStorageNode?.id).toBe(node.bin2);
    expect(last.actor?.id).toBe(userId);
    expect(u1.path[0].bins).toHaveLength(2);
  });

  it('skips units already in the bin and writes no event for them', async () => {
    const before = await service.findBySerial(tenantId, 'MV-01-U1');
    const res = await mv({ serials: ['MV-01-U1'], toStorageNodeId: node.bin2 });
    expect(res.moved).toBe(0);
    const after = await service.findBySerial(tenantId, 'MV-01-U1');
    expect(after.events).toHaveLength(before.events.length);
  });

  it('takes a unit out of its bin with a null target (MOVE_BIN to null)', async () => {
    await mv({
      unitIds: [(await service.findBySerial(tenantId, 'MV-01-U1')).id],
      toStorageNodeId: null,
    });
    const u1 = await service.findBySerial(tenantId, 'MV-01-U1');
    expect(u1.storageNode).toBeNull();
    expect(u1.events[u1.events.length - 1]).toMatchObject({
      type: 'MOVE_BIN',
      toStorageNode: null,
    });
  });

  it('rejects other-location, non-holding, inactive and unknown nodes', async () => {
    await expect(
      mv({ serials: ['MV-01-U3'], toStorageNodeId: node.binB }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_WRONG_LOCATION },
    });
    await expect(
      mv({ serials: ['MV-01-U3'], toStorageNodeId: node.rack }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_HOLDING },
    });
    await expect(
      mv({ serials: ['MV-01-U3'], toStorageNodeId: node.off }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_HOLDING },
    });
    await prisma.storageNode.update({
      where: { id: node.rack },
      data: { status: 'INACTIVE' },
    });
    await expect(
      mv({ serials: ['MV-01-U3'], toStorageNodeId: node.rackBin }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_HOLDING },
    });
    await prisma.storageNode.update({
      where: { id: node.rack },
      data: { status: 'ACTIVE' },
    });
    await expect(
      mv({ serials: ['MV-01-U3'], toStorageNodeId: randomUUID() }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_NOT_FOUND },
    });
  });

  it('enforces capacity by unit count unless allowOverCapacity', async () => {
    // bin1 đang có U2; sức chứa 2 nên còn 1 chỗ
    await expect(
      mv({ serials: ['MV-01-U3', 'MV-01-U4'], toStorageNodeId: node.bin1 }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: ErrorCode.STORAGE_NODE_FULL,
        details: { capacity: 2, current: 1, free: 1, requested: 2 },
      },
    });
    // chiếc đã ở sẵn trong ô không tính hai lần
    const ok = await mv({
      serials: ['MV-01-U2', 'MV-01-U3'],
      toStorageNodeId: node.bin1,
    });
    expect(ok.moved).toBe(1);
    const over = await mv({
      serials: ['MV-01-U4'],
      toStorageNodeId: node.bin1,
      allowOverCapacity: true,
    });
    expect(over.moved).toBe(1);
    expect((await list({ storageNodeId: node.bin1 })).pagination.total).toBe(3);
  });

  it('counts declared «Hàng hay để ở đây» quantity as used space', async () => {
    // binDeclared: sức chứa 2, đã ghi sẵn 2 → hết chỗ dù chưa có chiếc nào
    await mkNode(node.binDeclared, locA, 'BIN', { capacity: 2 });
    await prisma.skuPlacement.create({
      data: {
        tenantId,
        storageNodeId: node.binDeclared,
        productItemId: item,
        quantity: 2,
      },
    });
    await expect(
      mv({ serials: ['MV-01-U1'], toStorageNodeId: node.binDeclared }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: ErrorCode.STORAGE_NODE_FULL,
        details: {
          capacity: 2,
          current: 0,
          declared: 2,
          free: 0,
          requested: 1,
        },
      },
    });

    // Ghi sẵn còn 1 → 1 + 1 chiếc = 2, vừa đủ
    await prisma.skuPlacement.updateMany({
      where: { tenantId, storageNodeId: node.binDeclared },
      data: { quantity: 1 },
    });
    const ok = await mv({
      serials: ['MV-01-U1'],
      toStorageNodeId: node.binDeclared,
    });
    expect(ok.moved).toBe(1);
  });

  it('refuses units that are not IN_STOCK, missing, duplicated or mixed across locations', async () => {
    await prisma.stockUnit.updateMany({
      where: { tenantId, serialCode: 'MV-01-U5' },
      data: { status: 'SOLD', locationId: null },
    });
    await expect(mv({ serials: ['MV-01-U5'] })).rejects.toMatchObject({
      status: 409,
      response: { code: ErrorCode.STOCK_UNIT_NOT_AVAILABLE },
    });
    await expect(mv({ serials: ['NOPE-U1'] })).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_NOT_FOUND },
    });
    await expect(
      mv({ serials: ['MV-01-U3', 'MV-01-U3'] }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST },
    });
    await expect(mv({})).rejects.toMatchObject({ status: 400 });
    // chiếc ở nơi khác
    await prisma.stockUnit.updateMany({
      where: { tenantId, serialCode: 'MV-01-U4' },
      data: { locationId: locB },
    });
    await expect(
      mv({ serials: ['MV-01-U3', 'MV-01-U4'] }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.STORAGE_NODE_WRONG_LOCATION },
    });
    await prisma.stockUnit.updateMany({
      where: { tenantId, serialCode: 'MV-01-U4' },
      data: { locationId: locA },
    });
  });

  it('refuses a staff member who works at another location', async () => {
    await expect(mv({ serials: ['MV-01-U3'] }, staffB)).rejects.toMatchObject({
      status: 403,
      response: { code: ErrorCode.STORAGE_LAYOUT_LOCATION_DENIED },
    });
  });

  // WL-14: một người cất hàng vào ô, người kia xoá đúng ô đó cùng lúc → chỉ một bên được thành công
  it('lets only one of a concurrent putaway and delete of the same node succeed', async () => {
    const unit = await prisma.stockUnit.findFirstOrThrow({
      where: { tenantId, locationId: locA, status: 'IN_STOCK' },
      select: { id: true, storageNodeId: true },
    });
    const ROUNDS = 25;
    for (let round = 0; round < ROUNDS; round++) {
      const binId = randomUUID();
      await mkNode(binId, locA, 'BIN');

      const [putaway, removal] = await Promise.allSettled([
        mv({ unitIds: [unit.id], toStorageNodeId: binId }),
        layouts.deleteNode(owner, tenantId, binId),
      ]);
      const succeeded = [putaway, removal].filter(
        (result) => result.status === 'fulfilled',
      );
      expect(succeeded).toHaveLength(1);

      // Không bao giờ để lại hàng trong một ô đã xoá
      const bin = await prisma.storageNode.findUniqueOrThrow({
        where: { id: binId },
        select: { status: true },
      });
      const unitsInBin = await prisma.stockUnit.count({
        where: { tenantId, storageNodeId: binId },
      });
      if (bin.status === 'DELETED') {
        expect(unitsInBin).toBe(0);
      }

      // Trả chiếc về ô cũ cho vòng sau
      if (putaway.status === 'fulfilled') {
        await mv({ unitIds: [unit.id], toStorageNodeId: unit.storageNodeId });
      }
    }
  });

  it('keeps the ledger invariants', async () => {
    // U5 được đặt SOLD thủ công ở trên nên bỏ qua; trả về IN_STOCK trước khi kiểm
    await prisma.stockUnit.updateMany({
      where: { tenantId, serialCode: 'MV-01-U5' },
      data: { status: 'IN_STOCK', locationId: locA },
    });
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  });
});
