import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { SubscriptionService } from './../src/modules/subscriptions/subscriptions.service';
import { BranchService } from './../src/modules/branches/branches.service';
import { WarehouseService } from './../src/modules/warehouses/warehouses.service';
import { ErrorCode } from './../src/common/errors/error-codes';
import { LocationStatus } from './../src/common/constants/location-status';

/** Xoá chi nhánh/kho bị chặn khi còn dữ liệu vận hành (Postgres thật). */
describe('Deleting a location – LocationService', () => {
  let prisma: PrismaService;
  let branches: BranchService;
  let warehouses: WarehouseService;

  const tenantId = randomUUID();
  const phone = ['0900000000'];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        BranchService,
        WarehouseService,
        {
          provide: SubscriptionService,
          useValue: { assertQuota: () => Promise.resolve() },
        },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    branches = moduleRef.get(BranchService);
    warehouses = moduleRef.get(WarehouseService);
    await prisma.tenant.create({
      data: { id: tenantId, name: 'location-delete-e2e' },
    });
  });

  afterAll(async () => {
    await prisma.inventory.deleteMany({ where: { tenantId } });
    await prisma.productItem.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.branch.deleteMany({ where: { tenantId } });
    await prisma.warehouse.deleteMany({ where: { tenantId } });
    await prisma.location.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  it('deletes an empty branch', async () => {
    const b = await branches.create(tenantId, {
      name: 'CN trống',
      phoneNumber: phone,
    });
    await branches.remove(tenantId, b.id);
    const row = await prisma.location.findUniqueOrThrow({
      where: { id: b.id },
    });
    expect(row.status).toBe(LocationStatus.DELETED);
  });

  it('refuses a warehouse that still holds stock and names what blocks it', async () => {
    const w = await warehouses.create(tenantId, {
      name: 'Kho còn hàng',
      phoneNumber: phone,
    });
    const product = await prisma.product.create({
      data: { tenantId, name: 'SP' },
    });
    const item = await prisma.productItem.create({
      data: {
        tenantId,
        productId: product.id,
        productName: 'SP',
        sku: `SKU-${randomUUID()}`,
        productCode: `SKU-${randomUUID()}`,
        retailPrice: 1,
        costPrice: 1,
      },
    });
    await prisma.inventory.create({
      data: { tenantId, locationId: w.id, productItemId: item.id, stock: 3 },
    });

    await expect(warehouses.remove(tenantId, w.id)).rejects.toMatchObject({
      response: {
        code: ErrorCode.LOCATION_HAS_DEPENDENTS,
        errors: [expect.objectContaining({ key: 'INVENTORY', count: 1 })],
      },
    });

    // Hết hàng thì xoá được.
    await prisma.inventory.updateMany({
      where: { locationId: w.id },
      data: { stock: 0 },
    });
    await warehouses.remove(tenantId, w.id);
  });

  it('marks the name of a deleted branch and strips it again on restore', async () => {
    const b = await branches.create(tenantId, {
      name: 'CN Cần Thơ',
      phoneNumber: phone,
    });
    await branches.remove(tenantId, b.id);
    const gone = await prisma.location.findUniqueOrThrow({
      where: { id: b.id },
    });
    expect(gone.name).toBe('CN Cần Thơ (đã xoá)');

    const back = await branches.update(tenantId, b.id, {
      status: LocationStatus.ACTIVE,
    });
    expect(back.name).toBe('CN Cần Thơ');
    expect(back.status).toBe(LocationStatus.ACTIVE);
  });
});
