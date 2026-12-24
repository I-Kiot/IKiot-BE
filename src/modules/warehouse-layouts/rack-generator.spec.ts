import { generateRackChildren, rackDimensions } from './rack-generator';
import type { RackSpec } from './rack-generator';

const base: RackSpec = {
  rackType: 'SELECTIVE_PALLET',
  bays: 2,
  levels: 3,
  slotsPerBay: 2,
  bayWidth: 2.7,
  depth: 1.1,
  levelHeights: [1.5, 1.2, 1],
  sides: 1,
  binCapacity: 4,
};

const invalid = { response: { code: 'RACK_TEMPLATE_INVALID' } };

describe('generateRackChildren', () => {
  it('makes 3 LEVEL and 12 BIN for 2 bays x 3 levels x 2 slots', () => {
    const nodes = generateRackChildren(base, 'A-03-R2');
    expect(nodes.filter((n) => n.type === 'LEVEL')).toHaveLength(3);
    expect(nodes.filter((n) => n.type === 'BIN')).toHaveLength(12);
  });

  it('numbers levels from the floor and bins continuously across bays', () => {
    const nodes = generateRackChildren(base, 'A-03-R2');
    const levels = nodes.filter((n) => n.type === 'LEVEL');
    expect(levels.map((l) => l.code)).toEqual([
      'A-03-R2-L1',
      'A-03-R2-L2',
      'A-03-R2-L3',
    ]);
    expect(levels.map((l) => l.posZ)).toEqual([0, 1.5, 2.7]);
    const l1 = nodes.filter((n) => n.code.startsWith('A-03-R2-L1-B'));
    expect(l1.map((b) => b.code)).toEqual([
      'A-03-R2-L1-B01',
      'A-03-R2-L1-B02',
      'A-03-R2-L1-B03',
      'A-03-R2-L1-B04',
    ]);
    expect(l1.map((b) => [b.bayIndex, b.slotIndex])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
      [2, 2],
    ]);
  });

  it('places bins by bay and slot with the geometry of their level', () => {
    const nodes = generateRackChildren(base, 'R');
    const b = (code: string) => nodes.find((n) => n.code === code)!;
    expect(b('R-L1-B01')).toMatchObject({
      parentCode: 'R-L1',
      posX: 0,
      posY: 0,
      posZ: 0,
      width: 1.35,
      depth: 1.1,
      height: 1.5,
      capacity: 4,
    });
    expect(b('R-L1-B04').posX).toBe(4.05);
    expect(b('R-L2-B03')).toMatchObject({ posX: 2.7, posZ: 1.5, height: 1.2 });
    expect(b('R-L3-B02')).toMatchObject({ levelIndex: 3, posZ: 2.7 });
  });

  it('adds a back side with the -S2 suffix for two-sided racks', () => {
    const nodes = generateRackChildren({ ...base, sides: 2 }, 'R');
    expect(nodes).toHaveLength(30);
    const back = nodes.find((n) => n.code === 'R-L1-B01-S2')!;
    expect(back).toMatchObject({ posY: 1.1, parentCode: 'R-L1-S2' });
    expect(nodes.find((n) => n.code === 'R-L2-S2')).toBeDefined();
    expect(new Set(nodes.map((n) => n.code)).size).toBe(30);
  });

  it('does not split a cantilever: one full-length bin per level', () => {
    const nodes = generateRackChildren(
      { ...base, rackType: 'CANTILEVER', slotsPerBay: 4 },
      'C',
    );
    const bins = nodes.filter((n) => n.type === 'BIN');
    expect(bins.map((b) => b.code)).toEqual([
      'C-L1-B01',
      'C-L2-B01',
      'C-L3-B01',
    ]);
    expect(bins[0]).toMatchObject({ posX: 0, width: 5.4 });
  });

  it('rejects a bad spec with RACK_TEMPLATE_INVALID', () => {
    const bad = (patch: Partial<RackSpec>) => () =>
      generateRackChildren({ ...base, ...patch }, 'R');
    expect(bad({ levelHeights: [1, 1] })).toThrow();
    try {
      bad({ levelHeights: [1, 1] })();
      throw new Error('expected a throw');
    } catch (e) {
      expect(e).toMatchObject(invalid);
    }
    expect(bad({ levelHeights: [1, 0, 1] })).toThrow();
    expect(bad({ bays: 0 })).toThrow();
    expect(bad({ slotsPerBay: 1.5 })).toThrow();
    expect(bad({ bayWidth: -1 })).toThrow();
    expect(bad({ depth: NaN })).toThrow();
    expect(bad({ sides: 3 })).toThrow();
    expect(bad({ rackType: 'X' as never })).toThrow();
    expect(bad({ binCapacity: 0 })).toThrow();
  });
});

describe('rackDimensions', () => {
  it('sums bays, sides and level heights', () => {
    expect(rackDimensions(base)).toEqual({
      width: 5.4,
      depth: 1.1,
      height: 3.7,
    });
    expect(rackDimensions({ ...base, sides: 2 }).depth).toBe(2.2);
  });
});
