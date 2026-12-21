import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BranchService } from '../branches/branches.service';
import { SubscriptionService } from '../subscriptions/subscriptions.service';

// Sheets Excel "Branches" (UTC001-UTC007) và "Locations" (UTC001-UTC015) - dùng chung LocationService.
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

function setup(maxBranches = 5, currentBranches = 0) {
  const prisma: any = {
    location: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(currentBranches),
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ ...data, type: 'BRANCH', manager: null }),
        ),
      update: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'loc',
          type: 'BRANCH',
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
            quotaSnapshotMaxBranches: maxBranches,
          }),
        } as never,
        args as never,
      ),
    ),
  };
  return {
    prisma,
    service: new BranchService(prisma, subscriptions as never),
  };
}

const row = (over: Record<string, unknown> = {}) => ({
  id: 'br_001',
  tenantId: T,
  type: 'BRANCH',
  status: 'ACTIVE',
  name: 'Chi nhánh',
  manager: null,
  ...over,
});

describe('Excel sheet Branches', () => {
  it('UTC001: a branch is created while the quota allows it', async () => {
    const { service, prisma } = setup(5, 2);
    const res: any = await service.create(T, {
      name: 'Chi nhánh Quận 1',
      address: '12 Nguyễn Huệ, Phường Bến Nghé, Q1, TP.HCM',
      phoneNumber: ['0901234567'],
    });
    expect(res.name).toBe('Chi nhánh Quận 1');
    expect(res.phoneNumber).toEqual(['0901234567']);
    expect(prisma.location.create).toHaveBeenCalledTimes(1);
  });

  it('UTC002: a branch cannot be created once the plan quota is reached', async () => {
    const { service, prisma } = setup(5, 5);
    const res = await messageOf(
      service.create(T, { name: 'Chi nhánh Quận 3', address: '45 Võ Văn Tần' }),
    );
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe(
      'The plan limit for branches has been reached (max 5, currently 5). Please upgrade.',
    );
    expect(prisma.location.create).not.toHaveBeenCalled();
  });

  it('UTC003: an unknown branch is not found', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(null);
    const res = await messageOf(
      service.findOne(owner, T, 'br_99999999-0000-0000-0000-000000000000'),
    );
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Branch not found');
  });

  it('UTC004: a branch with posted employees cannot be deleted', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row());
    prisma.user.count.mockResolvedValue(1);
    const res = await messageOf(service.remove(T, 'br_001'));
    expect(res.message).toBe(
      'Cannot delete this branch while it still has related data: 1 STAFF.',
    );
  });

  it('UTC005: an active, unposted employee is appointed manager', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row());
    prisma.user.findFirst.mockResolvedValue({
      id: 'stf_020',
      locationId: null,
    });
    prisma.location.update.mockResolvedValue({
      ...row(),
      manager: { id: 'stf_020' },
    });
    const res: any = await service.assignManager(T, 'br_001', 'stf_020');
    expect(res).toEqual({ branchId: 'br_001', manager: { id: 'stf_020' } });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'stf_020' },
      data: { locationId: 'br_001' },
    });
  });

  it('UTC006: an employee posted elsewhere cannot be appointed', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row());
    prisma.user.findFirst.mockResolvedValue({
      id: 'stf_021',
      locationId: 'br_other',
    });
    const res = await messageOf(service.assignManager(T, 'br_001', 'stf_021'));
    expect(res.message).toBe(
      'This employee is posted somewhere else. Move them to this branch before appointing them.',
    );
  });

  it('UTC007: a branch with no employees is soft-deleted', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(row({ id: 'br_002' }));
    await service.remove(T, 'br_002');
    expect(prisma.location.update.mock.calls[0][0].data).toMatchObject({
      status: 'DELETED',
      managerId: null,
    });
  });
});

describe('Excel sheet Locations', () => {
  const query = (over: Record<string, unknown> = {}) =>
    ({ page: 1, limit: 20, ...over }) as never;

  describe('findAll', () => {
    it('UTC001: without a status filter deleted branches are hidden', async () => {
      const { service, prisma } = setup();
      await service.findAll(owner, T, query());
      expect(prisma.location.findMany.mock.calls[0][0].where.status).toEqual({
        not: 'DELETED',
      });
    });
    it('UTC002: asking for DELETED lists the deleted branches', async () => {
      const { service, prisma } = setup();
      await service.findAll(owner, T, query({ status: 'DELETED' }));
      expect(prisma.location.findMany.mock.calls[0][0].where.status).toBe(
        'DELETED',
      );
    });
  });

  it('UTC003: an unknown location is not found', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(null);
    const res = await messageOf(service.findOne(owner, T, 'loc_999999'));
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Branch not found');
  });

  describe('create', () => {
    it('UTC004: the quota blocks a new branch at the plan limit', async () => {
      const { service } = setup(3, 3);
      const res = await messageOf(
        service.create(T, {
          name: 'Kho Bình Dương',
          address: 'Khu CN VSIP 1, Thuận An, Bình Dương',
        }),
      );
      expect(res.message).toBe(
        'The plan limit for branches has been reached (max 3, currently 3). Please upgrade.',
      );
    });
    it('UTC005: a branch without a phone number is created with an empty phone list', async () => {
      const { service } = setup(3, 1);
      const res: any = await service.create(T, {
        name: 'Chi nhánh Thủ Đức',
        address: '99 Võ Văn Ngân, TP.Thủ Đức',
      });
      expect(res.phoneNumber).toEqual([]);
    });
  });

  it('UTC006: a branch of another tenant cannot be updated', async () => {
    const { service, prisma } = setup();
    prisma.location.findFirst.mockResolvedValue(null);
    const res = await messageOf(service.update(T, 'loc_777', { name: 'Hack' }));
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Branch not found');
    expect(prisma.location.update).not.toHaveBeenCalled();
  });

  describe('remove', () => {
    it('UTC007: an already deleted branch cannot be deleted again', async () => {
      const { service, prisma } = setup();
      prisma.location.findFirst.mockResolvedValue(row({ status: 'DELETED' }));
      const res = await messageOf(service.remove(T, 'loc_003'));
      expect(res.type).toBe(BadRequestException);
      expect(res.message).toBe('This branch has already been deleted');
    });
    it('UTC008: a branch with three employees cannot be deleted', async () => {
      const { service, prisma } = setup();
      prisma.location.findFirst.mockResolvedValue(row({ id: 'loc_004' }));
      prisma.user.count.mockResolvedValue(3);
      const res = await messageOf(service.remove(T, 'loc_004'));
      expect(res.message).toBe(
        'Cannot delete this branch while it still has related data: 3 STAFF.',
      );
    });
    it('UTC009: a branch with no employees is marked deleted', async () => {
      const { service, prisma } = setup();
      prisma.location.findFirst.mockResolvedValue(row({ id: 'loc_005' }));
      await service.remove(T, 'loc_005');
      expect(prisma.location.update.mock.calls[0][0].data.status).toBe(
        'DELETED',
      );
    });
  });

  describe('appointManager', () => {
    const appoint = (service: BranchService, staffId: string, loc = 'br_001') =>
      service.assignManager(T, loc, staffId);

    it('UTC010: a deleted branch is not found', async () => {
      const { service, prisma } = setup();
      prisma.location.findFirst.mockResolvedValue(null);
      const res = await messageOf(appoint(service, 'stf_030', 'loc_006'));
      expect(res.type).toBe(NotFoundException);
      expect(res.message).toBe('Branch not found');
      expect(prisma.location.findFirst.mock.calls[0][0].where.status).toEqual({
        not: 'DELETED',
      });
    });
    it('UTC011: an inactive or foreign employee cannot be appointed', async () => {
      const { service, prisma } = setup();
      prisma.location.findFirst.mockResolvedValue(row());
      prisma.user.findFirst.mockResolvedValue(null);
      const res = await messageOf(appoint(service, 'stf_999'));
      expect(res.message).toBe(
        'The appointee must be an active employee of this shop',
      );
    });
    it.each([
      ['UTC012', 'stf_031', 'br_other'],
      ['UTC013', 'stf_032', 'wh_001'],
    ])(
      '%s: an employee posted at %s elsewhere is refused',
      async (_id, staffId, postedAt) => {
        const { service, prisma } = setup();
        prisma.location.findFirst.mockResolvedValue(row());
        prisma.user.findFirst.mockResolvedValue({
          id: staffId,
          locationId: postedAt,
        });
        const res = await messageOf(appoint(service, staffId));
        expect(res.message).toBe(
          'This employee is posted somewhere else. Move them to this branch before appointing them.',
        );
      },
    );
    it('UTC014: an employee already posted to this branch can be appointed again', async () => {
      const { service, prisma } = setup();
      prisma.location.findFirst.mockResolvedValue(row());
      prisma.user.findFirst.mockResolvedValue({
        id: 'stf_033',
        locationId: 'br_001',
      });
      prisma.location.update.mockResolvedValue({
        ...row(),
        manager: { id: 'stf_033' },
      });
      await expect(appoint(service, 'stf_033')).resolves.toEqual({
        branchId: 'br_001',
        manager: { id: 'stf_033' },
      });
    });
    it('UTC015: an employee with no posting is appointed and returned as the manager', async () => {
      const { service, prisma } = setup();
      prisma.location.findFirst.mockResolvedValue(row());
      prisma.user.findFirst.mockResolvedValue({
        id: 'stf_034',
        locationId: null,
      });
      prisma.location.update.mockResolvedValue({
        ...row(),
        manager: { id: 'stf_034' },
      });
      const res: any = await appoint(service, 'stf_034');
      expect(res.manager).toEqual({ id: 'stf_034' });
      expect(prisma.location.update.mock.calls[0][0].data).toEqual({
        managerId: 'stf_034',
      });
    });
  });
});
