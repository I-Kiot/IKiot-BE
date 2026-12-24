import 'dotenv/config';
import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockMovementService } from './../src/modules/stock-movement-requests/stock-movement-requests.service';
import { InventoryService } from './../src/modules/inventories/inventories.service';
import {
  CreateStockMovementDto,
  ReceiveMovementDto,
} from './../src/modules/stock-movement-requests/dto/stock-movement.dto';
import { ErrorCode } from './../src/common/errors/error-codes';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';

// Chuyển kho nhận thiếu, kiểm kê cũ / bị khoá, số lẻ (Postgres thật).
describe('stock movement logic', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let movements: StockMovementService;
  let inventory: InventoryService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const branchId = randomUUID();
  const warehouseId = randomUUID();
  const productId = randomUUID();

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
    phoneNumber: `logic-${userId}`,
  };

  async function makeItem(): Promise<string> {
    const id = randomUUID();
    await prisma.productItem.create({
      data: {
        id,
        tenantId,
        productId,
        productName: 'Ghế',
        productCode: `LG-${id}`,
        sku: `LG-${id}`,
        retailPrice: 500,
        costPrice: 80,
      },
    });
    return id;
  }

  const stockAt = async (locationId: string, itemId: string) =>
    (
      await prisma.inventory.findFirst({
        where: { tenantId, locationId, productItemId: itemId },
      })
    )?.stock ?? 0;

  async function stocktake(
    locationId: string,
    itemId: string,
    counted: number,
  ) {
    const created = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: locationId,
      details: [{ productItemId: itemId, receivedQuantity: counted }],
    });
    await movements.approveAdjust(owner, created.id);
  }

  async function shippedTransfer(itemId: string, quantity: number) {
    const created = await movements.create(owner, {
      movementType: 'EXPORT',
      fromLocationId: warehouseId,
      toLocationId: branchId,
      details: [{ productItemId: itemId, quantity }],
    });
    await movements.open(owner, created.id);
    await movements.close(owner, created.id);
    await movements.ship(owner, created.id);
    return created.id;
  }

  /** Tạo nhân viên ở một địa điểm với các quyền đã cho. */
  async function makeStaff(
    locationId: string,
    permissions: string[],
  ): Promise<AuthUser> {
    const id = randomUUID();
    const role = await prisma.role.create({
      data: {
        tenantId,
        name: `role-${id}`,
        permissions: {
          create: permissions.map((key) => {
            const [resource, action] = key.split(':');
            return { resource, action };
          }),
        },
      },
    });
    await prisma.user.create({
      data: {
        id,
        tenantId,
        phoneNumber: `logic-${id}`,
        systemRole: SystemRole.STAFF,
        roleId: role.id,
        locationId,
      },
    });
    return {
      ...owner,
      userId: id,
      systemRole: SystemRole.STAFF,
      roleId: role.id,
      branchId: locationId === branchId ? locationId : null,
      warehouseId: locationId === warehouseId ? locationId : null,
      permissions: new Set(permissions),
      phoneNumber: `logic-${id}`,
    };
  }

  const codeOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return null;
    } catch (error) {
      return (error as { response?: { code?: string } }).response?.code ?? null;
    }
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    movements = app.get(StockMovementService);
    inventory = app.get(InventoryService);

    await prisma.tenant.create({ data: { id: tenantId, name: 'logic-e2e' } });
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
        data: { id, tenantId, name: `${type} logic`, type },
      });
    }
    await prisma.branch.create({
      data: { id: branchId, tenantId, locationId: branchId },
    });
    await prisma.warehouse.create({
      data: { id: warehouseId, tenantId, locationId: warehouseId },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Ghế' },
    });
  });

  afterAll(async () => {
    try {
      if (!prisma) return;
      const where = { tenantId };
      await prisma.inventoryTransaction.deleteMany({ where });
      await prisma.inventoryLot.deleteMany({
        where: { tenantId, parentLotId: { not: null } },
      });
      await prisma.inventoryLot.deleteMany({ where });
      await prisma.stockMovementRequest.deleteMany({ where });
      await prisma.productItemSupplier.deleteMany({
        where: { supplier: { tenantId } },
      });
      await prisma.supplierDebtEntry.deleteMany({ where });
      await prisma.supplier.deleteMany({ where });
      await prisma.inventory.deleteMany({ where });
      await prisma.notification.deleteMany({ where });
      await prisma.auditLog.deleteMany({ where });
      await prisma.productItem.deleteMany({ where });
      await prisma.product.deleteMany({ where });
      await prisma.branch.deleteMany({ where });
      await prisma.warehouse.deleteMany({ where });
      await prisma.location.deleteMany({ where });
      await prisma.user.deleteMany({ where });
      await prisma.role.deleteMany({ where });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    } finally {
      await app?.close();
    }
  });

  it('records a TRANSFER_LOSS row for the units a transfer arrives short', async () => {
    const item = await makeItem();
    await stocktake(warehouseId, item, 10);
    const id = await shippedTransfer(item, 10);
    await movements.receive(owner, id, {
      details: [{ productItemId: item, receivedQuantity: 8 }],
      note: 'Vỡ khi vận chuyển',
    });

    expect(await stockAt(warehouseId, item)).toBe(0);
    expect(await stockAt(branchId, item)).toBe(8);
    const loss = await prisma.inventoryTransaction.findMany({
      where: { tenantId, productItemId: item, type: 'TRANSFER_LOSS' },
    });
    expect(loss).toHaveLength(1);
    expect(loss[0].locationId).toBe(warehouseId);
    expect(loss[0].note).toContain('Thiếu 2: xuất 10, nhận 8');
    expect(loss[0].note).toContain('Vỡ khi vận chuyển');
  });

  it('writes no loss row when a transfer arrives in full', async () => {
    const item = await makeItem();
    await stocktake(warehouseId, item, 5);
    const id = await shippedTransfer(item, 5);
    await movements.receive(owner, id, {
      details: [{ productItemId: item, receivedQuantity: 5 }],
    });
    expect(
      await prisma.inventoryTransaction.count({
        where: { tenantId, productItemId: item, type: 'TRANSFER_LOSS' },
      }),
    ).toBe(0);
  });

  it('refuses to approve a stocktake whose system quantity went stale', async () => {
    const item = await makeItem();
    await stocktake(warehouseId, item, 10);
    const adjust = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: warehouseId,
      details: [{ productItemId: item, receivedQuantity: 12 }],
    });
    await shippedTransfer(item, 3);

    expect(await codeOf(movements.approveAdjust(owner, adjust.id))).toBe(
      ErrorCode.STOCK_MOVEMENT_ADJUST_STALE,
    );
    expect(await stockAt(warehouseId, item)).toBe(7);

    // Chụp lại số hệ thống mới rồi duyệt: tồn đúng bằng số đếm.
    await movements.updateDetails(owner, adjust.id, {
      details: [{ productItemId: item, quantity: 7, receivedQuantity: 12 }],
    });
    await movements.approveAdjust(owner, adjust.id);
    expect(await stockAt(warehouseId, item)).toBe(12);
  });

  it('says the shelf is short when a stocktake cuts into packed stock', async () => {
    const item = await makeItem();
    await stocktake(warehouseId, item, 10);
    await prisma.$transaction((tx) =>
      inventory.lockStock(tx, [
        {
          tenantId,
          locationId: warehouseId,
          productItemId: item,
          quantity: 8,
          label: 'x',
        },
      ]),
    );
    const adjust = await movements.create(owner, {
      movementType: 'ADJUST',
      fromLocationId: warehouseId,
      details: [{ productItemId: item, receivedQuantity: 5 }],
    });
    expect(await codeOf(movements.approveAdjust(owner, adjust.id))).toBe(
      ErrorCode.STOCK_MOVEMENT_ADJUST_LOCKED,
    );
    expect(await stockAt(warehouseId, item)).toBe(10);
  });

  it('rejects fractional quantities instead of truncating them', async () => {
    const pipe = new ValidationPipe({ transform: true });
    const item = randomUUID();
    await expect(
      pipe.transform(
        {
          movementType: 'EXPORT',
          details: [{ productItemId: item, quantity: 1.5 }],
        },
        { type: 'body', metatype: CreateStockMovementDto },
      ),
    ).rejects.toThrow();
    await expect(
      pipe.transform(
        { details: [{ productItemId: item, receivedQuantity: 1.5 }] },
        { type: 'body', metatype: ReceiveMovementDto },
      ),
    ).rejects.toThrow();
  });

  it('lets branch staff raise a supplier import but not receive it before it is in transit', async () => {
    const item = await makeItem();
    const supplier = await prisma.supplier.create({
      data: { tenantId, supplierName: `NCC ${item}` },
    });
    const staff = await makeStaff(branchId, [
      'stock_movement:create',
      'stock_movement:receive',
    ]);
    const bystander = await makeStaff(branchId, ['orders:read']);

    const created = await movements.create(staff, {
      movementType: 'IMPORT',
      fromSupplierId: supplier.id,
      toLocationId: branchId,
      details: [{ productItemId: item, quantity: 3, importPrice: 100 }],
    });
    const receipt = {
      details: [{ productItemId: item, receivedQuantity: 3 }],
    };
    expect(await codeOf(movements.receive(staff, created.id, receipt))).toBe(
      ErrorCode.STOCK_MOVEMENT_STATUS_INVALID,
    );

    await movements.ship(owner, created.id);
    await movements.receive(staff, created.id, receipt);
    expect(await stockAt(branchId, item)).toBe(3);

    const notified = async (recipientId: string) =>
      (
        await prisma.notification.findMany({
          where: { tenantId, recipientId, referenceId: created.id },
          select: { type: true },
        })
      ).map((row) => row.type);
    expect(await notified(staff.userId)).toContain('STOCK_MOVEMENT_IN_TRANSIT');
    expect(await notified(owner.userId)).toContain('STOCK_MOVEMENT_CREATED');
    expect(await notified(bystander.userId)).toEqual([]);
  });

  it('makes the owner ship a supplier import before receiving it', async () => {
    const item = await makeItem();
    const supplier = await prisma.supplier.create({
      data: { tenantId, supplierName: `NCC ${item}` },
    });
    const created = await movements.create(owner, {
      movementType: 'IMPORT',
      fromSupplierId: supplier.id,
      toLocationId: warehouseId,
      details: [{ productItemId: item, quantity: 2, importPrice: 100 }],
    });
    const receipt = {
      details: [{ productItemId: item, receivedQuantity: 2 }],
    };
    expect(await codeOf(movements.receive(owner, created.id, receipt))).toBe(
      ErrorCode.STOCK_MOVEMENT_STATUS_INVALID,
    );
    expect(await stockAt(warehouseId, item)).toBe(0);

    await movements.ship(owner, created.id);
    await movements.receive(owner, created.id, receipt);
    expect(await stockAt(warehouseId, item)).toBe(2);
  });
});
