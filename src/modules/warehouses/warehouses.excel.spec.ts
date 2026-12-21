import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WarehouseService } from './warehouses.service';
import { SubscriptionService } from '../subscriptions/subscriptions.service';

// Sheet Excel "InventoryLocations" (UTC001-UTC007) - kho, dùng chung LocationService.
const owner = { userId: 'U1', systemRole: 'TENANT_OWNER' } as never;
const T = 'TEN-001';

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

function setup(max = 3, current = 0) {
  const prisma: any = {
    location: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(current),
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ ...data, type: 'WAREHOUSE', manager: null }),
        ),
      update: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'wh',
          type: 'WAREHOUSE',
          manager: null,
          ...data,
        }),
      ),
    },
    user: {
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    inventory: { count: jest.fn().mockResolvedValue(0) },
    stockMovementRequest: { count: jest.fn().mockResolvedValue(0) },
    order: { count: jest.fn().mockResolvedValue(0) },
    fulfillment: { count: jest.fn().mockResolvedValue(0) },
    productionRequest: { count: jest.fn().mockResolvedValue(0) },
    orderReturn: { count: jest.fn().mockResolvedValue(0) },
    cashDrawerSession: { count: jest.fn().mockResolvedValue(0) },
    workingSchedule: { count: jest.fn().mockResolvedValue(0) },
    salesChannel: { count: jest.fn().mockResolvedValue(0) },
    $transaction: jest
      .fn()
      .mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const real = SubscriptionService.prototype.assertQuota;
  const subscriptions = {
    assertQuota: jest.fn().mockImplementation((...args: unknown[]) =>
      real.apply(
        {
          requireActiveSubscription: async () => ({
            quotaSnapshotMaxWarehouses: max,
          }),
        } as never,
        args as never,
      ),
    ),
  };
  return {
    prisma,
    service: new WarehouseService(prisma, subscriptions as never),
  };
}

const row = (over: Record<string, unknown> = {}) => ({
  id: 'wh_001',
  tenantId: T,
  type: 'WAREHOUSE',
  status: 'ACTIVE',
  name: 'Kho',
  manager: null,
  ...over,
});

describe('Excel sheet InventoryLocations', () => {
  it('UTC001: a warehouse is created while the quota allows it', async () => {
    const { service, prisma } = setup(3, 1);
    const res: any = await service.create(T, {
      name: 'Kho Trung tâm Q7',
      address: 'Đường Nguyễn Văn Linh, P.Tân Phong, Q7, TP.HCM',
    } as never);
    expect(res.name).toBe('Kho Trung tâm Q7');
    expect(prisma.location.create).toHaveBeenCalledTimes(1);
  });

  it('UTC002: a warehouse cannot be created at the plan quota', async () => {
    const { service, prisma } = setup(3, 3);
    const res = await messageOf(
      service.create(T, {
        name: 'Kho Bắc Ninh',
        address: 'KCN Yên Phong, Bắc Ninh',
      } as never),
    );
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe(
      'The plan limit for warehouses has been reached (max 3, currently 3). Please upgrade.',
    );
    expect(prisma.location.create).not.toHaveBeenCalled();
  });

  it('UTC003: an unknown warehouse is not found', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(null);
    const res = await messageOf(service.findOne(owner, T, 'wh_999999'));
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Warehouse not found');
  });

  it('UTC004: an employee posted elsewhere cannot be appointed', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row());
    prisma.user.findFirst.mockResolvedValue({
      id: 'stf_040',
      locationId: 'br_other',
    });
    const res = await messageOf(service.assignManager(T, 'wh_001', 'stf_040'));
    expect(res.message).toBe(
      'This employee is posted somewhere else. Move them to this warehouse before appointing them.',
    );
  });

  it('UTC005: an unposted active employee is appointed and keeps the warehouseId key', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row());
    prisma.user.findFirst.mockResolvedValue({
      id: 'stf_041',
      locationId: null,
    });
    prisma.location.update.mockResolvedValue({
      ...row(),
      manager: { id: 'stf_041' },
    });
    const res: any = await service.assignManager(T, 'wh_001', 'stf_041');
    expect(res).toEqual({ warehouseId: 'wh_001', manager: { id: 'stf_041' } });
  });

  it('UTC006: a warehouse with posted employees cannot be deleted', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row({ id: 'wh_002' }));
    prisma.user.count.mockResolvedValue(2);
    const res = await messageOf(service.remove(T, 'wh_002'));
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe(
      'Cannot delete this warehouse while it still has related data: 2 STAFF.',
    );
  });

  it('UTC007: a warehouse with no employees is soft-deleted', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row({ id: 'wh_003' }));
    await service.remove(T, 'wh_003');
    expect(prisma.location.update.mock.calls[0][0].data).toMatchObject({
      status: 'DELETED',
      managerId: null,
    });
  });
});
