import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockMovementService } from './../src/modules/stock-movement-requests/stock-movement-requests.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import { ErrorCode } from './../src/common/errors/error-codes';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';
import { stockUnitViolations } from './helpers/stock-unit-invariants';

// Nhập NCC với serial hãng: dùng làm mã chiếc, thiếu thì tự sinh (Postgres thật).
describe('manufacturer serials on supplier imports', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let movements: StockMovementService;
  let unitsService: StockUnitsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const branchId = randomUUID();
  const warehouseId = randomUUID();
  const supplierId = randomUUID();
  const productId = randomUUID();
  const item = randomUUID();
  const other = randomUUID();
  const plain = randomUUID();

  const owner: AuthUser = {
    userId,
    tenantId,
    systemRole: SystemRole.TENANT_OWNER,
    roleId: null,
    branchId: null,
    warehouseId: null,
    permissions: new Set(),
    shiftSupervision: null,
    email: null,
    displayName: 'Owner',
    phoneNumber: `mfr-${userId}`,
  };

  const mkItem = (id: string, sku: string) =>
    prisma.productItem.create({
      data: {
        id,
        tenantId,
        productId,
        productName: 'Ghế',
        productCode: `PC-${sku}`,
        sku,
        retailPrice: 500,
        costPrice: 80,
      },
    });

  const codeOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return null;
    } catch (error) {
      return (error as { response?: { code?: string } }).response?.code ?? null;
    }
  };

  const units = (productItemId = item) =>
    prisma.stockUnit.findMany({
      where: { tenantId, productItemId },
      orderBy: { unitNo: 'asc' },
    });
  const eventsOf = (unitId: string, type?: string) =>
    prisma.stockUnitEvent.findMany({
      where: { unitId, ...(type ? { type } : {}) },
      orderBy: { createdAt: 'asc' },
    });
  const noViolations = async () =>
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    movements = app.get(StockMovementService);
    unitsService = app.get(StockUnitsService);

    await prisma.tenant.create({
      data: { id: tenantId, name: 'mfr-serial-e2e' },
    });
    await prisma.user.create({
      data: {
        id: userId,
        tenantId,
        phoneNumber: owner.phoneNumber,
        systemRole: SystemRole.TENANT_OWNER,
      },
    });
    for (const [id, type] of [
      [branchId, 'BRANCH'],
      [warehouseId, 'WAREHOUSE'],
    ] as const) {
      await prisma.location.create({
        data: { id, tenantId, name: `${type} mfr`, type },
      });
    }
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.warehouse.create({
      data: { id: warehouseId, tenantId, locationId: warehouseId },
    });
    await prisma.supplier.create({
      data: { id: supplierId, tenantId, supplierName: 'NCC mfr' },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Ghế' },
    });
    await mkItem(item, 'MFR-01');
    await mkItem(other, 'MFR-02');
    await mkItem(plain, 'MFR-PLAIN');
    // Bật SERIAL khi chưa có lô nào: mọi chiếc về sau do phiếu kho sinh ra.
    await unitsService.setTracking(tenantId, userId, item, 'SERIAL');
    await unitsService.setTracking(tenantId, userId, other, 'SERIAL');
  });

  afterAll(async () => {
    try {
      if (!prisma) return;
      const where = { tenantId };
      await prisma.stockMovementItemUnit.deleteMany({
        where: { unit: { tenantId } },
      });
      await prisma.stockUnitEvent.deleteMany({ where });
      await prisma.stockUnit.deleteMany({ where });
      await prisma.inventoryTransaction.deleteMany({ where });
      await prisma.inventoryLot.deleteMany({
        where: { tenantId, parentLotId: { not: null } },
      });
      await prisma.inventoryLot.deleteMany({ where });
      await prisma.stockMovementRequest.deleteMany({ where });
      await prisma.inventory.deleteMany({ where });
      await prisma.notification.deleteMany({ where });
      await prisma.auditLog.deleteMany({ where });
      await prisma.productItemSupplier.deleteMany({ where: { supplierId } });
      await prisma.supplier.deleteMany({ where });
      await prisma.productItem.deleteMany({ where });
      await prisma.product.deleteMany({ where });
      await prisma.branch.deleteMany({ where });
      await prisma.warehouse.deleteMany({ where });
      await prisma.location.deleteMany({ where });
      await prisma.user.deleteMany({ where });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    } finally {
      await app?.close();
    }
  });

  afterAll(async () => {
    try {
      if (!prisma) return;
      const where = { tenantId };
      await prisma.stockMovementItemUnit.deleteMany({
        where: { unit: { tenantId } },
      });
      await prisma.stockUnitEvent.deleteMany({ where });
      await prisma.stockUnit.deleteMany({ where });
      await prisma.inventoryTransaction.deleteMany({ where });
      await prisma.inventoryLot.deleteMany({ where });
      await prisma.stockMovementRequest.deleteMany({ where });
      await prisma.inventory.deleteMany({ where });
      await prisma.notification.deleteMany({ where });
      await prisma.auditLog.deleteMany({ where });
      await prisma.productItemSupplier.deleteMany({ where: { supplierId } });
      await prisma.supplier.deleteMany({ where });
      await prisma.productItem.deleteMany({ where });
      await prisma.product.deleteMany({ where });
      await prisma.branch.deleteMany({ where });
      await prisma.warehouse.deleteMany({ where });
      await prisma.location.deleteMany({ where });
      await prisma.user.deleteMany({ where });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    } finally {
      await app?.close();
    }
  });

  /** Phiếu nhập đã giao, sẵn sàng để nhận. */
  const importOf = async (productItemId: string, quantity: number) => {
    const created = await movements.create(owner, {
      movementType: 'IMPORT',
      fromSupplierId: supplierId,
      toLocationId: warehouseId,
      details: [{ productItemId, quantity, importPrice: 100 }],
    });
    await movements.ship(owner, created.id);
    return created;
  };

  it('uses given serials as the unit code and generates the rest', async () => {
    const created = await importOf(item, 3);
    await movements.receive(owner, created.id, {
      details: [
        {
          productItemId: item,
          receivedQuantity: 3,
          // Dán danh sách hay quét từng cái đều tới BE là mảng; mục trống bị bỏ.
          manufacturerSerials: [' SN-AAA 1 ', '', 'sn-bbb2'],
        },
      ],
    });
    const rows = await units();
    expect(rows.map((u) => [u.unitNo, u.serialCode, u.serialSource])).toEqual([
      [1, 'SN-AAA1', 'MANUFACTURER'],
      [2, 'sn-bbb2', 'MANUFACTURER'],
      [3, 'MFR-01-U3', 'GENERATED'],
    ]);
    const ev = await eventsOf(rows[0].id);
    expect(ev[0]).toMatchObject({ type: 'RECEIVE', autoAssigned: false });
    expect((await eventsOf(rows[2].id))[0].autoAssigned).toBe(true);
    // Tìm theo serial hãng chính là tìm theo mã chiếc.
    const found = await unitsService.findAll(tenantId, {
      q: 'sn-aaa',
      page: 1,
      limit: 20,
    });
    expect(found.data.map((u) => u.serialCode)).toEqual(['SN-AAA1']);
    await noViolations();
  });

  it('refuses a taken serial (case-insensitive), too many, duplicates and untracked items', async () => {
    const created = await importOf(item, 2);
    const receive = (
      productItemId: string,
      quantity: number,
      manufacturerSerials: string[],
    ) =>
      movements.receive(owner, created.id, {
        details: [
          { productItemId, receivedQuantity: quantity, manufacturerSerials },
        ],
      });
    expect(await codeOf(receive(item, 2, ['sn-aaa1']))).toBe(
      ErrorCode.STOCK_UNIT_SERIAL_TAKEN,
    );
    expect(await codeOf(receive(item, 1, ['X1', 'X2']))).toBe(
      ErrorCode.STOCK_UNIT_COUNT_EXCEEDS,
    );
    expect(await codeOf(receive(item, 2, ['X1', 'x1']))).toBe(
      ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
    );
    // Lỗi không để lại dấu vết: vẫn 3 chiếc cũ, phiếu còn nhận được.
    expect(await units()).toHaveLength(3);
    const plainImport = await importOf(plain, 1);
    expect(
      await codeOf(
        movements.receive(owner, plainImport.id, {
          details: [
            {
              productItemId: plain,
              receivedQuantity: 1,
              manufacturerSerials: ['P1'],
            },
          ],
        }),
      ),
    ).toBe(ErrorCode.STOCK_UNIT_SERIAL_NOT_TRACKED);
    await receive(item, 2, ['X1']);
    expect((await units()).map((u) => u.serialCode).slice(3)).toEqual([
      'X1',
      'MFR-01-U5',
    ]);
    await noViolations();
  });

  it('filters units by serial source', async () => {
    const found = await unitsService.findAll(tenantId, {
      serialSource: 'MANUFACTURER',
      page: 1,
      limit: 50,
    });
    expect(found.data.map((u) => u.serialCode).sort()).toEqual(
      ['SN-AAA1', 'X1', 'sn-bbb2'].sort(),
    );
  });

  it('corrects a manufacturer serial: only MANUFACTURER, only in stock, never to a taken code', async () => {
    const all = await units();
    const mine = all.find((u) => u.serialCode === 'X1')!;
    const generated = all.find((u) => u.serialSource === 'GENERATED')!;
    const fix = (id: string, serialCode: string, reason = 'Nhập nhầm') =>
      unitsService.correctSerial(owner, tenantId, id, { serialCode, reason });

    expect(await codeOf(fix(generated.id, 'ZZ-1'))).toBe(
      ErrorCode.STOCK_UNIT_SERIAL_NOT_EDITABLE,
    );
    expect(await codeOf(fix(mine.id, 'sn-aaa1'))).toBe(
      ErrorCode.STOCK_UNIT_SERIAL_TAKEN,
    );

    const done = await fix(mine.id, ' X-1 ');
    expect(done).toMatchObject({ serialCode: 'X-1', previousSerial: 'X1' });
    const ev = await eventsOf(mine.id, 'SERIAL_CORRECTED');
    expect(ev).toHaveLength(1);
    expect(ev[0].note).toContain('X1 → X-1');
    expect(ev[0].actorId).toBe(userId);
    // Đổi hoa/thường của chính mã này không bị coi là trùng.
    await fix(mine.id, 'x-1');
    expect((await unitsService.findOne(tenantId, mine.id)).serialCode).toBe(
      'x-1',
    );

    // Đã rời kho thì không sửa nữa.
    await prisma.stockUnit.update({
      where: { id: mine.id },
      data: { status: 'SOLD' },
    });
    expect(await codeOf(fix(mine.id, 'X-2'))).toBe(
      ErrorCode.STOCK_UNIT_SERIAL_NOT_EDITABLE,
    );
    await prisma.stockUnit.update({
      where: { id: mine.id },
      data: { status: 'IN_STOCK' },
    });
  });
});
