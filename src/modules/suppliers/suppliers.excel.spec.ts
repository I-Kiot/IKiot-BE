import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SupplierService } from './suppliers.service';
import { Prisma } from '../../../generated/prisma/client';

// Sheet Excel "Suppliers" (UTC001-UTC014).
const T = 'TEN-001';
const D = (n: number) => new Prisma.Decimal(n);
const user = { userId: 'U9', systemRole: 'TENANT_OWNER' } as never;

const messageOf = async (run: Promise<unknown>) => {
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

function setup() {
  const tx: any = {
    supplier: {
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: jest.fn(),
    },
    cashFlow: {
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ id: 'cf1', ...data }),
        ),
    },
    supplierDebtEntry: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma: any = {
    supplier: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ id: 's1', ...data }),
        ),
      delete: jest.fn().mockResolvedValue({ id: 'deleted' }),
    },
    productItemSupplier: { count: jest.fn().mockResolvedValue(0) },
    stockMovementRequest: { count: jest.fn().mockResolvedValue(0) },
    cashFlow: { count: jest.fn().mockResolvedValue(0) },
    productionRequest: { count: jest.fn().mockResolvedValue(0) },
    $transaction: jest.fn().mockImplementation((cb: any) => cb(tx)),
  };
  const notifications = {
    transactionRecipients: jest.fn().mockResolvedValue([]),
    notify: jest.fn().mockResolvedValue(undefined),
  };
  return {
    tx,
    prisma,
    notifications,
    service: new SupplierService(prisma, notifications as never),
  };
}

const supplier = (over: Record<string, unknown> = {}) => ({
  id: 'sup_001',
  tenantId: T,
  supplierName: 'Công ty TNHH NCC An Phát',
  type: 'GOODS',
  outstandingDebt: D(0),
  ...over,
});

describe('Excel sheet Suppliers', () => {
  describe('findOne', () => {
    it('UTC001: an unknown supplier is not found', async () => {
      const { service, prisma } = setup();
      prisma.supplier.findFirst.mockResolvedValue(null);
      const res = await messageOf(service.findOne(T, 'sup_999999'));
      expect(res.type).toBe(NotFoundException);
      expect(res.message).toBe('Supplier not found');
    });
  });

  describe('create', () => {
    it('UTC002: a supplier is created with zero debt and a default credit limit', async () => {
      const { service, prisma } = setup();
      await service.create(T, {
        supplierName: 'Công ty TNHH NCC An Phát',
        phoneNumber: '0988112233',
      } as never);
      const data = prisma.supplier.create.mock.calls[0][0].data;
      expect(data.outstandingDebt).toBe(0);
      expect(data.creditLimit).toBe(0);
      expect(data.type).toBe('GOODS');
    });
  });

  describe('remove', () => {
    it('UTC003: a supplier with outstanding debt cannot be deleted', async () => {
      const { service, prisma } = setup();
      prisma.supplier.findFirst.mockResolvedValue(
        supplier({ outstandingDebt: D(500000) }),
      );
      const res = await messageOf(service.remove(T, 'sup_001'));
      expect(res.type).toBe(BadRequestException);
      expect(res.message).toBe(
        'A supplier with outstanding debt cannot be deleted',
      );
      expect(prisma.supplier.delete).not.toHaveBeenCalled();
    });

    const blocked: [string, string, string][] = [
      ['UTC004', 'productItemSupplier', 'linked products'],
      ['UTC005', 'stockMovementRequest', 'a stock movement'],
      ['UTC006', 'cashFlow', 'a linked cash flow'],
    ];
    it.each(blocked)(
      '%s: a supplier with %s attached cannot be deleted',
      async (_id, table) => {
        const { service, prisma } = setup();
        prisma.supplier.findFirst.mockResolvedValue(supplier());
        prisma[table].count.mockResolvedValue(1);
        const res = await messageOf(service.remove(T, 'sup_001'));
        expect(res.type).toBe(BadRequestException);
        expect(res.message).toBe(
          'A supplier with goods or transactions cannot be deleted. You can stop using it instead.',
        );
        expect(prisma.supplier.delete).not.toHaveBeenCalled();
      },
    );

    it('UTC007: a supplier with nothing attached is deleted permanently', async () => {
      const { service, prisma } = setup();
      prisma.supplier.findFirst.mockResolvedValue(supplier({ id: 'sup_005' }));
      await service.remove(T, 'sup_005');
      expect(prisma.supplier.delete).toHaveBeenCalledWith({
        where: { id: 'sup_005' },
      });
    });
  });

  describe('payDebt', () => {
    const arrange = (debt: number, amount: number) => {
      const ctx = setup();
      ctx.tx.supplier.findFirst.mockResolvedValue(
        supplier({ id: 'sup_006', outstandingDebt: D(debt) }),
      );
      ctx.tx.supplier.findFirstOrThrow.mockResolvedValue(
        supplier({ id: 'sup_006', outstandingDebt: D(debt - amount) }),
      );
      return ctx;
    };

    it('UTC008: paying an unknown supplier is not found', async () => {
      const { service, tx } = setup();
      tx.supplier.findFirst.mockResolvedValue(null);
      const res = await messageOf(
        service.payDebt(T, user, 'sup_999999', { amount: 100000 } as never),
      );
      expect(res.type).toBe(NotFoundException);
      expect(res.message).toBe('Supplier not found');
    });

    it('UTC009: paying more than the debt is rejected', async () => {
      const { service, tx } = arrange(1000000, 0);
      tx.supplier.updateMany.mockResolvedValue({ count: 0 });
      const res = await messageOf(
        service.payDebt(T, user, 'sup_006', { amount: 1500000 } as never),
      );
      expect(res.type).toBe(BadRequestException);
      expect(res.message).toBe('The payment exceeds the outstanding debt');
      expect(tx.cashFlow.create).not.toHaveBeenCalled();
    });

    it('UTC010: paying exactly the debt leaves a zero balance', async () => {
      const { service, tx } = arrange(1000000, 1000000);
      const res: any = await service.payDebt(T, user, 'sup_006', {
        amount: 1000000,
      } as never);
      expect(res.supplier.outstandingDebt.toNumber()).toBe(0);
      expect(tx.supplierDebtEntry.create).toHaveBeenCalledTimes(1);
    });

    it('UTC011: without method or note the payment defaults to cash and a standard note', async () => {
      const { service, tx } = arrange(1000000, 400000);
      const res: any = await service.payDebt(T, user, 'sup_006', {
        amount: 400000,
      } as never);
      expect(res.supplier.outstandingDebt.toNumber()).toBe(600000);
      const data = tx.cashFlow.create.mock.calls[0][0].data;
      expect(data.paymentMethod).toBe('CASH');
      expect(data.description).toBe(
        'Thanh toán công nợ cho nhà cung cấp Công ty TNHH NCC An Phát',
      );
    });

    it('UTC012: no notification when the only owner is the paying user', async () => {
      const { service, notifications } = arrange(1000000, 200000);
      notifications.transactionRecipients.mockResolvedValue(['U9']);
      await service.payDebt(T, user, 'sup_006', { amount: 200000 } as never);
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('UTC013: both owners are notified when a non-owner pays', async () => {
      const { service, notifications } = arrange(1000000, 200000);
      notifications.transactionRecipients.mockResolvedValue(['O1', 'O2']);
      await service.payDebt(T, user, 'sup_006', { amount: 200000 } as never);
      expect(notifications.notify).toHaveBeenCalledTimes(1);
      expect(notifications.notify.mock.calls[0][0].recipientIds).toEqual([
        'O1',
        'O2',
      ]);
    });
  });

  describe('findAll', () => {
    it('UTC014: hasDebt filters to suppliers that still owe', async () => {
      const { service, prisma } = setup();
      await service.findAll(T, { page: 1, limit: 20, hasDebt: true } as never);
      expect(prisma.supplier.findMany.mock.calls[0][0].where).toEqual({
        tenantId: T,
        outstandingDebt: { gt: 0 },
      });
    });
  });
});
