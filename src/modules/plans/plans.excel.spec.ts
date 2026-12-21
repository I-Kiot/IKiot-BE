import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PlanService } from './plans.service';

// Sheet Excel "Plans" - UTC001-UTC008.
describe('Excel sheet Plans', () => {
  let prisma: any;
  let service: PlanService;

  beforeEach(() => {
    prisma = {
      plan: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 'PLAN-002', ...data }),
          ),
      },
    };
    service = new PlanService(prisma);
  });

  it('UTC001: only active plans are listed, cheapest first', async () => {
    await service.listActive();
    expect(prisma.plan.findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { price: 'asc' },
    });
  });

  it('UTC002: by default an inactive plan is not found by code', async () => {
    prisma.plan.findFirst.mockResolvedValue(null);
    await expect(service.findByCode('PRO')).resolves.toBeNull();
    expect(prisma.plan.findFirst).toHaveBeenCalledWith({
      where: { planCode: 'PRO', isActive: true },
    });
  });

  it('UTC003: with activeOnly=false an inactive plan is found', async () => {
    prisma.plan.findFirst.mockResolvedValue({
      planCode: 'PRO',
      isActive: false,
    });
    await expect(service.findByCode('PRO', false)).resolves.toEqual({
      planCode: 'PRO',
      isActive: false,
    });
    expect(prisma.plan.findFirst).toHaveBeenCalledWith({
      where: { planCode: 'PRO' },
    });
  });

  it('UTC004: an update with no editable field is refused', async () => {
    let caught: any;
    try {
      await service.update('PLAN-002', {
        name: undefined,
        price: undefined,
        description: undefined,
      } as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect(caught.getResponse().message).toBe('No editable fields provided');
  });

  it('UTC005: an update with fields changes the plan', async () => {
    const res: any = await service.update('PLAN-002', {
      name: 'Gói Pro',
      price: 899000,
    } as never);
    expect(res.name).toBe('Gói Pro');
    expect(res.price).toBe(899000);
  });

  it('UTC006: updating an unknown plan is not found', async () => {
    prisma.plan.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('missing', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );
    let caught: any;
    try {
      await service.update('PLAN-999', { price: 999000 } as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NotFoundException);
    expect(caught.getResponse().message).toBe('Plan not found');
  });

  it('UTC007: a unique-constraint failure is not wrapped', async () => {
    const unique = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`code`)',
      { code: 'P2002', clientVersion: 'test' },
    );
    prisma.plan.update.mockRejectedValue(unique);
    await expect(
      service.update('PLAN-002', { planCode: 'FREE' } as never),
    ).rejects.toBe(unique);
  });

  it('UTC008: deactivating a plan sets isActive to false', async () => {
    const res: any = await service.setActive('PLAN-002', false);
    expect(prisma.plan.update).toHaveBeenCalledWith({
      where: { id: 'PLAN-002' },
      data: { isActive: false },
    });
    expect(res.isActive).toBe(false);
  });
});
