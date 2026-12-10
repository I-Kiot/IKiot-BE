import { BadRequestException } from '@nestjs/common';
import { ErrorCode } from '../../common/errors/error-codes';
import { RackType, StorageNodeType } from '../../common/constants/storage-node';

/** Thông số một kệ; chụp vào `StorageNode.rackSpec` lúc sinh. */
export interface RackSpec {
  rackType: RackType;
  bays: number;
  levels: number;
  slotsPerBay: number;
  /** Bề rộng một khoang (m). */
  bayWidth: number;
  /** Chiều sâu MỘT mặt kệ (m); kệ hai mặt có tổng sâu = depth * sides. */
  depth: number;
  /** Chiều cao của TỪNG tầng (m), xếp chồng từ sàn lên; tổng = chiều cao kệ. Độ dài = levels. */
  levelHeights: number[];
  sides: number;
  binCapacity?: number | null;
}

/** Nút con sinh ra, toạ độ tính bằng mét theo khung của kệ (gốc ở góc trái-trước-sàn). */
export interface GeneratedRackNode {
  type: typeof StorageNodeType.LEVEL | typeof StorageNodeType.BIN;
  code: string;
  /** Mã của LEVEL cha (null với LEVEL, cha là kệ). */
  parentCode: string | null;
  posX: number;
  posY: number;
  posZ: number;
  width: number;
  depth: number;
  height: number;
  /** Chỉ số 1-based: khoang, tầng (1 = sát sàn), ô trong khoang. */
  bayIndex: number | null;
  levelIndex: number;
  slotIndex: number | null;
  capacity: number | null;
}

export const RACK_LIMITS = { bays: 60, levels: 20, slotsPerBay: 20 } as const;

const RACK_TYPES: readonly string[] = Object.values(RackType);

function invalid(message: string): never {
  throw new BadRequestException({
    code: ErrorCode.RACK_TEMPLATE_INVALID,
    message,
  });
}

const isPosInt = (n: unknown, max: number): boolean =>
  Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max;

const isPosNum = (n: unknown): boolean =>
  typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Kiểm thông số kệ; sai thì ném RACK_TEMPLATE_INVALID. */
export function validateRackSpec(spec: RackSpec): void {
  if (!RACK_TYPES.includes(spec.rackType)) invalid('Unknown rackType');
  if (!isPosInt(spec.bays, RACK_LIMITS.bays)) invalid('bays out of range');
  if (!isPosInt(spec.levels, RACK_LIMITS.levels))
    invalid('levels out of range');
  if (!isPosInt(spec.slotsPerBay, RACK_LIMITS.slotsPerBay))
    invalid('slotsPerBay out of range');
  if (spec.sides !== 1 && spec.sides !== 2) invalid('sides must be 1 or 2');
  if (!isPosNum(spec.bayWidth)) invalid('bayWidth must be positive');
  if (!isPosNum(spec.depth)) invalid('depth must be positive');
  if (
    !Array.isArray(spec.levelHeights) ||
    spec.levelHeights.length !== spec.levels
  )
    invalid('levelHeights length must equal levels');
  if (!spec.levelHeights.every(isPosNum))
    invalid('levelHeights must all be positive');
  if (
    spec.binCapacity != null &&
    !(Number.isInteger(spec.binCapacity) && spec.binCapacity >= 1)
  )
    invalid('binCapacity must be a positive integer');
}

/** Làm tròn 4 chữ số thập phân để toạ độ không dính sai số dấu phẩy động. */
const r = (n: number): number => Math.round(n * 10000) / 10000;

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Kích thước tổng của kệ (m): ngang theo khoang, sâu theo số mặt, cao = tổng các tầng. */
export function rackDimensions(spec: RackSpec): {
  width: number;
  depth: number;
  height: number;
} {
  validateRackSpec(spec);
  return {
    width: r(spec.bays * spec.bayWidth),
    depth: r(spec.depth * spec.sides),
    height: r(spec.levelHeights.reduce((a, b) => a + b, 0)),
  };
}

/**
 * Sinh LEVEL + BIN của một kệ.
 * Mã: LEVEL `{rack}-L{n}`, BIN `{rack}-L{n}-B{nn}`; mặt sau thêm hậu tố `-S2` (ô đánh số lại từ 01).
 * CANTILEVER không chia ô: mỗi tầng một BIN dài hết kệ.
 */
export function generateRackChildren(
  spec: RackSpec,
  rackCode: string,
): GeneratedRackNode[] {
  validateRackSpec(spec);
  const cantilever = spec.rackType === RackType.CANTILEVER;
  const slots = cantilever ? 1 : spec.slotsPerBay;
  const totalWidth = spec.bays * spec.bayWidth;
  const slotWidth = spec.bayWidth / slots;
  const capacity = spec.binCapacity ?? null;
  const out: GeneratedRackNode[] = [];

  for (let side = 1; side <= spec.sides; side++) {
    const suffix = side === 2 ? '-S2' : '';
    const posY = r((side - 1) * spec.depth);
    let posZ = 0;
    for (let level = 1; level <= spec.levels; level++) {
      const height = spec.levelHeights[level - 1];
      const levelCode = `${rackCode}-L${level}${suffix}`;
      out.push({
        type: StorageNodeType.LEVEL,
        code: levelCode,
        parentCode: null,
        posX: 0,
        posY,
        posZ: r(posZ),
        width: r(totalWidth),
        depth: spec.depth,
        height,
        bayIndex: null,
        levelIndex: level,
        slotIndex: null,
        capacity: null,
      });
      if (cantilever) {
        out.push({
          type: StorageNodeType.BIN,
          code: `${rackCode}-L${level}-B01${suffix}`,
          parentCode: levelCode,
          posX: 0,
          posY,
          posZ: r(posZ),
          width: r(totalWidth),
          depth: spec.depth,
          height,
          bayIndex: 1,
          levelIndex: level,
          slotIndex: 1,
          capacity,
        });
      } else {
        // Số ô liên tục qua các khoang, trái sang phải
        let seq = 0;
        for (let bay = 1; bay <= spec.bays; bay++) {
          for (let slot = 1; slot <= slots; slot++) {
            seq++;
            out.push({
              type: StorageNodeType.BIN,
              code: `${rackCode}-L${level}-B${pad2(seq)}${suffix}`,
              parentCode: levelCode,
              posX: r((bay - 1) * spec.bayWidth + (slot - 1) * slotWidth),
              posY,
              posZ: r(posZ),
              width: r(slotWidth),
              depth: spec.depth,
              height,
              bayIndex: bay,
              levelIndex: level,
              slotIndex: slot,
              capacity,
            });
          }
        }
      }
      posZ += height;
    }
  }
  return out;
}
