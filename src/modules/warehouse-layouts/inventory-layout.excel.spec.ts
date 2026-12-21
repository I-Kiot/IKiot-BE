import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  cutByResize,
  firstLayoutConflict,
  firstSpaceConflict,
  footprintsOverlap,
  insideFloor,
  restackLevels,
  sizeConflict,
  stackLevels,
  type Footprint,
} from './layout-space';
import {
  generateRackChildren,
  rackDimensions,
  type RackSpec,
} from './rack-generator';
import { StockUnitsService } from '../stock-units/stock-units.service';

// Sheet Excel "InventoryLayout" (UTC001-UTC026).
const fp = (over: Partial<Footprint> = {}): Footprint => ({
  id: 'a',
  code: 'a',
  type: 'RACK',
  posX: 0,
  posY: 0,
  width: 2,
  depth: 1,
  rotation: 0,
  height: null,
  ...over,
});
const floor = { width: 10, depth: 10, height: 3 };

describe('Excel sheet InventoryLayout - layout-space', () => {
  it('UTC001: touching edges do not overlap, real overlap does', () => {
    const a = fp({ id: 'a', code: 'a', posX: 0 });
    expect(footprintsOverlap(a, fp({ id: 'b', code: 'b', posX: 2 }))).toBe(
      false,
    );
    expect(footprintsOverlap(a, fp({ id: 'b', code: 'b', posX: 1.9 }))).toBe(
      true,
    );
  });

  it('UTC002: a rotated footprint is judged by its rotated bounding box', () => {
    const rotated = (posY: number) =>
      fp({ width: 4, depth: 1, rotation: 90, posY });
    // Xoay 90° quanh tâm: khung bao 1 x 4, tâm y = posY + 0.5 nên posY=0 làm lòi ra trên sàn.
    expect(insideFloor(rotated(0), floor)).toBe(false);
    expect(insideFloor(rotated(2), floor)).toBe(true);
  });

  it('UTC003: only the changed footprint is judged, old overlaps are ignored', () => {
    const others = [
      fp({ id: 'a', code: 'a', posX: 5 }),
      fp({ id: 'b', code: 'b', posX: 5.5 }),
    ];
    expect(
      firstSpaceConflict([fp({ id: 'a', code: 'a', posX: 0 })], others, floor),
    ).toBeNull();
    expect(
      firstSpaceConflict(
        [fp({ id: 'a', code: 'a', posX: 5.5 })],
        [
          fp({ id: 'a', code: 'a', posX: 0 }),
          fp({ id: 'b', code: 'b', posX: 6 }),
        ],
        floor,
      ),
    ).toEqual({ reason: 'OVERLAP', code: 'a', withCode: 'b' });
  });

  it('UTC004: an AREA may contain racks but not stick out of the floor', () => {
    const area = (posX: number) =>
      fp({ id: 'ar', code: 'ar', type: 'AREA', width: 6, depth: 6, posX });
    const rack = fp({ id: 'r', code: 'r', posX: 1, posY: 1 });
    expect(firstSpaceConflict([area(0)], [rack], floor)).toBeNull();
    expect(firstSpaceConflict([area(5)], [rack], floor)).toEqual({
      reason: 'OUTSIDE_FLOOR',
      code: 'ar',
    });
  });

  it('UTC005: taller than the ceiling is TOO_TALL, equal is fine', () => {
    expect(firstSpaceConflict([fp({ height: 3.5 })], [], floor)).toEqual({
      reason: 'TOO_TALL',
      code: 'a',
      height: 3.5,
      maxHeight: 3,
    });
    expect(firstSpaceConflict([fp({ height: 3 })], [], floor)).toBeNull();
  });

  it('UTC006: without a floor only overlap is checked', () => {
    expect(
      firstSpaceConflict([fp({ posX: -5, height: 99 })], [], null),
    ).toBeNull();
  });

  it('UTC007: resizing cuts only items that fitted before and no longer fit', () => {
    const items = [
      fp({ id: 'in', code: 'in', posX: 7, width: 2, height: 1 }),
      fp({ id: 'tall', code: 'tall', posX: 1, height: 2.8 }),
      fp({ id: 'out', code: 'out', posX: 9.5, width: 2 }),
      fp({ id: 'ok', code: 'ok', posX: 1, posY: 5, height: 1 }),
    ];
    expect(
      cutByResize(items, floor, { width: 8, depth: 10, height: 2.5 }),
    ).toEqual(['in', 'tall']);
  });

  it('UTC008: changing one level shifts the levels above it', () => {
    expect(restackLevels([1, 1, 1], 2, 1.5)).toEqual({
      levelHeights: [1, 1.5, 1],
      posZ: [0, 1, 2.5],
      total: 3.5,
    });
  });

  it('UTC009: levels stack from the floor up', () => {
    expect(stackLevels([2, 0.5, 1.25])).toEqual({
      levelHeights: [2, 0.5, 1.25],
      posZ: [0, 2, 2.5],
      total: 3.75,
    });
  });

  it('UTC010: sizeConflict allows a rotated fit and flags TOO_BIG / TOO_TALL', () => {
    const f = { width: 10, depth: 4, height: 3 };
    expect(sizeConflict(fp({ width: 3, depth: 8 }), f)).toBeNull();
    expect(sizeConflict(fp({ width: 11, depth: 1 }), f)).toMatchObject({
      reason: 'TOO_BIG',
    });
    expect(sizeConflict(fp({ height: 3.5 }), f)).toMatchObject({
      reason: 'TOO_TALL',
    });
    expect(sizeConflict(fp({ width: 11, height: 9 }), null)).toBeNull();
  });

  it('UTC011: the whole layout is checked and an AREA never counts as overlap', () => {
    const area = fp({ id: 'ar', code: 'ar', type: 'AREA', width: 6, depth: 6 });
    const rack = fp({ id: 'r', code: 'r', posX: 1, posY: 1 });
    expect(firstLayoutConflict([area, rack], floor)).toBeNull();
    expect(
      firstLayoutConflict(
        [rack, fp({ id: 's', code: 's', posX: 2, posY: 1.5 })],
        floor,
      ),
    ).toEqual({ reason: 'OVERLAP', code: 'r', withCode: 's' });
    expect(firstLayoutConflict([fp({ posX: 9.5, width: 2 })], floor)).toEqual({
      reason: 'OUTSIDE_FLOOR',
      code: 'a',
    });
  });
});

describe('Excel sheet InventoryLayout - rack generator', () => {
  const spec = (over: Partial<RackSpec> = {}): RackSpec => ({
    rackType: 'SELECTIVE_PALLET',
    bays: 2,
    levels: 3,
    slotsPerBay: 2,
    bayWidth: 2.7,
    depth: 1.1,
    levelHeights: [1.5, 1.2, 1],
    sides: 1,
    binCapacity: null,
    ...over,
  });

  it('UTC012: 2 bays x 3 levels x 2 slots give 3 LEVEL and 12 BIN nodes', () => {
    const nodes = generateRackChildren(spec(), 'A-03-R2');
    expect(nodes.filter((n) => n.type === 'LEVEL')).toHaveLength(3);
    expect(nodes.filter((n) => n.type === 'BIN')).toHaveLength(12);
  });

  it('UTC013: levels are numbered from the floor and bins continue across bays', () => {
    const nodes = generateRackChildren(spec(), 'A-03-R2');
    expect(nodes.filter((n) => n.type === 'LEVEL').map((n) => n.code)).toEqual([
      'A-03-R2-L1',
      'A-03-R2-L2',
      'A-03-R2-L3',
    ]);
    expect(
      nodes
        .filter((n) => n.type === 'BIN' && n.levelIndex === 1)
        .map((n) => n.code),
    ).toEqual([
      'A-03-R2-L1-B01',
      'A-03-R2-L1-B02',
      'A-03-R2-L1-B03',
      'A-03-R2-L1-B04',
    ]);
  });

  it('UTC014: a bin takes the position, size and capacity of its slot', () => {
    const bins = generateRackChildren(spec({ binCapacity: 4 }), 'R').filter(
      (n) => n.type === 'BIN' && n.levelIndex === 2,
    );
    expect(bins[0]).toMatchObject({
      posX: 0,
      posZ: 1.5,
      width: 1.35,
      height: 1.2,
      capacity: 4,
    });
    expect(bins[2]).toMatchObject({ posX: 2.7, bayIndex: 2 });
  });

  it('UTC015: two sides give 30 unique codes and the back side ends in -S2', () => {
    const nodes = generateRackChildren(spec({ sides: 2 }), 'R');
    expect(nodes).toHaveLength(30);
    expect(new Set(nodes.map((n) => n.code)).size).toBe(30);
    expect(nodes.filter((n) => n.code.endsWith('-S2'))).toHaveLength(15);
  });

  it('UTC016: a cantilever rack has one full-length bin per level', () => {
    const nodes = generateRackChildren(
      spec({ rackType: 'CANTILEVER', slotsPerBay: 4 }),
      'R',
    );
    const bins = nodes.filter((n) => n.type === 'BIN');
    expect(bins).toHaveLength(3);
    expect(bins.every((b) => b.width === 5.4)).toBe(true);
  });

  it.each([
    ['levelHeights shorter than levels', { levelHeights: [1, 1] }],
    ['no bays', { bays: 0 }],
    ['fractional slotsPerBay', { slotsPerBay: 1.5 }],
    ['negative bayWidth', { bayWidth: -1 }],
    ['three sides', { sides: 3 }],
    ['zero binCapacity', { binCapacity: 0 }],
  ])('UTC017: %s is rejected', (_name, over) => {
    let caught: unknown;
    try {
      generateRackChildren(spec(over as Partial<RackSpec>), 'R');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      code: 'RACK_TEMPLATE_INVALID',
    });
  });

  it('UTC018: rack dimensions follow bays, sides and level heights', () => {
    expect(rackDimensions(spec())).toEqual({
      width: 5.4,
      depth: 1.1,
      height: 3.7,
    });
    expect(rackDimensions(spec({ sides: 2 })).depth).toBe(2.2);
  });
});

describe('Excel sheet InventoryLayout - StockUnitsService.move', () => {
  let tx: any;
  let service: StockUnitsService;
  const user = { userId: 'U1', systemRole: 'TENANT_OWNER' } as never;
  const unit = (serial: string, over: Record<string, unknown> = {}) => ({
    id: `id-${serial}`,
    serial_code: serial,
    status: 'IN_STOCK',
    location_id: 'WH-01',
    storage_node_id: null,
    ...over,
  });
  const node = (over: Record<string, unknown> = {}) => ({
    id: 'N1',
    code: 'A-01-L1-B01',
    type: 'BIN',
    status: 'ACTIVE',
    location_id: 'WH-01',
    capacity: null,
    ...over,
  });
  const move = (dto: Record<string, unknown>) =>
    service.move(user, 'T1', dto as never);
  const codeOf = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (error) {
      const e = error as BadRequestException;
      return { type: e.constructor, body: e.getResponse() as any };
    }
    throw new Error('expected rejection');
  };

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn(),
      location: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'WH-01', type: 'WAREHOUSE' }),
      },
      storageNode: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      skuPlacement: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: 0 } }),
      },
      stockUnit: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma: any = { $transaction: jest.fn((cb: any) => cb(tx)) };
    service = new StockUnitsService(prisma, {} as never);
  });

  it('UTC019: an empty request is rejected', async () => {
    const r = await codeOf(move({ serials: [], unitIds: [] }));
    expect(r.type).toBe(BadRequestException);
    expect(r.body.code).toBe('VALIDATION_FAILED');
  });

  it('UTC020: the same serial twice is rejected', async () => {
    const r = await codeOf(
      move({ serials: ['GXL-GL205-DEN-U1', 'GXL-GL205-DEN-U1'] }),
    );
    expect(r.type).toBe(BadRequestException);
    expect(r.body.code).toBe('STOCK_UNIT_DUPLICATE_IN_REQUEST');
  });

  it('UTC021: an unknown serial is not found', async () => {
    tx.$queryRaw.mockResolvedValueOnce([]);
    const r = await codeOf(move({ serials: ['KHONG-CO'] }));
    expect(r.type).toBe(NotFoundException);
    expect(r.body.code).toBe('STOCK_UNIT_NOT_FOUND');
  });

  it('UTC022: a unit that is not in stock cannot be placed', async () => {
    tx.$queryRaw.mockResolvedValueOnce([
      unit('GXL-GL205-DEN-U1', { status: 'PACKED' }),
    ]);
    const r = await codeOf(move({ serials: ['GXL-GL205-DEN-U1'] }));
    expect(r.type).toBe(ConflictException);
    expect(r.body.code).toBe('STOCK_UNIT_NOT_AVAILABLE');
  });

  it('UTC023: units at two locations cannot be moved together', async () => {
    tx.$queryRaw.mockResolvedValueOnce([
      unit('U1'),
      unit('U2', { location_id: 'WH-02' }),
    ]);
    const r = await codeOf(move({ serials: ['U1', 'U2'] }));
    expect(r.type).toBe(BadRequestException);
    expect(r.body.code).toBe('STORAGE_NODE_WRONG_LOCATION');
  });

  it('UTC024: a RACK or LEVEL cannot hold units', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([unit('U1')])
      .mockResolvedValueOnce([node({ type: 'RACK' })]);
    const r = await codeOf(move({ serials: ['U1'], toStorageNodeId: 'N1' }));
    expect(r.type).toBe(BadRequestException);
    expect(r.body.code).toBe('STORAGE_NODE_NOT_HOLDING');
  });

  it('UTC025: an inactive bin cannot receive units', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([unit('U1')])
      .mockResolvedValueOnce([node()]);
    tx.storageNode.findMany
      .mockResolvedValueOnce([{ id: 'N1', parentId: null, status: 'INACTIVE' }])
      .mockResolvedValueOnce([{ status: 'INACTIVE' }]);
    const r = await codeOf(move({ serials: ['U1'], toStorageNodeId: 'N1' }));
    expect(r.type).toBe(ConflictException);
    expect(r.body.code).toBe('STORAGE_NODE_NOT_HOLDING');
  });

  it('UTC026: a bin without room is refused with the free space', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([unit('U1'), unit('U2')])
      .mockResolvedValueOnce([node({ capacity: 4 })]);
    tx.stockUnit.count.mockResolvedValue(3);
    const r = await codeOf(
      move({
        serials: ['U1', 'U2'],
        toStorageNodeId: 'N1',
        allowOverCapacity: false,
      }),
    );
    expect(r.type).toBe(ConflictException);
    expect(r.body.code).toBe('STORAGE_NODE_FULL');
    expect(r.body.details).toMatchObject({ free: 1, requested: 2 });
  });
});
