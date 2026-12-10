import {
  Footprint,
  cutByResize,
  firstLayoutConflict,
  firstSpaceConflict,
  footprintsOverlap,
  insideFloor,
  restackLevels,
  sizeConflict,
  stackLevels,
} from './layout-space';

const fp = (over: Partial<Footprint> & { id: string }): Footprint => ({
  code: over.id,
  type: 'RACK',
  posX: 0,
  posY: 0,
  width: 2,
  depth: 1,
  rotation: 0,
  height: 2,
  ...over,
});

const floor = { width: 10, depth: 10, height: 3 };

describe('layout-space', () => {
  it('treats touching edges as no overlap', () => {
    expect(footprintsOverlap(fp({ id: 'a' }), fp({ id: 'b', posX: 2 }))).toBe(
      false,
    );
    expect(footprintsOverlap(fp({ id: 'a' }), fp({ id: 'b', posX: 1.9 }))).toBe(
      true,
    );
  });

  it('rotates around the centre', () => {
    // 4 x 1 xoay 90° quanh tâm (2, 0.5) thành 1 x 4 từ x=1.5..2.5, y=-1.5..2.5: ra khỏi sàn ở cạnh trên.
    const r = fp({ id: 'a', width: 4, rotation: 90 });
    expect(insideFloor(r, floor)).toBe(false);
    expect(insideFloor({ ...r, posY: 2 }, floor)).toBe(true);
  });

  it('reports the first conflict of the changed footprint only', () => {
    const a = fp({ id: 'a' });
    const b = fp({ id: 'b', posX: 3 });
    const old1 = fp({ id: 'o1', posX: 6 });
    const old2 = fp({ id: 'o2', posX: 6.5 }); // đã chồng o1 từ trước
    expect(firstSpaceConflict([a], [a, b, old1, old2], floor)).toBeNull();
    expect(
      firstSpaceConflict([{ ...a, posX: 2.5 }], [a, b, old1, old2], floor),
    ).toEqual({ reason: 'OVERLAP', code: 'a', withCode: 'b' });
  });

  it('lets an AREA contain racks but not leave the floor', () => {
    const area = fp({
      id: 'k',
      type: 'AREA',
      width: 6,
      depth: 6,
      height: null,
    });
    const rack = fp({ id: 'r', posX: 1, posY: 1 });
    expect(firstSpaceConflict([area], [area, rack], floor)).toBeNull();
    expect(firstSpaceConflict([rack], [area, rack], floor)).toBeNull();
    expect(
      firstSpaceConflict([{ ...area, posX: 5 }], [area, rack], floor),
    ).toEqual({ reason: 'OUTSIDE_FLOOR', code: 'k' });
  });

  it('refuses something taller than the floor', () => {
    expect(
      firstSpaceConflict([fp({ id: 'a', height: 3.5 })], [], floor),
    ).toEqual({ reason: 'TOO_TALL', code: 'a', height: 3.5, maxHeight: 3 });
    expect(
      firstSpaceConflict([fp({ id: 'a', height: 3 })], [], floor),
    ).toBeNull();
  });

  it('only checks overlap when there is no floor', () => {
    expect(
      firstSpaceConflict([fp({ id: 'a', posX: -5, height: 99 })], [], null),
    ).toBeNull();
  });

  it('names what a resize would cut, ignoring what was already wrong', () => {
    const items = [
      fp({ id: 'in', posX: 7 }), // x 7..9
      fp({ id: 'tall', height: 2.8 }),
      fp({ id: 'already-out', posX: 9.5 }),
    ];
    expect(
      cutByResize(items, floor, { width: 8, depth: 10, height: 2.5 }),
    ).toEqual(['in', 'tall']);
    expect(
      cutByResize(items, null, { width: 20, depth: 20, height: 5 }),
    ).toEqual([]);
  });

  it('restacks the levels above when one level grows', () => {
    expect(restackLevels([1, 1, 1], 2, 1.5)).toEqual({
      levelHeights: [1, 1.5, 1],
      posZ: [0, 1, 2.5],
      total: 3.5,
    });
  });

  it('stacks every level from the floor', () => {
    expect(stackLevels([2, 0.5, 1.25])).toEqual({
      levelHeights: [2, 0.5, 1.25],
      posZ: [0, 2, 2.5],
      total: 3.75,
    });
  });

  it('a size edit only has to fit the floor, in either orientation', () => {
    const wide = { width: 10, depth: 4, height: 3 };
    // Đè vật khác hay lòi ra ngoài ở chỗ đang đứng không tính.
    expect(sizeConflict(fp({ id: 'a', posX: 9, width: 3 }), wide)).toBeNull();
    // 3 x 8 không lọt 10 x 4 theo chiều đứng, nhưng xoay 90° thì lọt.
    expect(sizeConflict(fp({ id: 'a', width: 3, depth: 8 }), wide)).toBeNull();
    expect(sizeConflict(fp({ id: 'a', width: 11, depth: 1 }), wide)).toEqual({
      reason: 'TOO_BIG',
      code: 'a',
      width: 11,
      depth: 1,
      maxWidth: 10,
      maxDepth: 4,
    });
    expect(sizeConflict(fp({ id: 'a', height: 3.5 }), wide)).toMatchObject({
      reason: 'TOO_TALL',
    });
    expect(sizeConflict(fp({ id: 'a', width: 99 }), null)).toBeNull();
  });

  it('a layout save checks every node, not only the moved ones', () => {
    const a = fp({ id: 'a' });
    const b = fp({ id: 'b', posX: 1 });
    const c = fp({ id: 'c', posX: 5 });
    expect(firstLayoutConflict([a, b, c], floor)).toEqual({
      reason: 'OVERLAP',
      code: 'a',
      withCode: 'b',
    });
    expect(firstLayoutConflict([a, { ...b, posX: 3 }, c], floor)).toBeNull();
    expect(
      firstLayoutConflict([a, fp({ id: 'z', type: 'AREA', width: 9 })], floor),
    ).toBeNull();
    expect(firstLayoutConflict([a, fp({ id: 'o', posX: 9.5 })], floor)).toEqual(
      { reason: 'OUTSIDE_FLOOR', code: 'o' },
    );
  });
});
