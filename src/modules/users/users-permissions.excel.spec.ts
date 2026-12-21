import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserService } from './users.service';

// Sheet Excel "UsersPermissions" - assertRoleIsWithinGrant, ownGrantsOf, assertNotSelf (UTC001-UTC008).
describe('Excel sheet UsersPermissions - guards', () => {
  let prisma: any;
  let svc: any;
  beforeEach(() => {
    prisma = { role: { findFirst: jest.fn() } };
    svc = new UserService(prisma, {} as never, {} as never, {} as never);
  });
  const actor = (over: Record<string, unknown> = {}) => ({
    userId: 'USR-005',
    systemRole: 'STAFF',
    permissions: new Set(['product:view', 'product:update']),
    ...over,
  });
  const role = (name: string, perms: string[]) => ({
    name,
    permissions: perms.map((p) => {
      const [resource, action] = p.split(':');
      return { resource, action };
    }),
  });

  describe('assertRoleIsWithinGrant', () => {
    it('UTC001: a tenant owner may assign any role without a lookup', async () => {
      await svc.assertRoleIsWithinGrant(
        actor({ systemRole: 'TENANT_OWNER' }),
        'T1',
        'ROLE-05',
      );
      expect(prisma.role.findFirst).not.toHaveBeenCalled();
    });

    it('UTC002: an unknown role is not found', async () => {
      prisma.role.findFirst.mockResolvedValue(null);
      await expect(
        svc.assertRoleIsWithinGrant(actor(), 'T1', 'ROLE-99'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        svc.assertRoleIsWithinGrant(actor(), 'T1', 'ROLE-99'),
      ).rejects.toMatchObject({ response: { message: 'Role not found' } });
    });

    it('UTC003: a role with permissions the actor lacks is refused', async () => {
      prisma.role.findFirst.mockResolvedValue(
        role('Quản lý kho', ['product:view', 'product:delete']),
      );
      await expect(
        svc.assertRoleIsWithinGrant(actor(), 'T1', 'ROLE-02'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        svc.assertRoleIsWithinGrant(actor(), 'T1', 'ROLE-02'),
      ).rejects.toMatchObject({
        response: {
          message:
            'Cannot assign role "Quản lý kho": it holds permissions you do not have (product:delete)',
        },
      });
    });

    it('UTC004: a role within the actor grants is allowed', async () => {
      prisma.role.findFirst.mockResolvedValue(
        role('Nhân viên bán hàng', ['product:view', 'product:update']),
      );
      await expect(
        svc.assertRoleIsWithinGrant(actor(), 'T1', 'ROLE-03'),
      ).resolves.toBeUndefined();
    });
  });

  describe('ownGrantsOf', () => {
    it('UTC005: shift-supervisor temporary grants are dropped', () => {
      const held = svc.ownGrantsOf(
        actor({
          permissions: new Set([
            'stock_movement:approve',
            'product:view',
            'cash_drawer:close',
          ]),
        }),
      );
      expect([...held].sort()).toEqual(['cash_drawer:close', 'product:view']);
    });

    it('UTC006: ordinary grants are kept', () => {
      const held = svc.ownGrantsOf(
        actor({ permissions: new Set(['product:view', 'order:create']) }),
      );
      expect([...held].sort()).toEqual(['order:create', 'product:view']);
    });
  });

  describe('assertNotSelf', () => {
    it('UTC007: editing yourself here is forbidden', () => {
      expect(() => svc.assertNotSelf(actor(), 'USR-005')).toThrow(
        'You cannot edit your own profile here - use /auth/me',
      );
    });
    it('UTC008: editing someone else is allowed', () => {
      expect(() => svc.assertNotSelf(actor(), 'USR-006')).not.toThrow();
    });
  });
});
