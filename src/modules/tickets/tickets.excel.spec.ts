import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { TicketService } from './tickets.service';

// Sheet Excel "Tickets" - UTC001-UTC013.
describe('Excel sheet Tickets', () => {
  const T = 'TENANT-A';
  let prisma: any;
  let notifications: Record<string, jest.Mock>;
  let realtime: { emitToRoom: jest.Mock };
  let service: TicketService;

  const staff = (userId: string, tenantId = T) =>
    ({
      userId,
      tenantId,
      systemRole: 'STAFF',
      displayName: 'Nhân viên',
      phoneNumber: '0900000000',
    }) as never;
  const admin = {
    userId: 'USR-001',
    tenantId: 'PLATFORM',
    systemRole: 'ADMIN',
    displayName: 'Admin',
    phoneNumber: '0900000001',
  } as never;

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

  beforeEach(() => {
    prisma = {
      tenant: {
        findUnique: jest.fn().mockResolvedValue({ name: 'Nội thất An' }),
      },
      ticket: {
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 'TK1', tenantId: T, ...data }),
          ),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest
          .fn()
          .mockImplementation(({ where, data }) =>
            Promise.resolve({
              id: where.id,
              tenantId: T,
              title: 'Vé',
              ...data,
            }),
          ),
      },
    };
    notifications = {
      notifySystem: jest.fn().mockResolvedValue(undefined),
      tenantOwners: jest.fn().mockResolvedValue(['O1']),
      notify: jest.fn().mockResolvedValue(undefined),
    };
    realtime = { emitToRoom: jest.fn() };
    service = new TicketService(
      prisma,
      notifications as never,
      realtime as never,
    );
  });

  it('UTC001: a ticket without a priority gets the default priority and is OPEN', async () => {
    const res: any = await service.create(T, staff('USR-010'), {
      title: 'Không đăng nhập được',
      description:
        'Nhập đúng mật khẩu nhưng hệ thống báo sai thông tin đăng nhập',
    } as never);
    expect(res.status).toBe('OPEN');
    expect(res.priority).toBe('MEDIUM');
    expect(res.messages.create[0].message).toContain('Nhập đúng mật khẩu');
    expect(notifications.notifySystem).toHaveBeenCalled();
    expect(realtime.emitToRoom).toHaveBeenCalledWith(
      'admin',
      'ticket-update',
      res,
    );
  });

  it('UTC002: an URGENT ticket keeps its priority', async () => {
    const res: any = await service.create(T, staff('USR-010'), {
      title: 'Máy in hoá đơn không hoạt động',
      description: 'Máy in không nhận lệnh in từ 08:00 sáng nay',
      priority: 'URGENT',
    } as never);
    expect(res.priority).toBe('URGENT');
  });

  it('UTC003: replying to an unknown ticket is not found', async () => {
    prisma.ticket.findFirst.mockResolvedValue(null);
    const res = await body(
      service.replyMine(T, staff('USR-010'), 'TICKET-999', {
        message: 'x',
      } as never),
    );
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Support ticket not found');
  });

  it('UTC004: a closed ticket cannot be replied to', async () => {
    prisma.ticket.findFirst.mockResolvedValue({ status: 'CLOSED' });
    const res = await body(
      service.replyMine(T, staff('USR-010'), 'TICKET-001', {
        message: 'Vấn đề vẫn chưa được giải quyết, xin hỗ trợ lại',
      } as never),
    );
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe('A closed ticket cannot be replied to');
  });

  it('UTC005: a shop reply on an IN_PROGRESS ticket reopens it', async () => {
    prisma.ticket.findFirst.mockResolvedValue({ status: 'IN_PROGRESS' });
    const res: any = await service.replyMine(
      T,
      staff('USR-010'),
      'TICKET-002',
      {
        message: 'Em đã thử lại theo hướng dẫn, nhưng vẫn báo lỗi như cũ',
      } as never,
    );
    expect(res.status).toBe('OPEN');
    expect(realtime.emitToRoom).toHaveBeenCalledWith(
      'admin',
      'ticket-update',
      res,
    );
  });

  it('UTC006: an admin reply moves even a closed ticket to IN_PROGRESS', async () => {
    prisma.ticket.findUnique.mockResolvedValue({ id: 'TICKET-003' });
    const res: any = await service.replyAdmin(admin, 'TICKET-003', {
      message: 'Chúng tôi đã khắc phục sự cố, bạn vui lòng kiểm tra lại giúp',
    } as never);
    expect(res.status).toBe('IN_PROGRESS');
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: T, recipientIds: ['O1'] }),
    );
  });

  it('UTC007: an admin can close an OPEN ticket', async () => {
    prisma.ticket.findUnique.mockResolvedValue({ id: 'TICKET-004' });
    const res: any = await service.closeAdmin('TICKET-004');
    expect(res.status).toBe('CLOSED');
  });

  describe('findOne', () => {
    it('UTC008: an admin can view any ticket', async () => {
      prisma.ticket.findUnique.mockResolvedValue({
        id: 'TICKET-005',
        tenantId: T,
      });
      await expect(service.findOne(admin, 'TICKET-005')).resolves.toEqual({
        id: 'TICKET-005',
        tenantId: T,
      });
    });
    it('UTC009: a user of another shop has no access to the ticket', async () => {
      prisma.ticket.findUnique.mockResolvedValue({
        id: 'TICKET-005',
        tenantId: T,
      });
      const res = await body(
        service.findOne(staff('USR-010', 'TENANT-B'), 'TICKET-005'),
      );
      expect(res.type).toBe(ForbiddenException);
      expect(res.message).toBe('You have no access to this support ticket');
    });
    it('UTC010: a user of the same shop sees the ticket with its messages', async () => {
      prisma.ticket.findUnique.mockResolvedValue({
        id: 'TICKET-006',
        tenantId: T,
        messages: [{ message: 'a' }, { message: 'b' }],
      });
      const res: any = await service.findOne(staff('USR-010'), 'TICKET-006');
      expect(res.messages).toHaveLength(2);
      expect(prisma.ticket.findUnique.mock.calls[0][0].include).toEqual({
        messages: { orderBy: { createdAt: 'asc' } },
      });
    });
  });

  describe('remove', () => {
    it('UTC011: deleting an unknown ticket is not found', async () => {
      prisma.ticket.findUnique.mockResolvedValue(null);
      const res = await body(service.remove(staff('USR-010'), 'TICKET-999'));
      expect(res.type).toBe(NotFoundException);
      expect(res.message).toBe('Support ticket not found');
    });
    it('UTC012: a user of another shop cannot delete the ticket', async () => {
      prisma.ticket.findUnique.mockResolvedValue({ tenantId: T });
      const res = await body(
        service.remove(staff('USR-010', 'TENANT-B'), 'TICKET-007'),
      );
      expect(res.type).toBe(ForbiddenException);
      expect(res.message).toBe('You have no access to this support ticket');
      expect(prisma.ticket.update).not.toHaveBeenCalled();
    });
    it('UTC013: a user of the same shop hides the ticket (soft delete)', async () => {
      prisma.ticket.findUnique.mockResolvedValue({ tenantId: T });
      const res: any = await service.remove(staff('USR-010'), 'TICKET-008');
      expect(res.message).toBe('Đã xoá yêu cầu hỗ trợ');
      expect(prisma.ticket.update.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ isDeletedByTenant: true }),
      );
      expect(realtime.emitToRoom).toHaveBeenCalledWith(
        `tenant:${T}`,
        'ticket-delete',
        { id: 'TICKET-008' },
      );
    });
  });
});
