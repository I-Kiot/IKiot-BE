import { ConflictException, NotFoundException } from '@nestjs/common';
import { CustomerService } from './customers.service';

// Sheet Excel "Customers" - UTC001-UTC018.
describe('Excel sheet Customers', () => {
  let prisma: any;
  let service: CustomerService; 
  const TENANT = 'TEN-001';

  beforeEach(() => {
    prisma = {
      customer: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
      },
    };
    service = new CustomerService(prisma);
  });

  async function codeOf(run: Promise<unknown>) {
    return run.then(
      () => {
        throw new Error('expected rejection');
      },
      (e) => e,
    );
  }

  describe('create', () => {
    it('UTC001: a customer code already used in the tenant is refused', async () => {
      prisma.customer.findFirst.mockResolvedValue({ id: 'C1' });
      const error = await codeOf(
        service.create(TENANT, {
          name: 'Nguyễn Văn An',
          phone: '0911222333',
          customerCode: 'KH000005',
        } as never),
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse().message).toBe(
        'Customer code already exists: KH000005',
      );
      expect(prisma.customer.create).not.toHaveBeenCalled();
    });

    it('UTC002: a phone number already used (after normalization) is refused', async () => {
      prisma.customer.findFirst.mockResolvedValue({ id: 'C2' });
      const error = await codeOf(
        service.create(TENANT, {
          name: 'Trần Thị Bình',
          phone: '090.123.4567',
        } as never),
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse().message).toBe(
        'A customer with phone 0901234567 already exists',
      );
      expect(prisma.customer.findFirst.mock.calls[0][0].where.phone).toBe(
        '0901234567',
      );
    });

    it('UTC003: without a customerCode the next sequential code is generated', async () => {
      prisma.customer.findFirst.mockResolvedValue(null);
      prisma.customer.findMany.mockResolvedValue([
        { customerCode: 'KH000006' },
        { customerCode: 'KH000007' },
      ]);
      prisma.customer.create.mockImplementation(({ data }: any) => data);
      const result: any = await service.create(TENANT, {
        name: 'Lê Văn Cường',
        phone: '0933445566',
      } as never);
      expect(result.customerCode).toBe('KH000008');
      expect(result.phone).toBe('0933445566');
    });

    it('UTC004: a customer without a phone number is created', async () => {
      prisma.customer.findMany.mockResolvedValue([]);
      prisma.customer.findFirst.mockResolvedValue(null);
      prisma.customer.create.mockImplementation(({ data }: any) => data);
      const result: any = await service.create(TENANT, {
        name: 'Phạm Thị Dung',
      } as never);
      expect(result.name).toBe('Phạm Thị Dung');
      expect(result.phone).toBeUndefined();
      expect(result.customerCode).toBe('KH000001');
    });
  });

  describe('nextCustomerCode', () => {
    it('UTC005: five collisions in a row raise a ConflictException', async () => {
      prisma.customer.findMany.mockResolvedValue([
        { customerCode: 'KH000010' },
      ]);
      prisma.customer.findFirst.mockResolvedValue({ id: 'taken' });
      const error = await codeOf(
        service.create(TENANT, { name: 'Khách mới' } as never),
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse().message).toBe(
        'Could not allocate a customer code; please enter one',
      );
      const candidates = prisma.customer.findFirst.mock.calls.map(
        (c: any[]) => c[0].where.customerCode,
      );
      expect(candidates).toEqual([
        'KH000011',
        'KH000012',
        'KH000013',
        'KH000014',
        'KH000015',
      ]);
    });

    it('UTC006: a non-numeric code is skipped when finding the maximum', async () => {
      prisma.customer.findMany.mockResolvedValue([
        { customerCode: 'KH000005' },
        { customerCode: 'KH-VIP' },
        { customerCode: 'KH000007' },
      ]);
      prisma.customer.findFirst.mockResolvedValue(null);
      prisma.customer.create.mockImplementation(({ data }: any) => data);
      const result: any = await service.create(TENANT, {
        name: 'Khách mới',
      } as never);
      expect(result.customerCode).toBe('KH000008');
    });
  });

  describe('update', () => {
    it('UTC007: an unknown customer is not found', async () => {
      prisma.customer.findFirst.mockResolvedValue(null);
      const error = await codeOf(
        service.update(TENANT, 'cus_999999', { name: 'Test' } as never),
      );
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error.getResponse().message).toBe('Customer not found');
      expect(prisma.customer.update).not.toHaveBeenCalled();
    });

    it('UTC008: a customer code held by another customer is refused', async () => {
      prisma.customer.findFirst
        .mockResolvedValueOnce({ id: 'cus_001' })
        .mockResolvedValueOnce({ id: 'cus_003' });
      const error = await codeOf(
        service.update(TENANT, 'cus_001', {
          customerCode: 'KH000003',
        } as never),
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse().message).toBe(
        'Customer code already exists: KH000003',
      );
      expect(prisma.customer.findFirst.mock.calls[1][0].where.id).toEqual({
        not: 'cus_001',
      });
    });

    it('UTC009: omitting the phone leaves the phone untouched', async () => {
      prisma.customer.findFirst.mockResolvedValue({ id: 'cus_001' });
      prisma.customer.update.mockImplementation(({ data }: any) => data);
      const result: any = await service.update(TENANT, 'cus_001', {
        name: 'Nguyễn Văn An (đã cập nhật)',
      } as never);
      expect(result.name).toBe('Nguyễn Văn An (đã cập nhật)');
      expect(result.phone).toBeUndefined();
    });

    it('UTC010: an empty phone clears the stored phone', async () => {
      prisma.customer.findFirst.mockResolvedValue({ id: 'cus_001' });
      prisma.customer.update.mockImplementation(({ data }: any) => data);
      const result: any = await service.update(TENANT, 'cus_001', {
        phone: '',
      } as never);
      expect(result.phone).toBeNull();
    });

    it('UTC011: a phone number held by another customer is refused', async () => {
      prisma.customer.findFirst
        .mockResolvedValueOnce({ id: 'cus_001' })
        .mockResolvedValueOnce({ id: 'cus_002' });
      const error = await codeOf(
        service.update(TENANT, 'cus_001', { phone: '0902222222' } as never),
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse().message).toBe(
        'A customer with phone 0902222222 already exists',
      );
    });

    it('UTC012: keeping the customer’s own code is accepted', async () => {
      prisma.customer.findFirst
        .mockResolvedValueOnce({ id: 'cus_001' })
        .mockResolvedValueOnce(null);
      prisma.customer.update.mockImplementation(({ data }: any) => data);
      const result: any = await service.update(TENANT, 'cus_001', {
        customerCode: 'KH000001',
      } as never);
      expect(result.customerCode).toBe('KH000001');
    });
  });

  describe('remove', () => {
    it('UTC013: an existing customer is soft-deleted', async () => {
      prisma.customer.findFirst.mockResolvedValue({ id: 'cus_001' });
      await expect(service.remove(TENANT, 'cus_001')).resolves.toEqual({
        success: true,
      });
      expect(prisma.customer.update).toHaveBeenCalledWith({
        where: { id: 'cus_001' },
        data: { isDeleted: true },
      });
    });

    it('UTC014: an unknown customer is not found', async () => {
      prisma.customer.findFirst.mockResolvedValue(null);
      const error = await codeOf(service.remove(TENANT, 'cus_999999'));
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error.getResponse().message).toBe('Customer not found');
    });
  });

  describe('removeMany', () => {
    it('UTC015: only customers of the tenant are deleted', async () => {
      prisma.customer.updateMany.mockResolvedValue({ count: 1 });
      const result = await service.removeMany(TENANT, [
        'CUS-001',
        'CUS-ALIEN',
      ]);
      expect(result.deleted).toBe(1);
      expect(prisma.customer.updateMany).toHaveBeenCalledWith({
        where: {
          tenantId: TENANT,
          id: { in: ['CUS-001', 'CUS-ALIEN'] },
          isDeleted: false,
        },
        data: { isDeleted: true },
      });
    });
  });

  describe('findAll', () => {
    it('UTC016: filtering by branch lists customers with orders at that branch', async () => {
      prisma.customer.findMany.mockResolvedValue([
        {
          id: 'cus_001',
          orders: [
            {
              id: 'o1',
              grandTotal: '1500000',
              branch: { id: 'br_001', location: { name: 'CN Hà Nội' } },
              items: [{ productName: 'Ghế', quantity: '2', unitPrice: '750000' }],
            },
          ],
        },
      ]);
      prisma.customer.count.mockResolvedValue(1);
      const result: any = await service.findAll(TENANT, {
        branchId: 'br_001',
        page: 1,
        limit: 20,
      } as never);
      const args = prisma.customer.findMany.mock.calls[0][0];
      expect(args.where.orders).toEqual({
        some: { tenantId: TENANT, branchId: 'br_001' },
      });
      expect(args.include.orders.where).toEqual({ branchId: 'br_001' });
      expect(result.data).toHaveLength(1);
      expect(result.data[0].orders[0].grandTotal).toBe(1500000);
      expect(result.data[0].orders[0].items[0].quantity).toBe(2);
    });
  });

  describe('normalizePhone', () => {
    it('UTC017: separators are stripped, keeping digits only', async () => {
      prisma.customer.findFirst.mockResolvedValue({ id: 'cus_001' });
      await expect(
        service.findIdByPhone(TENANT, '090-123-4567'),
      ).resolves.toBe('cus_001');
      expect(prisma.customer.findFirst.mock.calls[0][0].where.phone).toBe(
        '0901234567',
      );
    });

    it('UTC018: an empty phone normalizes to undefined and no lookup is made', async () => {
      await expect(service.findIdByPhone(TENANT, '')).resolves.toBeNull();
      expect(prisma.customer.findFirst).not.toHaveBeenCalled();
    });
  });
});
