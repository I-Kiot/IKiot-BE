import { ConflictException, NotFoundException } from '@nestjs/common';
import { RolesService } from './roles.service';

// Sheet Excel "Roles" - UTC001-UTC013.
describe('Excel sheet Roles', () => {
  const T = 'T1';
  let prisma: any;
  let tx: any;
  let service: RolesService;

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
    tx = {
      rolePermission: {
        deleteMany: jest.fn().mockResolvedValue({}),
        createMany: jest.fn().mockResolvedValue({}),
      },
      role: {
        update: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
      },
    };
    prisma = {
      role: {
        findFirst: jest.fn(),
        create: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
        delete: jest.fn().mockResolvedValue({}),
      },
      permissionCatalog: { findMany: jest.fn() },
      user: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      rolePermission: { deleteMany: jest.fn() },
      $transaction: jest
        .fn()
        .mockImplementation((arg) =>
          typeof arg === 'function' ? arg(tx) : Promise.all(arg),
        ),
    };
    service = new RolesService(prisma);
  });

  it('UTC001: an unknown role is not found', async () => {
    prisma.role.findFirst.mockResolvedValue(null);
    const res = await body(service.findOne(T, 'ROLE-999'));
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Role not found');
  });

  it('UTC002: an existing role is returned with its permissions', async () => {
    prisma.role.findFirst.mockResolvedValue({
      id: 'ROLE-001',
      name: 'Thu ngân',
      permissions: [{ resource: 'orders', action: 'view' }],
    });
    const res = await service.findOne(T, 'ROLE-001');
    expect(res.name).toBe('Thu ngân');
    expect(res.permissions).toEqual([{ resource: 'orders', action: 'view' }]);
  });

  it('UTC003: the catalog hides the permissions every staff member gets automatically', async () => {
    prisma.permissionCatalog.findMany.mockResolvedValue([
      { resource: 'products', action: 'read' },
      { resource: 'stock_movements', action: 'approve' },
    ]);
    await expect(service.permissionCatalog()).resolves.toEqual([
      { resource: 'stock_movements', action: 'approve' },
    ]);
  });

  it('UTC004: a created role drops the permissions it already gets by default', async () => {
    prisma.role.findFirst.mockResolvedValue(null);
    const res: any = await service.create(T, {
      name: 'Nhân viên bán hàng',
      description: 'Role mặc định cho thu ngân',
      permissions: [
        { resource: 'products', action: 'read' },
        { resource: 'orders', action: 'view' },
      ],
    } as never);
    expect(res.permissions.create).toEqual([
      { resource: 'orders', action: 'view' },
    ]);
  });

  it('UTC005: a (resource, action) pair outside the catalog is handled by DTO validation, not the service', async () => {
    // Việc từ chối cặp quyền lạ nằm ở lớp validate DTO (IsPermissionPair); service chỉ lưu những gì đã qua validate.
    prisma.role.findFirst.mockResolvedValue(null);
    const res: any = await service.create(T, {
      name: 'Thu ngân',
      permissions: [{ resource: 'orders', action: 'view' }],
    } as never);
    expect(res.permissions.create).toHaveLength(1);
  });

  it('UTC006: a role name already used in the tenant is a conflict', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'ROLE-X' });
    const res = await body(
      service.create(T, {
        name: 'Quản lý kho',
        permissions: [{ resource: 'stock_movements', action: 'approve' }],
      } as never),
    );
    expect(res.type).toBe(ConflictException);
    expect(res.message).toBe('A role with this name already exists');
    expect(prisma.role.create).not.toHaveBeenCalled();
  });

  it('UTC007: a new role with a free name is created', async () => {
    prisma.role.findFirst.mockResolvedValue(null);
    const res: any = await service.create(T, {
      name: 'Nhân viên kho',
      description: 'Quản lý nhập xuất kho',
      permissions: [{ resource: 'stock_movements', action: 'approve' }],
    } as never);
    expect(res).toEqual(
      expect.objectContaining({ tenantId: T, name: 'Nhân viên kho' }),
    );
    expect(res.permissions.create).toEqual([
      { resource: 'stock_movements', action: 'approve' },
    ]);
  });

  it('UTC008: updating an unknown role is not found', async () => {
    prisma.role.findFirst.mockResolvedValue(null);
    const res = await body(
      service.update(T, 'ROLE-999', { name: 'Tên mới' } as never),
    );
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Role not found');
  });

  it('UTC009: sending permissions replaces the whole permission set', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'ROLE-001' });
    await service.update(T, 'ROLE-001', {
      permissions: [
        { resource: 'orders', action: 'view' },
        { resource: 'cash_drawers', action: 'open' },
      ],
    } as never);
    expect(tx.rolePermission.deleteMany).toHaveBeenCalledWith({
      where: { roleId: 'ROLE-001' },
    });
    expect(tx.rolePermission.createMany.mock.calls[0][0].data).toEqual([
      { roleId: 'ROLE-001', resource: 'orders', action: 'view' },
      { roleId: 'ROLE-001', resource: 'cash_drawers', action: 'open' },
    ]);
  });

  it('UTC010: renaming without permissions keeps the permissions', async () => {
    prisma.role.findFirst
      .mockResolvedValueOnce({ id: 'ROLE-001' })
      .mockResolvedValueOnce(null);
    await service.update(T, 'ROLE-001', { name: 'Thu ngân (mới)' } as never);
    expect(tx.rolePermission.deleteMany).not.toHaveBeenCalled();
    expect(tx.role.update.mock.calls[0][0].data.name).toBe('Thu ngân (mới)');
  });

  it('UTC011: a role assigned to active employees cannot be deleted', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'ROLE-001' });
    prisma.user.count.mockResolvedValue(3);
    const res = await body(service.remove(T, 'ROLE-001'));
    expect(res.type).toBe(ConflictException);
    expect(res.message).toBe(
      'Cannot delete a role assigned to 3 user(s) - reassign them first',
    );
    expect(prisma.role.delete).not.toHaveBeenCalled();
  });

  it('UTC012: a role with no active employee is deleted', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'ROLE-002' });
    await expect(service.remove(T, 'ROLE-002')).resolves.toEqual({
      success: true,
    });
    expect(prisma.role.delete).toHaveBeenCalledWith({
      where: { id: 'ROLE-002' },
    });
  });

  it('UTC013: a role used only by soft-deleted employees is deleted after detaching them', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'ROLE-003' });
    prisma.user.count.mockResolvedValue(0);
    await expect(service.remove(T, 'ROLE-003')).resolves.toEqual({
      success: true,
    });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { roleId: 'ROLE-003', status: 'DELETED' },
      data: { roleId: null },
    });
  });
});
