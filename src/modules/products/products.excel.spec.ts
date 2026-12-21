import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ProductService } from './products.service';
import { SubscriptionService } from '../subscriptions/subscriptions.service';

// Sheet Excel "Products" - UTC001-UTC036.
const bodyOf = (error: unknown) =>
  (error as NotFoundException).getResponse() as {
    code: string;
    message: string;
  };

async function expectRejects(
  run: Promise<unknown>,
  type: new (...args: never[]) => Error,
  message: string,
) {
  let caught: unknown;
  try {
    await run;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(type);
  expect(bodyOf(caught).message).toBe(message);
}

describe('Excel sheet Products', () => {
  const T = 'T1';
  let prisma: any;
  let tx: any;
  let subscriptions: {
    assertQuota: jest.Mock;
    requireActiveSubscription: jest.Mock;
  };
  let service: ProductService;

  beforeEach(() => {
    tx = {
      product: {
        create: jest.fn().mockResolvedValue({ id: 'P-NEW' }),
        update: jest.fn().mockResolvedValue({}),
      },
      productItem: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      productImage: {
        deleteMany: jest.fn().mockResolvedValue({}),
        createMany: jest.fn().mockResolvedValue({}),
      },
      comboComponent: { count: jest.fn().mockResolvedValue(0) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    prisma = {
      product: { findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      productItem: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        delete: jest.fn().mockResolvedValue({}),
      },
      category: { findMany: jest.fn().mockResolvedValue([]) },
      brand: { count: jest.fn().mockResolvedValue(0) },
      supplier: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn() },
      inventory: { count: jest.fn().mockResolvedValue(0) },
      stockMovementRequest: { count: jest.fn().mockResolvedValue(0) },
      stockMovementRequestItem: { count: jest.fn().mockResolvedValue(0) },
      order: { count: jest.fn().mockResolvedValue(0) },
      orderItem: { count: jest.fn().mockResolvedValue(0) },
      promotionProductItem: { count: jest.fn().mockResolvedValue(0) },
      comboComponent: { count: jest.fn().mockResolvedValue(0) },
      productItemSupplier: { upsert: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn().mockImplementation((fn) => fn(tx)),
    };
    subscriptions = {
      assertQuota: jest.fn().mockResolvedValue(undefined),
      requireActiveSubscription: jest.fn().mockResolvedValue({}),
    };
    service = new ProductService(prisma, subscriptions as never);
    jest
      .spyOn(service, 'findOne')
      .mockImplementation(async (_t, id) => ({ id }) as never);
    jest
      .spyOn(service as any, 'findItem')
      .mockImplementation(async (_t, id) => ({ id }));
    jest.spyOn(service as any, 'insertItem').mockResolvedValue('ITEM-NEW');
  });

  const itemDto = (over: Record<string, unknown> = {}) => ({
    sku: 'Ban-chan-29',
    retailPrice: 450000,
    ...over,
  });

  describe('create', () => {
    it('UTC001: a tenant at its product quota cannot create another product', async () => {
      const real = SubscriptionService.prototype.assertQuota;
      subscriptions.assertQuota.mockImplementation((...args: unknown[]) =>
        real.apply(
          {
            requireActiveSubscription: async () => ({
              quotaSnapshotMaxProducts: 50,
            }),
          } as never,
          args as never,
        ),
      );
      prisma.product.count.mockResolvedValue(50);
      await expectRejects(
        service.create(T, {
          name: 'Bàn chân K',
          categoryId: 'CAT-001',
          items: [itemDto({ sku: 'Ban-chan-K' })],
        } as never),
        BadRequestException,
        'The plan limit for products has been reached (max 50, currently 50). Please upgrade.',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('UTC002: two items with the same SKU in one request are refused', async () => {
      await expectRejects(
        service.create(T, {
          name: 'Bàn chân',
          items: [itemDto(), itemDto()],
        } as never),
        BadRequestException,
        'Duplicate SKU within the same request: Ban-chan-29',
      );
    });

    it('UTC003: a SKU already used in the tenant is refused', async () => {
      prisma.productItem.findMany.mockImplementation(({ select }: any) =>
        Promise.resolve(
          select.sku && !select.productCode ? [{ sku: 'Ban-chan-29' }] : [],
        ),
      );
      await expectRejects(
        service.create(T, { name: 'Bàn chân', items: [itemDto()] } as never),
        ConflictException,
        'SKU already exists in this shop: Ban-chan-29',
      );
    });

    it('UTC004: an unknown category is refused', async () => {
      prisma.category.findMany.mockResolvedValue([]);
      await expectRejects(
        service.create(T, {
          name: 'Giày sneaker',
          categoryId: 'CAT-9999',
          items: [itemDto({ sku: 'GIAY-SNK-41' })],
        } as never),
        NotFoundException,
        'Category not found',
      );
    });

    it('UTC005: an unknown brand is refused', async () => {
      prisma.brand.count.mockResolvedValue(0);
      await expectRejects(
        service.create(T, {
          name: 'Áo khoác',
          brandId: 'BRD-9999',
          items: [itemDto({ sku: 'AO-KHOAC-XL' })],
        } as never),
        NotFoundException,
        'Brand not found',
      );
    });

    it('UTC006: one unknown supplier among the item suppliers is refused', async () => {
      prisma.supplier.count.mockResolvedValue(1);
      await expectRejects(
        service.create(T, {
          name: 'Váy dài',
          items: [
            itemDto({ sku: 'VAY-DAI-S', supplierIds: ['SUP-001', 'SUP-999'] }),
          ],
        } as never),
        NotFoundException,
        'Supplier not found',
      );
    });

    it('UTC011: a product without a status is created ACTIVE', async () => {
      await service.create(T, {
        name: 'Mũ lưỡi trai',
        items: [itemDto({ sku: 'MU-LUOI-TRAI-01', retailPrice: 85000 })],
      } as never);
      expect(tx.product.create.mock.calls[0][0].data.status).toBe('ACTIVE');
    });

    it('UTC012: the product and its item are created in one transaction with the next product code', async () => {
      prisma.category.findMany.mockResolvedValue([
        { id: 'CAT-001', name: 'Bàn' },
      ]);
      prisma.brand.count.mockResolvedValue(1);
      prisma.productItem.findMany.mockImplementation(({ where }: any) =>
        Promise.resolve(
          where.productCode?.startsWith ? [{ productCode: 'SP000043' }] : [],
        ),
      );
      await service.create(T, {
        name: 'Áo thun cổ tròn nam',
        categoryId: 'CAT-001',
        brandId: 'BRD-001',
        items: [
          { sku: 'AO-THUN-M-DEN', retailPrice: 199000, costPrice: 120000 },
        ],
      } as never);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.product.create.mock.calls[0][0].data).toEqual(
        expect.objectContaining({
          tenantId: T,
          categoryId: 'CAT-001',
          categoryName: 'Bàn',
          brandId: 'BRD-001',
        }),
      );
      const inserted = (service as any).insertItem.mock.calls[0][4];
      expect(inserted.productCode).toBe('SP000044');
      expect(inserted.sku).toBe('AO-THUN-M-DEN');
    });
  });

  describe('allocateItemCodes', () => {
    const allocate = (items: Record<string, unknown>[]) =>
      (service as any).allocateItemCodes(T, items);

    it('UTC007: with no code allocated yet the first one is SP000001', async () => {
      const [item] = await allocate([{ retailPrice: 150000 }]);
      expect(item.productCode).toBe('SP000001');
    });

    it('UTC008: the next code follows the highest allocated, discontinued included', async () => {
      prisma.productItem.findMany.mockImplementation(({ where }: any) =>
        Promise.resolve(
          where.productCode?.startsWith ? [{ productCode: 'SP000042' }] : [],
        ),
      );
      const [item] = await allocate([{}]);
      expect(item.productCode).toBe('SP000043');
    });

    it('UTC009: without a SKU the SKU defaults to the product code', async () => {
      const [item] = await allocate([{ productCode: 'SP5' }]);
      expect(item.sku).toBe('SP5');
    });

    it('UTC010: a SKU already taken by the product code gets a numeric suffix', async () => {
      prisma.productItem.findMany.mockImplementation(({ select }: any) =>
        Promise.resolve(select.sku ? [{ sku: 'SP5' }] : []),
      );
      const [item] = await allocate([{ productCode: 'SP5' }]);
      expect(item.sku).toBe('SP5-2');
    });
  });

  describe('update', () => {
    it('UTC013: an unknown product is not found', async () => {
      prisma.product.findFirst.mockResolvedValue(null);
      await expectRejects(
        service.update(T, 'PRD-9999', { name: 'Tên mới' } as never),
        NotFoundException,
        'Product not found',
      );
    });

    it('UTC014: renaming a product renames all of its items', async () => {
      prisma.product.findFirst.mockResolvedValue({ id: 'PRD-001' });
      await service.update(T, 'PRD-001', {
        name: 'Áo thun cổ tròn nam (bản mới)',
      } as never);
      expect(tx.product.update.mock.calls[0][0].data.name).toBe(
        'Áo thun cổ tròn nam (bản mới)',
      );
      expect(tx.productItem.updateMany).toHaveBeenCalledWith({
        where: { productId: 'PRD-001', tenantId: T },
        data: { productName: 'Áo thun cổ tròn nam (bản mới)' },
      });
    });

    it('UTC015: the images are replaced by exactly the new ones', async () => {
      prisma.product.findFirst.mockResolvedValue({ id: 'PRD-001' });
      await service.update(T, 'PRD-001', {
        images: ['https://cdn.ikiot.vn/p1.jpg', 'https://cdn.ikiot.vn/p2.jpg'],
      } as never);
      expect(tx.productImage.deleteMany).toHaveBeenCalledWith({
        where: { productId: 'PRD-001' },
      });
      const rows = tx.productImage.createMany.mock.calls[0][0].data;
      expect(rows).toHaveLength(2);
      expect(rows.every((r: any) => r.productId === 'PRD-001')).toBe(true);
    });

    it('UTC016: omitting categoryId keeps the category untouched', async () => {
      prisma.product.findFirst.mockResolvedValue({ id: 'PRD-001' });
      await service.update(T, 'PRD-001', { name: 'Tên mới' } as never);
      const data = tx.product.update.mock.calls[0][0].data;
      expect(data.categoryId).toBeUndefined();
      expect(data.categoryName).toBeUndefined();
    });
  });

  describe('discontinue', () => {
    const product = (status = 'ACTIVE') =>
      prisma.product.findFirst.mockResolvedValue({ id: 'PRD-1', status });
    const withItems = () =>
      prisma.productItem.findMany.mockResolvedValue([{ id: 'ITEM-1' }]);

    it('UTC017: an unknown product is not found', async () => {
      prisma.product.findFirst.mockResolvedValue(null);
      await expectRejects(
        service.discontinue(T, 'PRD-9999'),
        NotFoundException,
        'Product not found',
      );
    });

    it('UTC018: an already discontinued product is refused', async () => {
      product('DISCONTINUED');
      await expectRejects(
        service.discontinue(T, 'PRD-010'),
        BadRequestException,
        'This product has been discontinued',
      );
    });

    it('UTC019: a product that still has stock is refused', async () => {
      product();
      withItems();
      prisma.inventory.count.mockResolvedValue(1);
      await expectRejects(
        service.discontinue(T, 'PRD-011'),
        BadRequestException,
        'Cannot discontinue: the product still has stock.',
      );
    });

    it('UTC020: a product on an unfinished stock movement is refused', async () => {
      product();
      withItems();
      prisma.stockMovementRequest.count.mockResolvedValue(1);
      await expectRejects(
        service.discontinue(T, 'PRD-012'),
        BadRequestException,
        'Cannot discontinue: the product is on an unfinished stock movement.',
      );
    });

    it('UTC021: a product on a pending order is refused', async () => {
      product();
      withItems();
      prisma.order.count.mockResolvedValue(1);
      await expectRejects(
        service.discontinue(T, 'PRD-013'),
        BadRequestException,
        'Cannot discontinue: the product is on an unpaid order.',
      );
    });

    it('UTC022: a product with no stock, movement or pending order is discontinued', async () => {
      product();
      withItems();
      await service.discontinue(T, 'PRD-014');
      expect(tx.product.update).toHaveBeenCalledWith({
        where: { id: 'PRD-014' },
        data: { status: 'DISCONTINUED' },
      });
    });

    it('UTC023: a product with no variants is discontinued without any stock check', async () => {
      product();
      prisma.productItem.findMany.mockResolvedValue([]);
      await service.discontinue(T, 'PRD-015');
      expect(prisma.inventory.count).not.toHaveBeenCalled();
      expect(tx.product.update).toHaveBeenCalledWith({
        where: { id: 'PRD-015' },
        data: { status: 'DISCONTINUED' },
      });
    });
  });

  describe('createItem', () => {
    it('UTC024: an expired subscription cannot add a variant', async () => {
      subscriptions.requireActiveSubscription.mockRejectedValue(
        new ForbiddenException({
          code: 'SUBSCRIPTION_EXPIRED',
          message: 'The subscription has expired. Please renew it to continue.',
        }),
      );
      await expectRejects(
        service.createItem(
          T,
          'PRD-001',
          itemDto({ sku: 'AO-THUN-L-TRANG' }) as never,
        ),
        ForbiddenException,
        'The subscription has expired. Please renew it to continue.',
      );
    });

    it('UTC025: an unknown product is not found', async () => {
      prisma.product.findFirst.mockResolvedValue(null);
      await expectRejects(
        service.createItem(T, 'PRD-9999', { sku: 'TEST-SKU-01' } as never),
        NotFoundException,
        'Product not found',
      );
    });

    it('UTC026: a SKU already used in the tenant is refused', async () => {
      prisma.product.findFirst.mockResolvedValue({
        id: 'PRD-002',
        productType: 'PRODUCT',
      });
      prisma.productItem.findMany.mockImplementation(({ select }: any) =>
        Promise.resolve(
          select.sku && !select.productCode ? [{ sku: 'AO-THUN-M-DEN' }] : [],
        ),
      );
      await expectRejects(
        service.createItem(
          T,
          'PRD-002',
          itemDto({ sku: 'AO-THUN-M-DEN' }) as never,
        ),
        ConflictException,
        'SKU already exists in this shop: AO-THUN-M-DEN',
      );
    });
  });

  describe('removeItem', () => {
    const itemExists = () =>
      prisma.productItem.findFirst.mockResolvedValue({ id: 'ITEM-1' });

    it('UTC027: an unknown item is not found', async () => {
      prisma.productItem.findFirst.mockResolvedValue(null);
      await expectRejects(
        service.removeItem(T, 'ITEM-9999'),
        NotFoundException,
        'Product item not found',
      );
    });

    it('UTC028: an item still assigned to a location is refused', async () => {
      itemExists();
      prisma.inventory.count.mockResolvedValue(1);
      await expectRejects(
        service.removeItem(T, 'ITEM-001'),
        BadRequestException,
        'Cannot delete this item while it is still assigned to one or more locations. Remove it from all of them first.',
      );
    });

    it('UTC029: an item on a stock movement is refused', async () => {
      itemExists();
      prisma.stockMovementRequestItem.count.mockResolvedValue(1);
      await expectRejects(
        service.removeItem(T, 'ITEM-002'),
        BadRequestException,
        'Cannot delete this item because orders or stock movements exist for it. Discontinue the product instead.',
      );
    });

    it('UTC030: an item on an order line is refused', async () => {
      itemExists();
      prisma.orderItem.count.mockResolvedValue(1);
      await expectRejects(
        service.removeItem(T, 'ITEM-003'),
        BadRequestException,
        'Cannot delete this item because orders or stock movements exist for it. Discontinue the product instead.',
      );
    });

    it('UTC031: an item that belongs to a promotion is refused', async () => {
      itemExists();
      prisma.promotionProductItem.count.mockResolvedValue(1);
      await expectRejects(
        service.removeItem(T, 'ITEM-004'),
        BadRequestException,
        'Cannot delete this item because it belongs to a promotion.',
      );
    });

    it('UTC032: an item with no stock, movement, order or promotion is deleted', async () => {
      itemExists();
      await expect(service.removeItem(T, 'ITEM-005')).resolves.toEqual({
        id: 'ITEM-005',
        deleted: true,
      });
      expect(prisma.productItem.delete).toHaveBeenCalledWith({
        where: { id: 'ITEM-005' },
      });
    });
  });

  describe('addSupplierToItem', () => {
    it('UTC033: an unknown item is not found', async () => {
      prisma.productItem.findFirst.mockResolvedValue(null);
      prisma.supplier.findFirst.mockResolvedValue({ id: 'SUP-001' });
      await expectRejects(
        service.addSupplierToItem(T, 'ITEM-9999', 'SUP-001'),
        NotFoundException,
        'Product item not found',
      );
    });

    it('UTC034: an unknown supplier is not found', async () => {
      prisma.productItem.findFirst.mockResolvedValue({ id: 'ITEM-001' });
      prisma.supplier.findFirst.mockResolvedValue(null);
      await expectRejects(
        service.addSupplierToItem(T, 'ITEM-001', 'SUP-9999'),
        NotFoundException,
        'Supplier not found',
      );
    });

    it('UTC035: linking an already linked supplier changes nothing (upsert with empty update)', async () => {
      prisma.productItem.findFirst.mockResolvedValue({ id: 'ITEM-001' });
      prisma.supplier.findFirst.mockResolvedValue({ id: 'SUP-001' });
      await service.addSupplierToItem(T, 'ITEM-001', 'SUP-001');
      expect(prisma.productItemSupplier.upsert.mock.calls[0][0].update).toEqual(
        {},
      );
    });

    it('UTC036: a new link between an item and a supplier is created', async () => {
      prisma.productItem.findFirst.mockResolvedValue({ id: 'ITEM-006' });
      prisma.supplier.findFirst.mockResolvedValue({ id: 'SUP-002' });
      await service.addSupplierToItem(T, 'ITEM-006', 'SUP-002');
      expect(prisma.productItemSupplier.upsert).toHaveBeenCalledWith({
        where: {
          productItemId_supplierId: {
            productItemId: 'ITEM-006',
            supplierId: 'SUP-002',
          },
        },
        create: { productItemId: 'ITEM-006', supplierId: 'SUP-002' },
        update: {},
      });
    });
  });
});
