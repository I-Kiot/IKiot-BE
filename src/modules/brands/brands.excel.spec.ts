import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BrandService } from './brands.service';

// Sheet Excel "Brands" - UTC001-UTC006.
describe('Excel sheet Brands', () => {
  const T = 'T1';
  let prisma: any;
  let service: BrandService;

  beforeEach(() => {
    prisma = {
      brand: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
        update: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
        delete: jest.fn().mockResolvedValue({}),
      },
      product: { count: jest.fn().mockResolvedValue(0) },
    };
    service = new BrandService(prisma);
  });

  const body = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (error) {
      return {
        type: (error as Error).constructor,
        message: (
          (error as NotFoundException).getResponse() as { message: string }
        ).message,
      };
    }
    throw new Error('expected rejection');
  };

  it('UTC001: an unknown brand is not found', async () => {
    prisma.brand.findFirst.mockResolvedValue(null);
    const res = await body(service.findOne(T, 'brand_99999999'));
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Brand not found');
  });
  it('UTC002: a brand is created for the tenant', async () => {
    const res: any = await service.create(T, { name: 'Gỗ Igm' } as never);
    expect(res).toEqual({ name: 'Gỗ Igm', tenantId: T });
  });
  it('UTC003: updating an unknown brand is not found', async () => {
    prisma.brand.findFirst.mockResolvedValue(null);
    const res = await body(
      service.update(T, 'brand_99999999', { name: 'Gỗ thông' } as never),
    );
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Brand not found');
    expect(prisma.brand.update).not.toHaveBeenCalled();
  });
  it('UTC004: a brand used by products cannot be deleted', async () => {
    prisma.brand.findFirst.mockResolvedValue({ id: 'brand_001' });
    prisma.product.count.mockResolvedValue(3);
    const res = await body(service.remove(T, 'brand_001'));
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe(
      'Cannot delete this brand: 3 product(s) still use it',
    );
  });
  it('UTC005: an unused brand is deleted', async () => {
    prisma.brand.findFirst.mockResolvedValue({ id: 'brand_002' });
    await service.remove(T, 'brand_002');
    expect(prisma.brand.delete).toHaveBeenCalledWith({
      where: { id: 'brand_002' },
    });
  });
  it('UTC006: the search text filters brands by name, case-insensitively', async () => {
    await service.findAll(T, { search: 'coca', page: 1, limit: 20 } as never);
    expect(prisma.brand.findMany.mock.calls[0][0].where).toEqual({
      tenantId: T,
      name: { contains: 'coca', mode: 'insensitive' },
    });
  });
});
