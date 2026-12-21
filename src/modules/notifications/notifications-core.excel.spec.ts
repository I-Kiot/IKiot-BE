import { Logger, NotFoundException } from '@nestjs/common';
import { NotificationService } from './notifications.service';

// Sheet Excel "Notifications" - notify, notifySystem, managersOfLocation, markRead, registerDeviceToken (UTC001-UTC016).
describe('Excel sheet Notifications - core', () => {
  let prisma: any;
  let realtime: any;
  let push: any;
  let service: NotificationService;
  let logSpy: jest.SpyInstance;
  const user = { userId: 'USR-010', tenantId: 'TENANT-A' } as never;
  const content = {
    type: 'ORDER_CREATED',
    title: 'Đơn hàng mới',
    description: 'Đơn DH-00123 vừa được tạo',
  } as never;

  beforeEach(() => {
    prisma = {
      notification: {
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 'n', ...data }),
          ),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      location: { findMany: jest.fn().mockResolvedValue([]) },
      user: {
        // Truy vấn chủ shop có systemRole; truy vấn manager đang ACTIVE thì không.
        findMany: jest
          .fn()
          .mockImplementation(({ where }) =>
            Promise.resolve(
              where.systemRole ? [{ id: 'OWN-1', tenantId: 'TENANT-A' }] : [],
            ),
          ),
      },
      userFcmToken: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    realtime = { emitToRoom: jest.fn() };
    push = { sendToUsers: jest.fn().mockResolvedValue(undefined) };
    service = new NotificationService(prisma, realtime, push);
    logSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => logSpy.mockRestore());

  describe('notify', () => {
    it('UTC001: null, undefined and duplicate recipients collapse to one notification', async () => {
      const res = await service.notify({
        tenantId: 'TENANT-A',
        recipientIds: [null, undefined, 'USR-010', 'USR-010'],
        ...(content as object),
      } as never);
      expect(res).toEqual({ notified: 1 });
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it('UTC002: with no valid recipient nothing is created', async () => {
      const res = await service.notify({
        tenantId: 'TENANT-A',
        recipientIds: [null, undefined],
        ...(content as object),
      } as never);
      expect(res).toEqual({ notified: 0 });
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('UTC003: a failing database write is swallowed and logged', async () => {
      prisma.notification.create.mockRejectedValue(new Error('transient'));
      const res = await service.notify({
        tenantId: 'TENANT-A',
        recipientIds: ['USR-010'],
        ...(content as object),
      } as never);
      expect(res).toEqual({ notified: 0 });
      expect(logSpy.mock.calls[0][0]).toBe('Failed to notify (ORDER_CREATED)');
    });
  });

  describe('notifySystem', () => {
    it('UTC004: a failing write does not surface an error', async () => {
      prisma.notification.create.mockRejectedValue(new Error('db down'));
      await expect(
        service.notifySystem({
          type: 'SYSTEM_MAINTENANCE',
          title: 'Bảo trì hệ thống',
          description: 'Hệ thống bảo trì 23:00-24:00 ngày 30/10/2026',
        } as never),
      ).resolves.toBeUndefined();
      expect(realtime.emitToRoom).not.toHaveBeenCalled();
    });
  });

  describe('managersOfLocation', () => {
    const locationOf = (managerId: string | null, id = 'LOC-01') => ({
      id,
      tenantId: 'TENANT-A',
      managerId,
    });
    const args = { tenantId: 'TENANT-A', locationId: 'LOC-01' };

    it('UTC005: a branch without a manager falls back to the shop owners', async () => {
      prisma.location.findMany.mockResolvedValue([locationOf(null)]);
      expect(await service.managersOfLocation(args)).toEqual(['OWN-1']);
    });

    it('UTC006: a locked manager is skipped and the owners are returned', async () => {
      prisma.location.findMany.mockResolvedValue([locationOf('MGR-1')]);
      // findMany các manager ACTIVE trả rỗng (đã bị khoá).
      expect(await service.managersOfLocation(args)).toEqual(['OWN-1']);
    });

    it('UTC007: an active warehouse manager is returned alone', async () => {
      prisma.location.findMany.mockResolvedValue([
        locationOf('MGR-2', 'WH-01'),
      ]);
      prisma.user.findMany.mockImplementation(({ where }: any) =>
        Promise.resolve(where.systemRole ? [] : [{ id: 'MGR-2' }]),
      );
      expect(
        await service.managersOfLocation({
          tenantId: 'TENANT-A',
          locationId: 'WH-01',
        }),
      ).toEqual(['MGR-2']);
    });

    it('UTC008: no location means the shop owners', async () => {
      expect(
        await service.managersOfLocation({
          tenantId: 'TENANT-A',
          locationId: null,
        }),
      ).toEqual(['OWN-1']);
      expect(prisma.location.findMany).not.toHaveBeenCalled();
    });
  });

  // approversOf và displayName không còn trong NotificationService (bản hiện tại gom người nhận về managersOfLocation).
  describe('approversOf (removed from the service)', () => {
    it.skip('UTC009: the other manager approves, the requester is dropped', () =>
      undefined);
    it.skip('UTC010: the only manager as requester escalates to the shop owner', () =>
      undefined);
  });
  describe('displayName (removed from the service)', () => {
    it.skip('UTC011: an unknown user shows the default name', () => undefined);
    it.skip('UTC012: a user with only an email shows the email', () =>
      undefined);
    it.skip('UTC013: a user with no identity shows the default name', () =>
      undefined);
  });

  describe('markRead', () => {
    it('UTC014: a notification not in the inbox is not found', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.markRead(user, 'NOTI-999')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.markRead(user, 'NOTI-999')).rejects.toMatchObject({
        response: { message: 'Notification not found' },
      });
    });

    it('UTC015: an unread notification of the user is marked read', async () => {
      await expect(service.markRead(user, 'NOTI-001')).resolves.toEqual({
        success: true,
      });
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'NOTI-001',
          tenantId: 'TENANT-A',
          OR: [{ recipientId: 'USR-010' }, { recipientId: null }],
        },
        data: { isRead: true },
      });
    });
  });

  describe('registerDeviceToken', () => {
    it('UTC016: a token held by another user is moved to the new user', async () => {
      await service.registerDeviceToken('USR-020', 'fcm-tok-9f82ab');
      expect(prisma.userFcmToken.deleteMany).toHaveBeenCalledWith({
        where: { token: 'fcm-tok-9f82ab' },
      });
      expect(prisma.userFcmToken.create).toHaveBeenCalledWith({
        data: {
          userId: 'USR-020',
          token: 'fcm-tok-9f82ab',
          userAgent: undefined,
        },
      });
    });
  });
});
