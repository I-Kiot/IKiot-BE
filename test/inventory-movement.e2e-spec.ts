import 'dotenv/config';
import { randomUUID } from 'crypto';
import * as ExcelJS from 'exceljs';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { InventoryService } from './../src/modules/inventories/inventories.service';
import { StockUnitLedger } from './../src/modules/stock-units/stock-unit-ledger.service';
import { NotificationService } from './../src/modules/notifications/notifications.service';
import { InventoryMovementService } from './../src/modules/stats/inventory-movement.service';
import {
  InventoryRefType,
  InventoryTxType,
  LotSourceType,
} from './../src/common/constants/inventory-ledger';
import { SystemRole } from './../src/common/constants/system-role';
import type { AuthUser } from './../src/common/types/auth-user.type';
import {
  InventoryMovementExportQueryDto,
  InventoryMovementQueryDto,
} from './../src/modules/stats/dto/inventory-movement-query.dto';

// Báo cáo Nhập - Xuất - Tồn đối chiếu với tồn / lô thật trên Postgres.
describe('Inventory movement report (VĐ3)', () => {
  let prisma: PrismaService;
  let inventory: InventoryService;
  let report: InventoryMovementService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const shopId = randomUUID(); // chi nhánh nhận hàng
  const depotId = randomUUID(); // kho tổng
  const productId = randomUUID();
  const itemId = randomUUID();
  const comboId = randomUUID();
  const dayOf = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
  const stamped = new Set<string>();

  const owner = {
    userId,
    tenantId,
    systemRole: SystemRole.TENANT_OWNER,
    roleId: null,
    branchId: null,
    warehouseId: null,
    permissions: new Set<string>(),
    shiftSupervision: null,
    email: null,
    displayName: null,
    phoneNumber: 'x',
  } as AuthUser;

  const ledger = (type: InventoryTxType, referenceId: string) => ({
    type,
    referenceType: InventoryRefType.STOCK_MOVEMENT,
    referenceId,
    createdById: userId,
  });
  const at = (location: string) => ({
    tenantId,
    locationId: location,
    productItemId: itemId,
  });
  const run = <T>(fn: (tx: any) => Promise<T>) => prisma.$transaction(fn);

  // Dời các dòng sổ mới sinh về một ngày cố định (giờ trưa Việt Nam).
  async function stamp(day: number) {
    const rows = await prisma.inventoryTransaction.findMany({
      where: { tenantId },
      select: { id: true },
    });
    const fresh = rows.map((r) => r.id).filter((id) => !stamped.has(id));
    await prisma.inventoryTransaction.updateMany({
      where: { id: { in: fresh } },
      data: { createdAt: new Date(`${dayOf(day)}T12:00:00+07:00`) },
    });
    fresh.forEach((id) => stamped.add(id));
  }

  const query = (over: Partial<InventoryMovementQueryDto>) =>
    Object.assign(new InventoryMovementQueryDto(), over);

  const req1 = randomUUID();
  const req2 = randomUUID();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        InventoryService,
        InventoryMovementService,
        StockUnitLedger,
        { provide: NotificationService, useValue: {} },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    inventory = moduleRef.get(InventoryService);
    report = moduleRef.get(InventoryMovementService);

    await prisma.tenant.create({ data: { id: tenantId, name: 'imv-e2e' } });
    await prisma.user.create({
      data: {
        id: userId,
        tenantId,
        phoneNumber: `imv-${userId}`,
        systemRole: 'TENANT_OWNER',
      },
    });
    await prisma.location.create({
      data: { id: shopId, tenantId, name: 'CN Quận 1', type: 'BRANCH' },
    });
    await prisma.branch.create({
      data: { id: shopId, tenantId, locationId: shopId },
    });
    await prisma.location.create({
      data: { id: depotId, tenantId, name: 'Kho tổng', type: 'WAREHOUSE' },
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Sofa A' },
    });
    await prisma.productItem.create({
      data: {
        id: itemId,
        tenantId,
        productId,
        productName: 'Sofa A',
        productCode: `IMV-${itemId}`,
        sku: `IMV-SOFA-${itemId.slice(0, 6)}`,
        retailPrice: 1000,
        costPrice: 50,
      },
    });
    await prisma.productItem.create({
      data: {
        id: comboId,
        tenantId,
        productId,
        productName: 'Combo',
        productCode: `IMV-C-${comboId}`,
        itemType: 'COMBO',
        retailPrice: 1000,
        costPrice: 50,
      },
    });

    // Ngày 1: nhập NCC 10 cái giá 100 vào kho tổng.
    await run((tx) =>
      inventory.openLot(tx, {
        ...at(depotId),
        quantity: 10,
        unitCost: 100,
        sourceType: LotSourceType.SUPPLIER,
        ledger: ledger(InventoryTxType.IMPORT, 'imp-1'),
      }),
    );
    await stamp(1);
    // Ngày 2: chuyển kho tổng -> chi nhánh 4 cái, chưa nhận.
    await run((tx) =>
      inventory.deductStock(tx, {
        ...at(depotId),
        quantity: 4,
        label: 'sofa',
        ledger: ledger(InventoryTxType.TRANSFER_OUT, req1),
      }),
    );
    await stamp(2);
    // Ngày 3: chi nhánh nhận thiếu (3/4), ghi dòng thiếu số lượng 0.
    await run(async (tx) => {
      await inventory.returnDrawn(tx, {
        tenantId,
        productItemId: itemId,
        toLocationId: shopId,
        quantity: 3,
        drawnBy: {
          referenceType: InventoryRefType.STOCK_MOVEMENT,
          referenceId: req1,
        },
        ledger: ledger(InventoryTxType.TRANSFER_IN, req1),
      });
      const out = await tx.inventoryTransaction.findFirstOrThrow({
        where: { tenantId, type: InventoryTxType.TRANSFER_OUT },
      });
      await tx.inventoryTransaction.create({
        data: {
          tenantId,
          locationId: depotId,
          productItemId: itemId,
          type: InventoryTxType.TRANSFER_LOSS,
          quantity: 0,
          balanceAfter: 0,
          unitCost: out.unitCost,
          referenceType: InventoryRefType.STOCK_MOVEMENT,
          referenceId: req1,
          lotId: out.lotId,
        },
      });
    });
    await stamp(3);
    // Ngày 4: bán 2 cái ở chi nhánh.
    await run((tx) =>
      inventory.deductStock(tx, {
        ...at(shopId),
        quantity: 2,
        label: 'sofa',
        ledger: {
          ...ledger(InventoryTxType.SALE, 'ord-1'),
          referenceType: InventoryRefType.ORDER,
        },
      }),
    );
    await stamp(4);
    // Ngày 5: kiểm kê kho tổng, thừa 2 và thiếu 1.
    await run((tx) =>
      inventory.openLot(tx, {
        ...at(depotId),
        quantity: 2,
        sourceType: LotSourceType.ADJUSTMENT,
        ledger: ledger(InventoryTxType.ADJUST, 'chk-1'),
      }),
    );
    await run((tx) =>
      inventory.deductStock(tx, {
        ...at(depotId),
        quantity: 1,
        label: 'sofa',
        ledger: ledger(InventoryTxType.ADJUST, 'chk-2'),
      }),
    );
    await stamp(5);
    // Ngày 6: đánh dấu hỏng 3 cái. Ngày 7: sửa xong 1. Ngày 8: thanh lý 1.
    await run((tx) =>
      inventory.markDamaged(tx, {
        ...at(depotId),
        quantity: 3,
        label: 'sofa',
        ledger: {
          ...ledger(InventoryTxType.MARK_DAMAGED, 'dmg'),
          referenceType: InventoryRefType.INVENTORY,
        },
      }),
    );
    await stamp(6);
    await run((tx) =>
      inventory.repairDamaged(tx, {
        ...at(depotId),
        quantity: 1,
        label: 'sofa',
        ledger: {
          ...ledger(InventoryTxType.REPAIRED, 'dmg'),
          referenceType: InventoryRefType.INVENTORY,
        },
      }),
    );
    await stamp(7);
    await run((tx) =>
      inventory.writeOffDamaged(tx, {
        ...at(depotId),
        quantity: 1,
        label: 'sofa',
        ledger: {
          ...ledger(InventoryTxType.WRITE_OFF, 'dmg'),
          referenceType: InventoryRefType.INVENTORY,
        },
      }),
    );
    await stamp(8);
    // Ngày 9: chuyển tiếp 1 cái, chưa nhận.
    await run((tx) =>
      inventory.deductStock(tx, {
        ...at(depotId),
        quantity: 1,
        label: 'sofa',
        ledger: ledger(InventoryTxType.TRANSFER_OUT, req2),
      }),
    );
    await stamp(9);
  });

  afterAll(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { tenantId } });
    await prisma.inventoryLot.deleteMany({
      where: { tenantId, parentLotId: { not: null } },
    });
    await prisma.inventoryLot.deleteMany({ where: { tenantId } });
    await prisma.inventory.deleteMany({ where: { tenantId } });
    await prisma.productItem.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.branch.deleteMany({ where: { tenantId } });
    await prisma.location.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  it('cuối kỳ hôm nay = inventories.stock, giá trị = Σ còn lại x giá vốn lô', async () => {
    const result = await report.getReport(owner, query({}));
    const stock = await prisma.inventory.aggregate({
      where: { tenantId },
      _sum: { stock: true },
    });
    const lots = await prisma.inventoryLot.findMany({
      where: { tenantId, isSellable: true },
    });
    const value = lots.reduce(
      (n, l) => n + l.remainingQuantity * Number(l.unitCost),
      0,
    );
    expect(result.period.mode).toBe('AT_DATE');
    expect(result.data).toHaveLength(1); // COMBO không có dòng
    expect(result.totals.closing.quantity).toBe(stock._sum.stock);
    expect(result.totals.closing.value).toBeCloseTo(value, 2);
    expect(result.totals.opening).toBeUndefined();
    expect(result.ledgerStartsAt).not.toBeNull();
    // Còn 1 cái đang chuyển (phiếu 2), phiếu 1 đã nhận thiếu nên không còn đang chuyển.
    expect(result.inTransit?.quantity).toBe(1);
    expect(result.inTransit?.value).toBeCloseTo(100, 2);
  });

  it('nhóm theo SKU x nơi khớp tồn từng nơi', async () => {
    const result = await report.getReport(
      owner,
      query({ groupBy: 'ITEM_LOCATION' }),
    );
    const inventories = await prisma.inventory.findMany({
      where: { tenantId },
    });
    for (const row of result.data) {
      const inv = inventories.find((i) => i.locationId === row.locationId);
      expect(row.closing.quantity).toBe(inv?.stock);
    }
    expect(result.data.map((r) => r.locationName).sort()).toEqual([
      'CN Quận 1',
      'Kho tổng',
    ]);
    // Lọc một nơi thì không có inTransit.
    const depot = await report.getReport(
      owner,
      query({ warehouseId: depotId }),
    );
    expect(depot.inTransit).toBeNull();
    expect(depot.totals.closing.quantity).toBe(
      inventories.find((i) => i.locationId === depotId)?.stock,
    );
  });

  it('kỳ đầy đủ chia đúng cột', async () => {
    const result = await report.getReport(
      owner,
      query({ fromDate: dayOf(1), toDate: dayOf(9) }),
    );
    const t = result.totals;
    expect(t.opening).toEqual({ quantity: 0, value: 0 });
    expect(t.inbound?.columns.supplier.quantity).toBe(10);
    expect(t.inbound?.columns.transferIn.quantity).toBe(3);
    expect(t.inbound?.columns.adjustSurplus.quantity).toBe(2);
    expect(t.inbound?.columns.other.quantity).toBe(1); // sửa xong
    expect(t.outbound?.columns.transferOut.quantity).toBe(5);
    expect(t.outbound?.columns.sale.quantity).toBe(2);
    expect(t.outbound?.columns.adjustShortage.quantity).toBe(1);
    expect(t.outbound?.columns.toDamaged.quantity).toBe(3);
    // 10 + 3 + 2 + 1 - 5 - 2 - 1 - 3 = 5
    expect(t.closing.quantity).toBe(5);
    expect(t.closing.quantity).toBe(
      (t.opening?.quantity ?? 0) +
        (t.inbound?.quantity ?? 0) -
        (t.outbound?.quantity ?? 0),
    );
    expect(result.totals.outbound?.columns.other.quantity).toBe(0);
  });

  it('tồn đầu ngày D = tồn cuối ngày D-1; hàng đang chuyển hiện riêng', async () => {
    for (let d = 2; d <= 9; d++) {
      const period = await report.getReport(
        owner,
        query({ fromDate: dayOf(d), toDate: dayOf(d) }),
      );
      const prev = await report.getReport(
        owner,
        query({ toDate: dayOf(d - 1) }),
      );
      expect(period.totals.opening?.quantity).toBe(
        prev.totals.closing.quantity,
      );
      expect(period.totals.opening?.value).toBeCloseTo(
        prev.totals.closing.value,
        2,
      );
    }
    // Ngày 2 xuất 4 chưa nhận: tồn cuối 6 + đang chuyển 4 = 10 đã nhập.
    const d2 = await report.getReport(owner, query({ toDate: dayOf(2) }));
    expect(d2.totals.closing.quantity).toBe(6);
    expect(d2.inTransit?.quantity).toBe(4);
    // Sau ngày 3 phiếu 1 đã nhận (thiếu 1): hết đang chuyển, hụt 1 là hàng thất lạc.
    const d3 = await report.getReport(owner, query({ toDate: dayOf(3) }));
    expect(d3.inTransit?.quantity).toBe(0);
    expect(d3.totals.closing.quantity).toBe(9);
    const d9 = await report.getReport(owner, query({ toDate: dayOf(9) }));
    expect(d9.inTransit?.quantity).toBe(1);
  });

  it('pool hàng hỏng khớp số hàng hỏng còn lại', async () => {
    const damaged = await report.getReport(
      owner,
      query({ pool: 'DAMAGED', fromDate: dayOf(1), toDate: dayOf(9) }),
    );
    const lots = await prisma.inventoryLot.findMany({
      where: { tenantId, isSellable: false },
    });
    const left = lots.reduce((n, l) => n + l.remainingQuantity, 0);
    const value = lots.reduce(
      (n, l) => n + l.remainingQuantity * Number(l.unitCost),
      0,
    );
    expect(left).toBe(1);
    expect(damaged.totals.closing.quantity).toBe(left);
    expect(damaged.totals.closing.value).toBeCloseTo(value, 2);
    expect(damaged.totals.inbound?.columns.markedDamaged.quantity).toBe(3);
    expect(damaged.totals.outbound?.columns.repaired.quantity).toBe(1);
    expect(damaged.totals.outbound?.columns.writeOff.quantity).toBe(1);
    expect(damaged.inTransit).toBeNull();
  });

  it('onlyMoving, tìm kiếm, phân trang', async () => {
    const quiet = await report.getReport(
      owner,
      query({
        fromDate: '2026-11-20',
        toDate: '2026-11-21',
        onlyMoving: true,
      }),
    );
    expect(quiet.data).toHaveLength(0);
    expect(quiet.pagination.total).toBe(0);
    const hit = await report.getReport(
      owner,
      query({ search: 'sofa', limit: 1 }),
    );
    expect(hit.pagination).toMatchObject({ total: 1, limit: 1, totalPages: 1 });
    const miss = await report.getReport(owner, query({ search: 'khong-co' }));
    expect(miss.data).toHaveLength(0);
  });

  it('xuất Excel có sheet "Nhập xuất tồn" hai tầng tiêu đề', async () => {
    const dto = Object.assign(new InventoryMovementExportQueryDto(), {
      fromDate: dayOf(1),
      toDate: dayOf(9),
    });
    const { buffer, filename } = await report.exportExcel(owner, dto);
    expect(filename).toContain('nhap-xuat-ton');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const sheet = wb.getWorksheet('Nhập xuất tồn');
    expect(sheet).toBeDefined();
    const texts: string[] = [];
    sheet!.eachRow((row) => row.eachCell((cell) => texts.push(cell.text)));
    expect(texts).toEqual(
      expect.arrayContaining([
        'Tồn đầu kỳ',
        'Nhập trong kỳ',
        'Tồn cuối kỳ',
        'Tổng cộng',
      ]),
    );
  });
});
