/**
 * Luật không gian của sơ đồ kho, thuần (không đọc DB) để unit test được.
 *
 * Quy ước toạ độ giống FE (`layout-geometry.ts`): (posX, posY) là góc trên-trái của hình chữ nhật CHƯA xoay,
 * `rotation` là độ, quay quanh TÂM. Hai bên phải giữ cùng phép tính: FE dùng để báo sớm và khoá nút lưu,
 * BE là nơi chặn thật.
 */

/** Một vật đặt trên sàn (mọi node trừ LEVEL / BIN). */
export interface Footprint {
  id: string;
  code: string;
  type: string;
  posX: number;
  posY: number;
  width: number;
  depth: number;
  rotation: number;
  /** Cao (m); null là không khai báo. */
  height: number | null;
}

export interface Floor {
  width: number;
  depth: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

const EPS = 1e-6;

/** LEVEL / BIN đi theo khung kệ, không nằm trên sàn. */
export function isOnFloor(type: string): boolean {
  return type !== 'LEVEL' && type !== 'BIN';
}

/** AREA là vùng chứa: được phép bao lên kệ / khu khác. Mọi loại còn lại không được chồng nhau. */
const mayOverlap = (a: Footprint, b: Footprint): boolean =>
  a.type === 'AREA' || b.type === 'AREA';

function corners(f: Footprint): Point[] {
  const cx = f.posX + f.width / 2;
  const cy = f.posY + f.depth / 2;
  const rad = ((f.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = f.width / 2;
  const hd = f.depth / 2;
  return [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ].map(([dx, dy]) => ({
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  }));
}

/** Chồng lấn thật (SAT); chỉ chạm cạnh thì không tính. */
export function footprintsOverlap(a: Footprint, b: Footprint): boolean {
  const ca = corners(a);
  const cb = corners(b);
  const axes: Point[] = [];
  for (const pts of [ca, cb]) {
    for (let i = 0; i < 2; i++) {
      axes.push({ x: -(pts[i + 1].y - pts[i].y), y: pts[i + 1].x - pts[i].x });
    }
  }
  for (const axis of axes) {
    const len = Math.hypot(axis.x, axis.y) || 1;
    const proj = (pts: Point[]) => {
      const v = pts.map((p) => (p.x * axis.x + p.y * axis.y) / len);
      return { min: Math.min(...v), max: Math.max(...v) };
    };
    const pa = proj(ca);
    const pb = proj(cb);
    if (pa.max <= pb.min + EPS || pb.max <= pa.min + EPS) return false;
  }
  return true;
}

/** Nằm trọn trong sàn (tính theo khung bao sau khi xoay). */
export function insideFloor(
  f: Footprint,
  floor: Pick<Floor, 'width' | 'depth'>,
): boolean {
  const pts = corners(f);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return (
    Math.min(...xs) >= -EPS &&
    Math.min(...ys) >= -EPS &&
    Math.max(...xs) <= floor.width + EPS &&
    Math.max(...ys) <= floor.depth + EPS
  );
}

export type SpaceConflict =
  | { reason: 'OUTSIDE_FLOOR'; code: string }
  | { reason: 'OVERLAP'; code: string; withCode: string }
  | { reason: 'TOO_TALL'; code: string; height: number; maxHeight: number }
  | {
      reason: 'TOO_BIG';
      code: string;
      width: number;
      depth: number;
      maxWidth: number;
      maxDepth: number;
    };

/**
 * Kích thước có vừa mặt bằng không, bỏ qua vị trí: cao không quá trần, và rộng × dài nằm lọt sàn theo một trong
 * hai chiều (xoay 90° là vừa thì vẫn được). Đây là điều kiện duy nhất khi SỬA kích thước (dựng lại kệ, đổi chiều
 * cao tầng, đổi cỡ khu): đè vật khác hay lòi ra ngoài sàn ở chỗ đang đứng thì vẫn lưu được, người dùng kéo ra chỗ
 * trống rồi mới lưu sắp xếp được (`firstLayoutConflict`).
 */
export function sizeConflict(
  f: Footprint,
  floor: Floor | null,
): SpaceConflict | null {
  if (!floor) return null;
  if (f.height != null && f.height > floor.height + EPS) {
    return {
      reason: 'TOO_TALL',
      code: f.code,
      height: f.height,
      maxHeight: floor.height,
    };
  }
  const fits = (w: number, d: number) =>
    w <= floor.width + EPS && d <= floor.depth + EPS;
  if (!fits(f.width, f.depth) && !fits(f.depth, f.width)) {
    return {
      reason: 'TOO_BIG',
      code: f.code,
      width: f.width,
      depth: f.depth,
      maxWidth: floor.width,
      maxDepth: floor.depth,
    };
  }
  return null;
}

/**
 * Lỗi đầu tiên trên CẢ mặt bằng (mọi vật, không chỉ vật vừa đổi): dùng khi lưu sắp xếp. Sửa kích thước có thể để
 * lại vật đè nhau / lòi ra ngoài sàn; sắp xếp chỉ lưu được khi cả sàn đã gọn.
 */
export function firstLayoutConflict(
  items: Footprint[],
  floor: Floor | null,
): SpaceConflict | null {
  for (const f of items) {
    if (!floor) break;
    if (f.height != null && f.height > floor.height + EPS) {
      return {
        reason: 'TOO_TALL',
        code: f.code,
        height: f.height,
        maxHeight: floor.height,
      };
    }
    if (!insideFloor(f, floor))
      return { reason: 'OUTSIDE_FLOOR', code: f.code };
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (mayOverlap(a, b)) continue;
      if (footprintsOverlap(a, b)) {
        return { reason: 'OVERLAP', code: a.code, withCode: b.code };
      }
    }
  }
  return null;
}

/**
 * Lỗi đầu tiên của các vật đang đổi (`changed`), xét trên sàn sau khi đổi.
 * `others` là mọi vật trên sàn của địa điểm (bản trước khi đổi); vật nằm trong `changed` lấy bản mới.
 * Chỉ vật đang đổi bị xét: hai vật cũ đã chồng nhau từ trước không chặn một thao tác khác.
 * Không có mặt bằng (`floor` null) thì chỉ xét chồng lấn.
 */
export function firstSpaceConflict(
  changed: Footprint[],
  others: Footprint[],
  floor: Floor | null,
): SpaceConflict | null {
  const changedIds = new Set(changed.map((f) => f.id));
  const world = [...others.filter((o) => !changedIds.has(o.id)), ...changed];
  for (const f of changed) {
    if (floor) {
      if (f.height != null && f.height > floor.height + EPS) {
        return {
          reason: 'TOO_TALL',
          code: f.code,
          height: f.height,
          maxHeight: floor.height,
        };
      }
      if (!insideFloor(f, floor))
        return { reason: 'OUTSIDE_FLOOR', code: f.code };
    }
    for (const o of world) {
      if (o.id === f.id || mayOverlap(f, o)) continue;
      if (footprintsOverlap(f, o)) {
        return { reason: 'OVERLAP', code: f.code, withCode: o.code };
      }
    }
  }
  return null;
}

/**
 * Vật bị cắt khi đổi mặt bằng từ `before` sang `after`: trước còn vừa mà sau không vừa
 * (ra ngoài sàn hoặc cao hơn trần). Vật đã sai từ trước không chặn việc đổi.
 */
export function cutByResize(
  items: Footprint[],
  before: Floor | null,
  after: Floor,
): string[] {
  const fits = (f: Footprint, floor: Floor) =>
    insideFloor(f, floor) &&
    (f.height == null || f.height <= floor.height + EPS);
  return items
    .filter((f) => (before ? fits(f, before) : true) && !fits(f, after))
    .map((f) => f.code);
}

/**
 * Xếp chồng các tầng từ sàn: `posZ` của tầng thứ i (1-based) là tổng chiều cao các tầng dưới nó, nên các tầng
 * không bao giờ đè nhau. `total` là chiều cao kệ.
 */
export function stackLevels(levelHeights: number[]): {
  levelHeights: number[];
  posZ: number[];
  total: number;
} {
  const posZ: number[] = [];
  let z = 0;
  for (const h of levelHeights) {
    posZ.push(Math.round(z * 10000) / 10000);
    z += h;
  }
  return {
    levelHeights: [...levelHeights],
    posZ,
    total: Math.round(z * 10000) / 10000,
  };
}

/** Chiều cao mới của các tầng khi đổi một tầng: tầng trên dịch lên theo. */
export function restackLevels(
  levelHeights: number[],
  levelIndex: number,
  height: number,
): { levelHeights: number[]; posZ: number[]; total: number } {
  return stackLevels(
    levelHeights.map((h, i) => (i === levelIndex - 1 ? height : h)),
  );
}
