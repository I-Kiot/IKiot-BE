import { NotFoundException } from '@nestjs/common';
import { TenantService } from './tenants.service';

// Sheet Excel "Tenants" - findOne / update (UTC001-UTC004).
const row = (over: Record<string, unknown> = {}) => ({
  id: 'TEN-001',
  name: 'Cửa hàng ABC',
  tenantOwnerId: 'U1',
  status: 'ACTIVE',
  phoneNumber: '0912345678',
  bankingAccountNumber: '111',
  bankingBankName: 'ABC',
  bankingAccountName: 'A',
  bankingSepayWebhookApiKey: null,
  bankingSepayLinkedAt: null,
  ...over,
});

describe('Excel sheet Tenants - findOne / update', () => {
  let prisma: any;
  let service: TenantService;
  beforeEach(() => {
    prisma = {
      tenant: { findFirst: jest.fn(), update: jest.fn() },
    };
    service = new TenantService(prisma);
  });

  it('UTC001: an unknown tenant is not found', async () => {
    prisma.tenant.findFirst.mockResolvedValue(null);
    await expect(service.findOne('TEN-404')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.findOne('TEN-404')).rejects.toMatchObject({
      response: { message: 'Tenant not found' },
    });
  });

  it('UTC002: a configured SePay key is reported but never exposed', async () => {
    prisma.tenant.findFirst.mockResolvedValue(
      row({ bankingSepayWebhookApiKey: 'secret-key-123' }),
    );
    const res: any = await service.findOne('TEN-001');
    expect(res.hasSepayKey).toBe(true);
    expect(JSON.stringify(res)).not.toContain('secret-key-123');
    expect(res).not.toHaveProperty('bankingSepayWebhookApiKey');
  });

  it('UTC003: a tenant without SePay reports hasSepayKey false', async () => {
    prisma.tenant.findFirst.mockResolvedValue(row({ id: 'TEN-002' }));
    const res: any = await service.findOne('TEN-002');
    expect(res.hasSepayKey).toBe(false);
  });

  it('UTC004: updating an unknown tenant is not found and writes nothing', async () => {
    prisma.tenant.findFirst.mockResolvedValue(null);
    await expect(
      service.update('TEN-404', { name: 'Cửa hàng ABC Mới' } as never),
    ).rejects.toMatchObject({ response: { message: 'Tenant not found' } });
    expect(prisma.tenant.update).not.toHaveBeenCalled();
  });
});
