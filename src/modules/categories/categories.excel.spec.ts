import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CategoryService } from './categories.service';

// Sheet Excel "Categories" - UTC001-UTC015.
describe('Excel sheet Categories', () => {
  const T = 'TEN-001';
  let prisma: any;
  let tx: any;
  let service: CategoryService;

  const cat = (id: string, parentId: string | null, name = id) => ({
    id,
    parentId,
    name,
    tenantId: T,
  });
  const messageOf = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (error) {
      return {
        type: (error as Error).constructor,
        message: (
          (error as BadRequestException).getResponse() as { message: string }
        ).message,
      };
    }
    throw new Error('expected rejection');
  };

  beforeEach(() => {
    tx = {
      category: {
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 'x', ...data }),
          ),
      },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
    };
    prisma = {
      category: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
        delete: jest.fn().mockResolvedValue({}),
      },
      product: { count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn().mockImplementation((fn) => fn(tx)),
    };
    service = new CategoryService(prisma);
  });

  describe('create', () => {
    it('UTC001: a root category is created', async () => {
      const res: any = await service.create(T, { name: 'Đồ uống' } as never);
      expect(res).toEqual({ name: 'Đồ uống', tenantId: T });
    });
    it('UTC002: an unknown parent is refused', async () => {
      prisma.category.findFirst.mockResolvedValue(null);
      const res = await messageOf(
        service.create(T, { name: 'Trà sữa', parentId: 'cat_999999' } as never),
      );
      expect(res.type).toBe(BadRequestException);
      expect(res.message).toBe('The parent category does not exist');
    });
    it('UTC003: a child category is created under an existing parent', async () => {
      prisma.category.findFirst.mockResolvedValue({ id: 'cat_001' });
      const res: any = await service.create(T, {
        name: 'Trà sữa',
        parentId: 'cat_001',
      } as never);
      expect(res.parentId).toBe('cat_001');
    });
  });

  describe('update', () => {
    it('UTC004: an unknown category is not found', async () => {
      prisma.category.findFirst.mockResolvedValue(null);
      const res = await messageOf(
        service.update(T, 'cat_999999', { name: 'Trà sữa đá xay' } as never),
      );
      expect(res.type).toBe(NotFoundException);
      expect(res.message).toBe('Category not found');
    });
    it('UTC005: a category cannot be its own parent', async () => {
      prisma.category.findFirst.mockResolvedValue(cat('cat_001', null));
      const res = await messageOf(
        service.update(T, 'cat_001', { parentId: 'cat_001' } as never),
      );
      expect(res.message).toBe('A category cannot be its own parent');
    });
    it('UTC006: a descendant cannot become the parent', async () => {
      prisma.category.findFirst.mockResolvedValue(cat('cat_001', null));
      prisma.category.findMany.mockResolvedValue([
        cat('cat_001', null, 'Đồ uống'),
        cat('cat_002', 'cat_001', 'Trà sữa'),
        cat('cat_003', 'cat_002', 'Trà sữa đá xay'),
      ]);
      const res = await messageOf(
        service.update(T, 'cat_001', { parentId: 'cat_003' } as never),
      );
      expect(res.message).toBe(
        'A descendant category cannot be used as the parent',
      );
    });
    it('UTC007: moving a category under an unrelated parent succeeds', async () => {
      prisma.category.findFirst.mockResolvedValue(cat('cat_003', 'cat_002'));
      prisma.category.findMany.mockResolvedValue([
        cat('cat_002', null),
        cat('cat_003', 'cat_002'),
        cat('cat_005', null, 'Bánh ngọt'),
      ]);
      const res: any = await service.update(T, 'cat_003', {
        parentId: 'cat_005',
      } as never);
      expect(res.parentId).toBe('cat_005');
    });
    it('UTC008: renaming cascades the new name to the products', async () => {
      prisma.category.findFirst.mockResolvedValue(
        cat('cat_001', null, 'Đồ uống'),
      );
      await service.update(T, 'cat_001', { name: 'Nước giải khát' } as never);
      expect(tx.product.updateMany).toHaveBeenCalledWith({
        where: { tenantId: T, categoryId: 'cat_001' },
        data: { categoryName: 'Nước giải khát' },
      });
    });
    it('UTC009: keeping the same name does not cascade', async () => {
      prisma.category.findFirst.mockResolvedValue(
        cat('cat_001', null, 'Đồ uống'),
      );
      await service.update(T, 'cat_001', { name: 'Đồ uống' } as never);
      expect(tx.product.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('UTC010: a category with children cannot be deleted', async () => {
      prisma.category.findFirst.mockResolvedValue(cat('cat_001', null));
      prisma.category.count.mockResolvedValue(2);
      const res = await messageOf(service.remove(T, 'cat_001'));
      expect(res.message).toBe(
        'Cannot delete this category: it still has 2 child categor(ies)',
      );
    });
    it('UTC011: a category still used by products cannot be deleted', async () => {
      prisma.category.findFirst.mockResolvedValue(cat('cat_002', null));
      prisma.product.count.mockResolvedValue(5);
      const res = await messageOf(service.remove(T, 'cat_002'));
      expect(res.message).toBe(
        'Cannot delete this category: 5 product(s) still use it',
      );
    });
    it('UTC012: an unused leaf category is deleted', async () => {
      prisma.category.findFirst.mockResolvedValue(cat('cat_007', null));
      await service.remove(T, 'cat_007');
      expect(prisma.category.delete).toHaveBeenCalledWith({
        where: { id: 'cat_007' },
      });
    });
  });

  describe('findTree', () => {
    it('UTC013: a category whose parent is missing is shown at the root', async () => {
      prisma.category.findMany.mockResolvedValue([
        cat('cat_a', null),
        cat('cat_orphan', 'cat_gone'),
      ]);
      const tree = await service.findTree(T);
      expect(tree.map((n) => n.id).sort()).toEqual(['cat_a', 'cat_orphan']);
    });
  });

  describe('findOne', () => {
    it('UTC014: the breadcrumbs list the ancestors from the root down', async () => {
      prisma.category.findFirst.mockResolvedValue({
        ...cat('cat_003', 'cat_002', 'Trà sữa đá xay'),
        parent: { id: 'cat_002', name: 'Trà sữa' },
      });
      prisma.category.findMany.mockResolvedValue([
        cat('cat_001', null, 'Đồ uống'),
        cat('cat_002', 'cat_001', 'Trà sữa'),
        cat('cat_003', 'cat_002', 'Trà sữa đá xay'),
      ]);
      const res = await service.findOne(T, 'cat_003');
      expect(res.breadcrumbs).toEqual([
        { id: 'cat_001', name: 'Đồ uống' },
        { id: 'cat_002', name: 'Trà sữa' },
      ]);
    });
  });

  describe('ancestorsOf', () => {
    it('UTC015: a cyclic parent chain stops after 20 levels', async () => {
      // 25 danh mục nối vòng tròn: mỗi cái là con của cái kế tiếp.
      const ring = Array.from({ length: 25 }, (_, i) =>
        cat(`c${i}`, `c${(i + 1) % 25}`),
      );
      prisma.category.findFirst.mockResolvedValue({
        ...ring[0],
        parent: null,
      });
      prisma.category.findMany.mockResolvedValue(ring);
      const res = await service.findOne(T, 'c0');
      expect(res.breadcrumbs).toHaveLength(20);
    });
  });
});
