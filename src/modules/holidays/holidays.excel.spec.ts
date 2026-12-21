import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { HolidayService } from './holidays.service';
import { yearRange } from './holiday.constants';

// Sheet Excel "Holidays" - UTC001-UTC008.
describe('Excel sheet Holidays', () => {
  const T = 'T1';
  let prisma: any;
  let service: HolidayService;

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
      holiday: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
        update: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
        delete: jest.fn().mockResolvedValue({}),
      },
    };
    service = new HolidayService(prisma);
  });

  it('UTC001: a date that does not exist in the calendar is refused', async () => {
    const res = await body(
      service.create(T, {
        date: '2026-02-31',
        name: 'Tết (sai ngày)',
        type: 'PUBLIC_HOLIDAY',
      } as never),
    );
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe(
      'A holiday date must be formatted YYYY-MM-DD and be a real date',
    );
    expect(prisma.holiday.create).not.toHaveBeenCalled();
  });

  it('UTC002: a holiday on a free date is created as a manual public holiday', async () => {
    const res: any = await service.create(T, {
      date: '2026-09-02',
      name: 'Quốc khánh',
      type: 'PUBLIC_HOLIDAY',
    } as never);
    expect(res).toEqual(
      expect.objectContaining({
        tenantId: T,
        name: 'Quốc khánh',
        type: 'PUBLIC_HOLIDAY',
        branchId: null,
        isActive: true,
        source: 'MANUAL',
        isManuallyEdited: true,
      }),
    );
  });

  it('UTC003: a duplicate date for the same branch and type is a conflict', async () => {
    prisma.holiday.create.mockRejectedValue(
      Object.assign(new Error('unique'), { code: 'P2002' }),
    );
    const res = await body(
      service.create(T, {
        date: '2026-09-02',
        name: 'Quốc khánh (trùng)',
        type: 'PUBLIC_HOLIDAY',
      } as never),
    );
    expect(res.type).toBe(ConflictException);
    expect(res.message).toBe('This holiday already exists');
  });

  it('UTC004: an update with neither date nor name is refused', async () => {
    const res = await body(service.update(T, 'HOL-01', {} as never));
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe('Either date or name must be provided');
  });

  it('UTC005: an update with an impossible date is refused', async () => {
    const res = await body(
      service.update(T, 'HOL-01', { date: '2026-02-31' } as never),
    );
    expect(res.message).toBe(
      'A holiday date must be formatted YYYY-MM-DD and be a real date',
    );
  });

  it('UTC006: updating an unknown holiday is not found', async () => {
    prisma.holiday.findFirst.mockResolvedValue(null);
    const res = await body(
      service.update(T, 'HOL-999', { name: 'Tết' } as never),
    );
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Holiday not found');
  });

  it('UTC007: deleting an unknown holiday is not found', async () => {
    prisma.holiday.findFirst.mockResolvedValue(null);
    const res = await body(service.remove(T, 'HOL-999'));
    expect(res.type).toBe(NotFoundException);
    expect(res.message).toBe('Holiday not found');
    expect(prisma.holiday.delete).not.toHaveBeenCalled();
  });

  it('UTC008: filtering by year restricts the dates to that year', async () => {
    await service.findAll(T, { year: 2026, page: 1, limit: 20 } as never);
    expect(prisma.holiday.findMany.mock.calls[0][0].where.date).toEqual(
      yearRange(2026),
    );
  });
});
