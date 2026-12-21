import 'reflect-metadata';
import { AuditLogController } from './audit-logs.controller';
import { AuditLogService } from './audit-logs.service';

// Sheet Excel "AuditLogs" - UTC001-UTC012.
describe('Excel sheet AuditLogs', () => {
  let prisma: any;
  let service: AuditLogService;

  const whereOf = async (query: Record<string, unknown>) => {
    await service.findAllAdmin(query as never);
    return prisma.auditLog.findMany.mock.calls.at(-1)[0].where;
  };

  beforeEach(() => {
    prisma = {
      auditLog: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new AuditLogService(prisma);
  });

  it('UTC001: the user filter matches the name or the email', async () => {
    expect(await whereOf({ user: 'lan' })).toEqual({
      OR: [
        { userName: { contains: 'lan', mode: 'insensitive' } },
        { userEmail: { contains: 'lan', mode: 'insensitive' } },
      ],
    });
  });
  it('UTC002: action "all" does not filter by action', async () => {
    expect(await whereOf({ action: 'all' })).toEqual({});
  });
  it('UTC003: an action filter is upper-cased', async () => {
    expect(await whereOf({ action: 'create' })).toEqual({ action: 'CREATE' });
  });
  it('UTC004: resource "all" does not filter by resource', async () => {
    expect(await whereOf({ resource: 'all' })).toEqual({});
  });
  it('UTC005: a resource filter matches by containment', async () => {
    expect(await whereOf({ resource: 'product' })).toEqual({
      resource: { contains: 'product', mode: 'insensitive' },
    });
  });
  it('UTC006: a start date filters from that day', async () => {
    const where = await whereOf({ startDate: '2026-01-01' });
    expect(where.createdAt.gte).toEqual(new Date('2026-01-01'));
    expect(where.createdAt.lte).toBeUndefined();
  });
  it('UTC007: an end date filters up to the end of that day', async () => {
    const where = await whereOf({ endDate: '2026-01-31' });
    const end: Date = where.createdAt.lte;
    expect(end.getHours()).toBe(23);
    expect(end.getMinutes()).toBe(59);
    expect(end.getSeconds()).toBe(59);
  });
  it('UTC008: with an empty query the first page of 20 is returned', async () => {
    const res = await service.findAllAdmin({} as never);
    expect(prisma.auditLog.findMany.mock.calls[0][0]).toEqual(
      expect.objectContaining({ skip: 0, take: 20 }),
    );
    expect(res.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
    });
  });
  it('UTC009: the admin list is not restricted to a tenant', async () => {
    await service.findAllAdmin({} as never);
    expect(prisma.auditLog.findMany.mock.calls[0][0].where).not.toHaveProperty(
      'tenantId',
    );
  });
  it('UTC010: the tenant list is restricted to the given tenant', async () => {
    await service.findForTenant('TENANT-A', {} as never);
    expect(prisma.auditLog.findMany.mock.calls[0][0].where.tenantId).toBe(
      'TENANT-A',
    );
  });
  it('UTC011: a user filter that matches nothing returns an empty list', async () => {
    const res = await service.findAllAdmin({ user: 'khongtontai123' } as never);
    expect(res.data).toEqual([]);
    expect(res.pagination.total).toBe(0);
  });
  it('UTC012: the controller only exposes a read route', () => {
    const methods = Object.getOwnPropertyNames(
      AuditLogController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(methods).toEqual(['findAll']);
    // 0 = RequestMethod.GET.
    expect(
      Reflect.getMetadata('method', AuditLogController.prototype.findAll),
    ).toBe(0);
  });
});
