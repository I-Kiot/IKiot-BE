import { ErrorCode } from '../../common/errors/error-codes';

// TODO: gộp với LotSlice / LotTrace của inventories khi task BE-3 xong.
export interface LotSlice {
  lotId: string;
  quantity: number;
}

export interface LotTrace {
  placed: { fromLotId: string | null; toLotId: string; quantity: number }[];
}

/** Gom các chiếc theo lô, giữ thứ tự lô xuất hiện đầu tiên. */
export function groupPinnedLots(
  units: readonly { lotId: string }[],
): LotSlice[] {
  const counts = new Map<string, number>();
  for (const unit of units) {
    counts.set(unit.lotId, (counts.get(unit.lotId) ?? 0) + 1);
  }
  return [...counts].map(([lotId, quantity]) => ({ lotId, quantity }));
}

export interface PickableUnit {
  id: string;
  unitNo: number;
  lotId: string;
  lotReceivedAt: Date;
  /** Chỉ đặt trên lô may riêng cho một dòng đơn. */
  lotOrderItemId: string | null;
}

/** Thứ tự tự chọn chiếc như planDraw: lô may riêng của dòng đơn, rồi lô dùng chung theo receivedAt, id; trong lô theo unitNo. */
export function orderForAutoPick<T extends PickableUnit>(
  units: readonly T[],
  forOrderItemId?: string | null,
): T[] {
  const own = forOrderItemId
    ? units.filter((u) => u.lotOrderItemId === forOrderItemId)
    : [];
  const shared = units.filter((u) => u.lotOrderItemId === null);
  const byLotThenNo = (a: T, b: T) =>
    a.lotId.localeCompare(b.lotId) || a.unitNo - b.unitNo;
  own.sort(byLotThenNo);
  shared.sort(
    (a, b) =>
      a.lotReceivedAt.getTime() - b.lotReceivedAt.getTime() ||
      byLotThenNo(a, b),
  );
  return [...own, ...shared];
}

export interface MapByTraceResult {
  /** Chiếc đi theo trace tới lô đích. */
  assignments: { unitId: string; toLotId: string }[];
  /** Số chiếc cần sinh mới theo từng lô đích (hàng đi trước khi bật SERIAL). */
  mint: { lotId: string; quantity: number }[];
  /** Chiếc có lô gốc không nằm trong trace hoặc dư so với số lượng trace. */
  unmatched: string[];
}

/** Đặt chiếc vào lô đích theo trace; phần trace còn thiếu chiếc thì trả số chiếc cần sinh theo lô đích. */
export function mapByTrace(
  units: readonly { id: string; lotId: string }[],
  trace: LotTrace,
): MapByTraceResult {
  const remaining = trace.placed.map((p) => ({ ...p }));
  const assignments: MapByTraceResult['assignments'] = [];
  const unmatched: string[] = [];

  for (const unit of units) {
    let placed = false;
    for (const p of remaining) {
      if (p.fromLotId === unit.lotId && p.quantity > 0) {
        p.quantity -= 1;
        assignments.push({ unitId: unit.id, toLotId: p.toLotId });
        placed = true;
        break;
      }
    }
    if (!placed) unmatched.push(unit.id);
  }

  const mintByLot = new Map<string, number>();
  for (const p of remaining) {
    if (p.quantity > 0) {
      mintByLot.set(p.toLotId, (mintByLot.get(p.toLotId) ?? 0) + p.quantity);
    }
  }
  const mint = [...mintByLot].map(([lotId, quantity]) => ({ lotId, quantity }));
  return { assignments, mint, unmatched };
}

export type SerialBatchError =
  | {
      code: typeof ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST;
      duplicates: string[];
    }
  | { code: typeof ErrorCode.STOCK_UNIT_COUNT_EXCEEDS; max: number };

/** Kiểm lô mã quét: trùng trong yêu cầu, hoặc nhiều hơn số lượng; hợp lệ thì trả null. */
export function validateSerialBatch(
  serials: readonly string[],
  quantity: number,
): SerialBatchError | null {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const s of serials) {
    if (seen.has(s)) duplicates.add(s);
    seen.add(s);
  }
  if (duplicates.size > 0) {
    return {
      code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
      duplicates: [...duplicates],
    };
  }
  if (serials.length > quantity) {
    return { code: ErrorCode.STOCK_UNIT_COUNT_EXCEEDS, max: quantity };
  }
  return null;
}
