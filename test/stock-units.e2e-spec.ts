import 'dotenv/config';
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { PrismaModule } from './../src/prisma/prisma.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { StockUnitsService } from './../src/modules/stock-units/stock-units.service';
import { StockUnitLedger } from './../src/modules/stock-units/stock-unit-ledger.service';
import { QueryStockUnitsDto } from './../src/modules/stock-units/dto/query-stock-units.dto';
import { ErrorCode } from './../src/common/errors/error-codes';
import { stockUnitViolations } from './helpers/stock-unit-invariants';

/** Bật / tắt theo dõi từng chiếc và các API đọc, trên Postgres thật. */
describe('Stock units – tracking and reads', () => {
  let prisma: PrismaService;
  let service: StockUnitsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const locA = randomUUID();
  const locB = randomUUID();
  const productId = randomUUID();
  const item = randomUUID();
  const combo = randomUUID();
  const big = randomUUID();
  const lots = {
    a1: randomUUID(),
    a2: randomUUID(),
    b1: randomUUID(),
    bad: randomUUID(),
  };

  const query = (over: Partial<QueryStockUnitsDto> = {}) =>
    Object.assign(new QueryStockUnitsDto(), { productItemId: item }, over);
  const setMode = (id: string, mode: 'NONE' | 'SERIAL') =>
    service.setTracking(tenantId, userId, id, mode);

  const mkItem = (
    id: string,
    code: string,
    itemType = 'PRODUCT',
    sku?: string,
  ) =>
    prisma.productItem.create({
      data: {
        id,
        tenantId,
        productId,
        productName: 'Bàn',
        productCode: code,
        sku: sku ?? null,
        itemType,
        retailPrice: 1000,
        costPrice: 50,
      },
    });
  const mkLot = (
    id: string,
    productItemId: string,
    locationId: string,
    qty: number,
    day: number,
    isSellable = true,
  ) =>
    prisma.inventoryLot.create({
      data: {
        id,
        tenantId,
        locationId,
        productItemId,
        sourceType: 'SUPPLIER',
        unitCost: 100,
        receivedQuantity: qty,
        remainingQuantity: qty,
        receivedAt: new Date(Date.UTC(2026, 8, day)),
        isSellable,
      },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [StockUnitsService, StockUnitLedger],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(StockUnitsService);

    await prisma.tenant.create({ data: { id: tenantId, name: 'units-e2e' } });
    await prisma.user.create({
      data: {
        id: userId,
        tenantId,
        phoneNumber: `units-${userId}`,
        systemRole: 'TENANT_OWNER',
      },
    });
    await prisma.location.createMany({
      data: [
        { id: locA, tenantId, name: 'Kho A', type: 'WAREHOUSE' },
        { id: locB, tenantId, name: 'Kho B', type: 'WAREHOUSE' },
      ],
    });
    await prisma.product.create({
      data: { id: productId, tenantId, name: 'Bàn' },
    });
    await mkItem(item, `SP-${item}`, 'PRODUCT', 'BAN-01');
    await mkItem(combo, `CB-${combo}`, 'COMBO');
    await mkItem(big, `BIG-${big}`);
    await mkLot(lots.a1, item, locA, 3, 1);
    await mkLot(lots.a2, item, locA, 2, 2);
    await mkLot(lots.b1, item, locB, 2, 3);
    await mkLot(lots.bad, item, locA, 1, 4, false);
    await mkLot(randomUUID(), big, locA, 5001, 1);
  });

  afterAll(async () => {
    await prisma.stockUnitEvent
      .deleteMany({ where: { tenantId } })
      .catch(() => undefined);
    await prisma.stockUnit.deleteMany({ where: { tenantId } });
    await prisma.inventoryLot.deleteMany({ where: { tenantId } });
    await prisma.productItem.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.location.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  it('rejects COMBO and a too large opening, and leaves the item untouched', async () => {
    await expect(setMode(combo, 'SERIAL')).rejects.toMatchObject({
      response: { code: ErrorCode.STOCK_UNIT_TRACKING_UNSUPPORTED },
    });
    await expect(setMode(big, 'SERIAL')).rejects.toMatchObject({
      status: 409,
      response: { code: ErrorCode.STOCK_UNIT_OPENING_TOO_LARGE },
    });
    const row = await prisma.productItem.findUniqueOrThrow({
      where: { id: big },
    });
    expect(row.trackingMode).toBe('NONE');
    expect(row.unitSeq).toBe(0);
  });

  it('opens one unit per remaining piece in every lot, damaged included', async () => {
    const res = await setMode(item, 'SERIAL');
    expect(res).toMatchObject({
      trackingMode: 'SERIAL',
      createdUnits: 8,
      sku: 'BAN-01',
    });

    const list = await service.findAll(tenantId, query({ limit: 50 }));
    expect(list.pagination.total).toBe(8);
    expect(list.data.map((u) => u.serialCode)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `BAN-01-U${n}`),
    );
    expect(list.summary.byStatus).toEqual({ IN_STOCK: 8 });

    const damaged = list.data.filter((u) => !u.isSellable);
    expect(damaged).toHaveLength(1);
    expect(damaged[0].lot.id).toBe(lots.bad);
    // Kho A có 3 + 2 + 1 chiếc, kho B có 2
    const perLoc = (id: string) =>
      list.data.filter((u) => u.location?.id === id).length;
    expect([perLoc(locA), perLoc(locB)]).toEqual([6, 2]);
    // Chiếc nào cũng cùng nơi và cờ bán được với lô
    expect(await stockUnitViolations(prisma, tenantId)).toEqual([]);
  });

  it('is idempotent: enabling twice creates no duplicates', async () => {
    const again = await setMode(item, 'SERIAL');
    expect(again.createdUnits).toBe(0);
    expect(
      await prisma.stockUnit.count({
        where: { tenantId, productItemId: item },
      }),
    ).toBe(8);
  });

  it('reads one unit with an OPENING timeline and path, by id and by serial', async () => {
    const byCode = await service.findBySerial(tenantId, 'BAN-01-U1');
    expect(byCode.events).toHaveLength(1);
    expect(byCode.events[0]).toMatchObject({
      type: 'OPENING',
      toStatus: 'IN_STOCK',
      autoAssigned: true,
      referenceType: 'INVENTORY',
      actor: { id: userId },
    });
    expect(byCode.path).toHaveLength(1);
    expect(byCode.path[0]).toMatchObject({ leftAt: null, bins: [] });
    const byId = await service.findOne(tenantId, byCode.id);
    expect(byId.serialCode).toBe('BAN-01-U1');
    await expect(
      service.findBySerial(tenantId, 'NOPE-U1'),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: ErrorCode.STOCK_UNIT_NOT_FOUND },
    });
  });

  it('filters by location, status, serial text and pages by unit number', async () => {
    const b = await service.findAll(tenantId, query({ locationId: locB }));
    expect(b.pagination.total).toBe(2);
    const none = await service.findAll(
      tenantId,
      query({ status: 'SOLD,LOST' }),
    );
    expect(none.pagination.total).toBe(0);
    expect(none.summary.byStatus).toEqual({ IN_STOCK: 8 });
    const some = await service.findAll(
      tenantId,
      query({ status: 'IN_STOCK', q: 'u7' }),
    );
    expect(some.data.map((u) => u.serialCode)).toEqual(['BAN-01-U7']);
    const page2 = await service.findAll(tenantId, query({ page: 2, limit: 3 }));
    expect(page2.data.map((u) => u.serialCode)).toEqual([
      'BAN-01-U4',
      'BAN-01-U5',
      'BAN-01-U6',
    ]);
    const lastEvent = page2.data[0].lastEvent;
    expect(lastEvent).toMatchObject({ type: 'OPENING' });
  });

  it('refuses to disable while units are active, allows it once none are', async () => {
    await expect(setMode(item, 'NONE')).rejects.toMatchObject({
      status: 409,
      response: { code: ErrorCode.STOCK_UNIT_TRACKING_IN_USE },
    });
    await prisma.stockUnit.updateMany({
      where: { tenantId, productItemId: item },
      data: { status: 'SOLD', locationId: null },
    });
    await expect(setMode(item, 'NONE')).resolves.toMatchObject({
      trackingMode: 'NONE',
    });
  });

  it('keeps old units and numbering when re-enabled over the same lots', async () => {
    // Lô vẫn còn hàng và các chiếc cũ đã SOLD: bật lại sinh chiếc mới, đánh số tiếp
    const res = await setMode(item, 'SERIAL');
    expect(res.createdUnits).toBe(8);
    const last = await prisma.stockUnit.findFirstOrThrow({
      where: { tenantId, productItemId: item },
      orderBy: { unitNo: 'desc' },
    });
    expect(last.serialCode).toBe('BAN-01-U16');
  });

  it('does not see another shop item', async () => {
    await expect(
      service.setTracking(randomUUID(), userId, item, 'SERIAL'),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.PRODUCT_ITEM_NOT_FOUND },
    });
  });
});
