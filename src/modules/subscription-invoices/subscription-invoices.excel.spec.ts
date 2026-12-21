import { NotFoundException } from '@nestjs/common';
import { SubscriptionInvoiceService } from './subscription-invoices.service';

// Sheet Excel "SubscriptionInvoices" (UTC001-UTC003).
describe('Excel sheet SubscriptionInvoices', () => {
  const make = () => {
    const prisma: any = {
      subscriptionInvoice: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
      },
    };
    return { prisma, service: new SubscriptionInvoiceService(prisma) };
  };

  it('UTC001: a tenant sees at most the 20 newest invoices', async () => {
    const { service, prisma } = make();
    await service.listForTenant('TEN-001');
    const arg = prisma.subscriptionInvoice.findMany.mock.calls[0][0];
    expect(arg.take).toBe(20);
    expect(arg.orderBy).toEqual({ createdAt: 'desc' });
    expect(arg.where).toEqual({ tenantId: 'TEN-001' });
  });

  it('UTC002: an invoice of another tenant is not found', async () => {
    const { service, prisma } = make();
    prisma.subscriptionInvoice.findFirst.mockResolvedValue(null);
    await expect(
      service.getStatus('TEN-001', 'INV-2026-030'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getStatus('TEN-001', 'INV-2026-030'),
    ).rejects.toMatchObject({ response: { message: 'Invoice not found' } });
    expect(prisma.subscriptionInvoice.findFirst.mock.calls[0][0].where).toEqual(
      { id: 'INV-2026-030', tenantId: 'TEN-001' },
    );
  });

  it('UTC003: a paid invoice returns only its status and paid time', async () => {
    const { service, prisma } = make();
    const paidAt = new Date('2026-11-05T03:00:00Z');
    prisma.subscriptionInvoice.findFirst.mockResolvedValue({
      id: 'INV-2026-012',
      tenantId: 'TEN-001',
      status: 'PAID',
      paidAt,
      amount: 500000,
    });
    expect(await service.getStatus('TEN-001', 'INV-2026-012')).toEqual({
      status: 'PAID',
      paidAt,
    });
  });
});
