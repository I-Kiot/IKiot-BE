import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { InventoryService } from './../src/modules/inventories/inventories.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import { ProductionRequestService } from './../src/modules/production-requests/production-requests.service';
import { SystemRole } from './../src/common/constants/system-role';
import { ErrorCode } from './../src/common/errors/error-codes';
import type { AuthUser } from './../src/common/types/auth-user.type';
import { stockUnitViolations } from './helpers/stock-unit-invariants';

// Hàng hỏng theo từng chiếc và nhận hàng xưởng sinh chiếc (Postgres thật).
describe('Stock units – damaged goods and workshop receipt', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let inventory: InventoryService;
  let units: StockUnitsService;
  let requests: ProductionRequestService;

  const tenantId = randomUUID();
  const ownerId = randomUUID();
  const branchId = randomUUID();
  const workshopId = randomUUID();
  const productId = randomUUID();
  const chair = randomUUID();
  const cabinet = randomUUID();
  const plain = randomUUID();
  const binId = randomUUID();

  const owner: AuthUser = {
    tenantId,
    roleId: null,
    permissions: new Set<string>(),
    shiftSupervision: null,
    email: null,
    userId: ownerId,
    systemRole: SystemRole.TENANT_OWNER,
    branchId: null,
    warehouseId: null,
    displayName: 'Owner',
    phoneNumber: `dmg-owner-${ownerId}`,
  };

  const invRow = (productItemId: string) =>
    prisma.inventory.findFirstOrThrow({
      where: { tenantId, locationId: branchId, productItemId },
    });
  const unitsOf = (productItemId: string) =>
    prisma.stockUnit.findMany({
      where: { tenantId, productItemId },
      orderBy: { unitNo: 'asc' },
    });
  async function codeOf(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      const response = (
        error as { getResponse?: () => unknown }
      ).getResponse?.();
      return (response as { code?: string })?.code ?? String(error);
    }
    throw new Error('expected the call to be refused');
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    inventory = app.get(InventoryService);
    units = app.get(StockUnitsService);
    requests = app.get(ProductionRequestService);

    await prisma.tenant.create({ data: { id: tenantId, name: 'dmg-e2e' } });
    await prisma.user.create({
      data: {
        id: ownerId,
        tenantId,
        phoneNumber: owner.phoneNumber,
        systemRole: SystemRole.TENANT_OWNER,
      },
    });
    await prisma.location.create({
      data: { id: branchId, tenantId, name: 'Chi nhánh', type: 'BRANCH' },
    });
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.storageNode.create({
      data: {
        id: binId,
        tenantId,
        locationId: branchId,
        type: 'BIN',
        code: 'B-01',
      },
    });
    await prisma.supplier.create({
      data: {
        id: workshopId,
        tenantId,
        supplierName: 'Xưởng mộc',
        type: 'WORKSHOP',
      },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Ghế', isManufacturable: true },
    });
    for (const [id, tag] of [
      [chair, 'GH'],
      [cabinet, 'TU'],
      [plain, 'TH'],
    ] as const) {
      await prisma.productItem.create({
        data: {
          id,
          tenantId,
          productId,
          productName: tag,
          productCode: `${tag}-${id}`,
          sku: `${tag}-${id.slice(0, 8)}`,
          retailPrice: 1000,
          costPrice: 100,
        },
      });
    }
    // Ghế: 3 chiếc trên kệ; hàng thường (NONE): 3 cái để kiểm hành vi cũ.
    await prisma.$transaction(async (tx) => {
      for (const id of [chair, plain]) {
        await inventory.openLot(tx, {
          tenantId,
          locationId: branchId,
          productItemId: id,
          quantity: 3,
          unitCost: 100,
          sourceType: 'SUPPLIER',
          ledger: {
            type: 'IMPORT',
            referenceType: 'INVENTORY',
            referenceId: randomUUID(),
            createdById: ownerId,
          },
        });
      }
    });
    await units.setTracking(tenantId, ownerId, chair, 'SERIAL');
    await units.setTracking(tenantId, ownerId, cabinet, 'SERIAL');
    // Đặt chiếc đầu tiên vào ô để kiểm ô được giữ nguyên.
    const first = (await unitsOf(chair))[0];
    await prisma.stockUnit.update({
      where: { id: first.id },
      data: { storageNodeId: binId },
    });
  });

  afterAll(async () => {
    try {
      if (prisma) {
        const where = { tenantId };
        await prisma.stockUnitEvent.deleteMany({ where });
        await prisma.stockUnit.deleteMany({ where });
        await prisma.inventoryTransaction.deleteMany({ where });
        await prisma.inventoryLot.deleteMany({ where });
        await prisma.stockMovementRequest.deleteMany({ where });
        await prisma.productionRequest.deleteMany({ where });
        await prisma.inventory.deleteMany({ where });
        await prisma.notification.deleteMany({ where });
        await prisma.storageNode.deleteMany({ where });
        await prisma.productItemSupplier.deleteMany({
          where: { supplierId: workshopId },
        });
        await prisma.supplier.deleteMany({ where });
        await prisma.productItem.deleteMany({ where });
        await prisma.product.deleteMany({ where });
        await prisma.branch.deleteMany({ where });
        await prisma.location.deleteMany({ where });
        await prisma.user.deleteMany({ where });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      }
    } finally {
      await app?.close();
    }
  });

  it('rejects quantity different from the number of serials', async () => {
    const row = await invRow(chair);
    const [a] = await unitsOf(chair);
    expect(
      await codeOf(
        inventory.changeDamaged(owner, row.id, 'mark', {
          quantity: 2,
          serials: [a.serialCode],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_COUNT_MISMATCH);
    expect(
      await codeOf(
        inventory.changeDamaged(owner, (await invRow(plain)).id, 'mark', {
          quantity: 1,
          serials: ['X-U1'],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_WRONG_ITEM);
  });

  it('marks one serial damaged: the unit moves to the damaged lot and keeps its bin', async () => {
    const row = await invRow(chair);
    const [a] = await unitsOf(chair);
    await inventory.changeDamaged(owner, row.id, 'mark', {
      quantity: 1,
      serials: [a.serialCode],
    });
    const after = await prisma.stockUnit.findUniqueOrThrow({
      where: { id: a.id },
    });
    const lot = await prisma.inventoryLot.findUniqueOrThrow({
      where: { id: after.lotId },
    });
    expect(lot.isSellable).toBe(false);
    expect(after).toMatchObject({
      status: 'IN_STOCK',
      isSellable: false,
      storageNodeId: binId,
      locationId: branchId,
    });
    expect((await invRow(chair)).stock).toBe(2);
    const ev = await prisma.stockUnitEvent.findFirstOrThrow({
      where: { unitId: a.id, type: 'MARK_DAMAGED' },
    });
    expect(ev).toMatchObject({ autoAssigned: false, toLotId: after.lotId });
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  });

  it('repairs it: the unit returns to a sellable lot', async () => {
    const row = await invRow(chair);
    const [a] = await unitsOf(chair);
    await inventory.changeDamaged(owner, row.id, 'repair', {
      quantity: 1,
      serials: [a.serialCode],
    });
    const after = await prisma.stockUnit.findUniqueOrThrow({
      where: { id: a.id },
    });
    expect(after).toMatchObject({
      isSellable: true,
      status: 'IN_STOCK',
      storageNodeId: binId,
    });
    expect((await invRow(chair)).stock).toBe(3);
    expect(
      await prisma.stockUnitEvent.count({
        where: { unitId: a.id, type: 'REPAIR' },
      }),
    ).toBe(1);
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  });

  it('auto-picks units when no serial is given, then writes them off', async () => {
    const row = await invRow(chair);
    await inventory.changeDamaged(owner, row.id, 'mark', { quantity: 2 });
    const marked = (await unitsOf(chair)).filter((u) => !u.isSellable);
    expect(marked).toHaveLength(2);
    expect(
      await prisma.stockUnitEvent.count({
        where: { type: 'MARK_DAMAGED', autoAssigned: true, tenantId },
      }),
    ).toBe(2);
    // Không có serial trên kệ để huỷ hàng đang không hỏng.
    const sellable = (await unitsOf(chair)).find((u) => u.isSellable)!;
    expect(
      await codeOf(
        inventory.changeDamaged(owner, row.id, 'writeOff', {
          quantity: 1,
          serials: [sellable.serialCode],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_NOT_AVAILABLE);

    await inventory.changeDamaged(owner, row.id, 'writeOff', {
      quantity: 1,
      serials: [marked[0].serialCode],
    });
    const written = await prisma.stockUnit.findUniqueOrThrow({
      where: { id: marked[0].id },
    });
    expect(written).toMatchObject({
      status: 'WRITTEN_OFF',
      locationId: null,
      storageNodeId: null,
    });
    const lots = await prisma.inventoryLot.aggregate({
      where: { tenantId, productItemId: chair, isSellable: false },
      _sum: { remainingQuantity: true },
    });
    expect(lots._sum.remainingQuantity).toBe(1);
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  });

  it('keeps the old behaviour for an untracked SKU', async () => {
    const row = await invRow(plain);
    await inventory.changeDamaged(owner, row.id, 'mark', { quantity: 1 });
    expect((await invRow(plain)).stock).toBe(2);
    expect(await unitsOf(plain)).toHaveLength(0);
  });

  it('mints units when receiving workshop goods: 2 good + 1 defective = 3 units', async () => {
    const created = await requests.create(owner, {
      supplierId: workshopId,
      locationId: branchId,
      items: [{ productItemId: cabinet, quantity: 5 }],
    });
    await requests.updateStatus(owner, created.id, { status: 'SENT' });
    const before = (await unitsOf(cabinet)).length;
    await requests.receive(owner, created.id, {
      items: [
        {
          productionRequestItemId: created.items[0].id,
          receivedQuantity: 3,
          defectQuantity: 1,
        },
      ],
    });
    const made = (await unitsOf(cabinet)).slice(before);
    expect(made).toHaveLength(3);
    expect(made.filter((u) => u.isSellable)).toHaveLength(2);
    expect(made.filter((u) => !u.isSellable)).toHaveLength(1);
    expect(made.every((u) => u.status === 'IN_STOCK')).toBe(true);
    expect(
      await prisma.stockUnitEvent.count({
        where: { tenantId, type: 'RECEIVE' },
      }),
    ).toBeGreaterThanOrEqual(3);
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  });
});
