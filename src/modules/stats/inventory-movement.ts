import {
  InventoryTxType,
  LotSourceType,
} from '../../common/constants/inventory-ledger';

/** Phân loại dòng sổ kho vào cột báo cáo Nhập - Xuất - Tồn (hàm thuần, không đụng DB). */

export const MovementPool = {
  SELLABLE: 'SELLABLE',
  DAMAGED: 'DAMAGED',
} as const;
export type MovementPool = (typeof MovementPool)[keyof typeof MovementPool];

export const MOVEMENT_POOLS: readonly string[] = Object.values(MovementPool);

export type MovementDirection = 'IN' | 'OUT';

/** Cột nhập / xuất của hàng bán được. */
export const SELLABLE_IN_COLUMNS = [
  'supplier',
  'workshop',
  'transferIn',
  'customerReturn',
  'adjustSurplus',
  'other',
] as const;
export const SELLABLE_OUT_COLUMNS = [
  'sale',
  'transferOut',
  'adjustShortage',
  'toDamaged',
  'other',
] as const;

/** Cột nhập / xuất của hàng hỏng. */
export const DAMAGED_IN_COLUMNS = [
  'defect',
  'returnDamaged',
  'markedDamaged',
  'other',
] as const;
export const DAMAGED_OUT_COLUMNS = ['repaired', 'writeOff', 'other'] as const;

export function columnsOf(pool: MovementPool): {
  in: readonly string[];
  out: readonly string[];
} {
  return pool === MovementPool.DAMAGED
    ? { in: DAMAGED_IN_COLUMNS, out: DAMAGED_OUT_COLUMNS }
    : { in: SELLABLE_IN_COLUMNS, out: SELLABLE_OUT_COLUMNS };
}

export interface LedgerLine {
  type: string;
  quantity: number;
  /** `inventory_lots.source_type` của lô dòng này đụng tới. */
  lotSource: string | null;
  pool: MovementPool;
}

export interface MovementColumn {
  direction: MovementDirection;
  column: string;
}

/** Dòng sổ thuộc cột nào; `null` là dòng không tính (số lượng 0, `TRANSFER_LOSS`). */
export function classifyLedgerLine(line: LedgerLine): MovementColumn | null {
  if (line.quantity === 0 || line.type === InventoryTxType.TRANSFER_LOSS) {
    return null;
  }
  const direction: MovementDirection = line.quantity > 0 ? 'IN' : 'OUT';
  const column =
    line.pool === MovementPool.DAMAGED
      ? damagedColumn(line.type, direction)
      : sellableColumn(line.type, direction, line.lotSource);
  return { direction, column };
}

function sellableColumn(
  type: string,
  direction: MovementDirection,
  lotSource: string | null,
): string {
  if (direction === 'IN') {
    switch (type) {
      case InventoryTxType.IMPORT:
        if (lotSource === LotSourceType.SUPPLIER) return 'supplier';
        if (lotSource === LotSourceType.WORKSHOP) return 'workshop';
        if (
          lotSource === LotSourceType.ADJUSTMENT ||
          lotSource === LotSourceType.OPENING
        ) {
          return 'adjustSurplus';
        }
        return 'other';
      case InventoryTxType.TRANSFER_IN:
        return 'transferIn';
      case InventoryTxType.SALE_REVERSAL:
      case InventoryTxType.RETURN_GOOD:
        return 'customerReturn';
      case InventoryTxType.ADJUST:
      case InventoryTxType.OPENING:
        return 'adjustSurplus';
      default:
        // Gồm REPAIRED: hàng sửa xong về lại hàng bán được.
        return 'other';
    }
  }
  switch (type) {
    case InventoryTxType.SALE:
      return 'sale';
    case InventoryTxType.TRANSFER_OUT:
      return 'transferOut';
    case InventoryTxType.ADJUST:
      return 'adjustShortage';
    case InventoryTxType.MARK_DAMAGED:
      return 'toDamaged';
    default:
      return 'other';
  }
}

function damagedColumn(type: string, direction: MovementDirection): string {
  if (direction === 'IN') {
    switch (type) {
      case InventoryTxType.DEFECT:
        return 'defect';
      case InventoryTxType.RETURN_DAMAGED:
        return 'returnDamaged';
      case InventoryTxType.MARK_DAMAGED:
        return 'markedDamaged';
      default:
        return 'other';
    }
  }
  switch (type) {
    case InventoryTxType.REPAIRED:
      return 'repaired';
    case InventoryTxType.WRITE_OFF:
      return 'writeOff';
    default:
      return 'other';
  }
}

export interface QtyValue {
  quantity: number;
  value: number;
}

/** Dòng báo cáo: tồn đầu, nhập / xuất chia theo cột, tồn cuối. */
export interface MovementFigures {
  opening: QtyValue;
  inbound: QtyValue & { columns: Record<string, QtyValue> };
  outbound: QtyValue & { columns: Record<string, QtyValue> };
  closing: QtyValue;
}

/** Một nhóm đã cộng từ SQL: cùng loại / dấu / nguồn lô / trước hay trong kỳ. */
export interface MovementGroup {
  type: string;
  quantity: number;
  value: number;
  lotSource: string | null;
  /** Đã có từ trước `fromDate`: thuộc tồn đầu. */
  beforePeriod: boolean;
}

const money = (n: number) => Math.round(n * 100) / 100;

/** Gom các nhóm của một khoá (SKU hoặc SKU x nơi) thành một dòng báo cáo. */
export function buildFigures(
  groups: MovementGroup[],
  pool: MovementPool,
): MovementFigures {
  const cols = columnsOf(pool);
  const zero = (names: readonly string[]) =>
    Object.fromEntries(
      names.map((name) => [name, { quantity: 0, value: 0 }]),
    ) as Record<string, QtyValue>;
  const inbound = { quantity: 0, value: 0, columns: zero(cols.in) };
  const outbound = { quantity: 0, value: 0, columns: zero(cols.out) };
  const opening = { quantity: 0, value: 0 };

  for (const group of groups) {
    if (group.beforePeriod) {
      opening.quantity += group.quantity;
      opening.value += group.value;
      continue;
    }
    const hit = classifyLedgerLine({
      type: group.type,
      quantity: group.quantity,
      lotSource: group.lotSource,
      pool,
    });
    if (!hit) continue;
    // Xuất ghi số dương: cột xuất là lượng đã ra.
    const sign = hit.direction === 'IN' ? 1 : -1;
    const side = hit.direction === 'IN' ? inbound : outbound;
    const cell = side.columns[hit.column];
    cell.quantity += sign * group.quantity;
    cell.value += sign * group.value;
    side.quantity += sign * group.quantity;
    side.value += sign * group.value;
  }

  const round = (qv: QtyValue) => ({ ...qv, value: money(qv.value) });
  for (const side of [inbound, outbound]) {
    side.value = money(side.value);
    for (const cell of Object.values(side.columns))
      cell.value = money(cell.value);
  }
  return {
    opening: round(opening),
    inbound,
    outbound,
    closing: {
      quantity: opening.quantity + inbound.quantity - outbound.quantity,
      value: money(opening.value + inbound.value - outbound.value),
    },
  };
}
