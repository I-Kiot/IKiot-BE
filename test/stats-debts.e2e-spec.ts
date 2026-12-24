import 'dotenv/config';
import { randomUUID } from 'crypto';
import * as ExcelJS from 'exceljs';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { DebtReportService } from './../src/modules/stats/debt-report.service';
import { DebtSummaryQueryDto } from './../src/modules/stats/dto/debt-summary-query.dto';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';

// Báo cáo công nợ theo kỳ đối chiếu với sổ và số dư thật trên Postgres.
describe('Debt report by period (B10)', () => {
  let prisma: PrismaService;
  let report: DebtReportService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const branchA = randomUUID();
  const branchB = randomUUID();
  const custA = randomUUID();
  const custB = randomUUID();
  const custZero = randomUUID();
  const supplierId = randomUUID();
  const day = (d: number, h = 12) =>
    new Date(
      `2026-11-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00+07:00`,
    );

  const baseUser = {
    userId,
    tenantId,
    roleId: null,
    permissions: new Set<string>(),
    shiftSupervision: null,
    email: null,
    displayName: null,
    phoneNumber: 'x',
  };
  const owner = {
    ...baseUser,
    systemRole: SystemRole.TENANT_OWNER,
    branchId: null,
    warehouseId: null,
  } as AuthUser;
  const staffA = {
    ...baseUser,
    systemRole: SystemRole.STAFF,
    branchId: branchA,
    warehouseId: null,
  } as AuthUser;

  const query = (over: Partial<DebtSummaryQueryDto>) =>
    Object.assign(new DebtSummaryQueryDto(), over);

  const cEntry = (
    customerId: string,
    entryType: string,
    amount: number,
    balanceAfter: number,
    createdAt: Date,
    branchId: string | null,
  ) =>
    prisma.customerDebtEntry.create({
      data: {
        tenantId,
        customerId,
        entryType,
        amount,
        balanceAfter,
        createdAt,
        branchId,
        referenceCode: `REF-${randomUUID().slice(0, 6)}`,
      },
    });
  const sEntry = (
    entryType: string,
    amount: number,
    balanceAfter: number,
    createdAt: Date,
  ) =>
    prisma.supplierDebtEntry.create({
      data: {
        tenantId,
        supplierId,
        entryType,
        amount,
        balanceAfter,
        createdAt,
      },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [DebtReportService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    report = moduleRef.get(DebtReportService);

    await prisma.tenant.create({ data: { id: tenantId, name: 'debt-e2e' } });
    await prisma.user.create({
      data: {
        id: userId,
        tenantId,
        phoneNumber: `debt-${userId}`,
        systemRole: 'TENANT_OWNER',
      },
    });
    for (const [id, name] of [
      [branchA, 'CN A'],
      [branchB, 'CN B'],
    ]) {
      await prisma.location.create({
        data: { id, tenantId, name, type: 'BRANCH' },
      });
      await prisma.branch.create({ data: { id, tenantId, locationId: id } });
    }
    // Khách A: đầu kỳ (trước 10/11) 1000; trong kỳ +500 (CN A), -200 (CN A), +300 (CN B); cuối 1600.
    await prisma.customer.createMany({
      data: [
        {
          id: custA,
          tenantId,
          name: 'Khách A',
          customerCode: 'DBT-A',
          outstandingDebt: 1600,
        },
        {
          id: custB,
          tenantId,
          name: 'Khách B',
          customerCode: 'DBT-B',
          outstandingDebt: 700,
        },
        {
          id: custZero,
          tenantId,
          name: 'Khách Zero',
          customerCode: 'DBT-Z',
          outstandingDebt: 0,
        },
      ],
    });
    await cEntry(custA, 'OPENING', 1000, 1000, day(5), null);
    await cEntry(custA, 'CHARGE', 500, 1500, day(10, 8), branchA);
    await cEntry(custA, 'PAYMENT', -200, 1300, day(12), branchA);
    await cEntry(custA, 'CHARGE', 300, 1600, day(20), branchB);
    // Khách B: toàn bộ ở CN B; +900 trước kỳ, -400 + 200 trong kỳ.
    await cEntry(custB, 'CHARGE', 900, 900, day(8), branchB);
    await cEntry(custB, 'PAYMENT', -400, 500, day(15), branchB);
    await cEntry(custB, 'CHARGE', 200, 700, day(16), branchB);
    // Dòng sau kỳ không được tính.
    await cEntry(custB, 'CHARGE', 50, 750, day(28), branchB);
    await prisma.customer.update({
      where: { id: custB },
      data: { outstandingDebt: 750 },
    });

    await prisma.supplier.create({
      data: {
        id: supplierId,
        tenantId,
        supplierName: 'NCC X',
        phoneNumber: '0900',
        outstandingDebt: 700,
      },
    });
    await sEntry('OPENING', 400, 400, day(3));
    await sEntry('CHARGE', 600, 1000, day(11));
    await sEntry('PAYMENT', -300, 700, day(18));
  });

  afterAll(async () => {
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.supplier.deleteMany({ where: { tenantId } });
    await prisma.branch.deleteMany({ where: { tenantId } });
    await prisma.location.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  const period = { fromDate: '2026-11-10', toDate: '2026-11-25' };

  it('khách: đầu + tăng - giảm = cuối, tổng khớp', async () => {
    const r = await report.customers(owner, query(period));
    const a = r.data.find((x) => x.customerId === custA)!;
    expect(a).toMatchObject({
      code: 'DBT-A',
      opening: 1000,
      increase: 800,
      decrease: 200,
      closing: 1600,
    });
    const b = r.data.find((x) => x.customerId === custB)!;
    expect(b).toMatchObject({
      opening: 900,
      increase: 200,
      decrease: 400,
      closing: 700,
    });
    for (const row of r.data)
      expect(row.opening + row.increase - row.decrease).toBe(row.closing);
    expect(r.totals).toEqual({
      opening: 1900,
      increase: 1000,
      decrease: 600,
      closing: 2300,
    });
    expect(r.period).toEqual(period);
    expect(r.pagination.total).toBe(3);
  });

  it('cuối kỳ hôm nay = customers.outstanding_debt', async () => {
    const r = await report.customers(
      owner,
      query({ toDate: '2026-12-31', fromDate: '2026-11-01' }),
    );
    const rows = await prisma.customer.findMany({ where: { tenantId } });
    for (const c of rows) {
      const row = r.data.find((x) => x.customerId === c.id)!;
      expect(row.closing).toBe(Number(c.outstandingDebt));
    }
  });

  it('onlyActive bỏ khách bằng 0, search lọc theo tên / mã', async () => {
    const r = await report.customers(
      owner,
      query({ ...period, onlyActive: true }),
    );
    expect(r.data.map((x) => x.customerId).sort()).toEqual(
      [custA, custB].sort(),
    );
    expect(r.totals.closing).toBe(2300);
    const s = await report.customers(
      owner,
      query({ ...period, search: 'dbt-z' }),
    );
    expect(s.data).toHaveLength(1);
    expect(s.data[0].customerId).toBe(custZero);
    expect(s.totals.closing).toBe(0);
  });

  it('phân trang: tổng vẫn tính trên toàn tập lọc', async () => {
    const r = await report.customers(
      owner,
      query({ ...period, limit: 1, page: 2 }),
    );
    expect(r.data).toHaveLength(1);
    expect(r.pagination.total).toBe(3);
    expect(r.totals.closing).toBe(2300);
  });

  it('người gắn chi nhánh chỉ thấy dòng sổ của chi nhánh mình', async () => {
    const r = await report.customers(staffA, query(period));
    const a = r.data.find((x) => x.customerId === custA)!;
    // Chỉ +500 và -200 ở CN A; dòng OPENING (không gắn chi nhánh) và +300 của CN B bị ẩn.
    expect(a).toMatchObject({
      opening: 0,
      increase: 500,
      decrease: 200,
      closing: 300,
    });
    expect(r.data.find((x) => x.customerId === custB)!.closing).toBe(0);
    await expect(
      report.customers(staffA, query({ ...period, branchId: branchB })),
    ).rejects.toBeDefined();
    const filtered = await report.customers(
      owner,
      query({ ...period, branchId: branchB }),
    );
    expect(filtered.data.find((x) => x.customerId === custB)!.closing).toBe(
      700,
    );
  });

  it('NCC: đầu + tăng - giảm = cuối và khớp số dư', async () => {
    const r = await report.suppliers(owner, query(period));
    expect(r.data).toHaveLength(1);
    expect(r.data[0]).toMatchObject({
      supplierId,
      name: 'NCC X',
      phone: '0900',
      opening: 400,
      increase: 600,
      decrease: 300,
      closing: 700,
    });
    expect(r.data[0].closing).toBe(700);
    // Người gắn chi nhánh vẫn xem được NCC (NCC không gắn nơi).
    const s = await report.suppliers(staffA, query(period));
    expect(s.totals.closing).toBe(700);
  });

  it('kỳ ngược bị từ chối', async () => {
    await expect(
      report.customers(
        owner,
        query({ fromDate: '2026-11-20', toDate: '2026-11-10' }),
      ),
    ).rejects.toBeDefined();
  });

  it('Excel có hai sheet Tổng hợp công nợ và Chi tiết', async () => {
    for (const kind of ['CUSTOMER', 'SUPPLIER'] as const) {
      const { buffer, filename } = await report.exportExcel(
        owner,
        query({ ...period, kind }),
      );
      expect(filename).toContain('cong-no');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      expect(wb.worksheets.map((w) => w.name)).toEqual([
        'Tổng hợp công nợ',
        'Chi tiết',
      ]);
      const detail = wb.getWorksheet('Chi tiết')!;
      // Tiêu đề 2 dòng + dòng trống + header + dòng dữ liệu.
      const dataRows = detail.rowCount - 4;
      expect(dataRows).toBe(kind === 'CUSTOMER' ? 5 : 2);
    }
  });
});
