import { NotFoundException } from '@nestjs/common';
import { CashFlowService } from './cash-flows.service';

// Sheet Excel "CashFlows" (UTC001-UTC002).
describe('Excel sheet CashFlows', () => {
  const make = () => {
    const prisma: any = {
      cashFlow: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
      },
    };
    return { prisma, service: new CashFlowService(prisma) };
  };

  it('UTC001: a tenant with no cash flows gets an empty list', async () => {
    const { service, prisma } = make();
    expect(await service.findAll('TEN-001')).toEqual([]);
    expect(prisma.cashFlow.findMany.mock.calls[0][0].where).toEqual({
      tenantId: 'TEN-001',
    });
  });

  it('UTC002: a cash flow of another tenant is not found', async () => {
    const { service, prisma } = make();
    prisma.cashFlow.findFirst.mockResolvedValue(null);
    await expect(service.findOne('TEN-001', 'CF-5001')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.findOne('TEN-001', 'CF-5001')).rejects.toMatchObject({
      response: { message: 'CashFlow not found' },
    });
    expect(prisma.cashFlow.findFirst.mock.calls[0][0].where).toEqual({
      id: 'CF-5001',
      tenantId: 'TEN-001',
    });
  });
});
