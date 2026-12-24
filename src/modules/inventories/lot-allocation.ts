/** Luật phân bổ lô, dạng hàm thuần. */

export interface LotSlice {
  lotId: string;
  quantity: number;
}

/** Vết lô: mỗi phần hàng trả về đi từ lô gốc nào sang lô đích nào (gốc null = lô mới không có lô gốc). */
export interface LotTrace {
  placed: { fromLotId: string | null; toLotId: string; quantity: number }[];
}

export interface DrawableLot {
  id: string;
  remainingQuantity: number;
  receivedAt: Date;
  /** Chỉ đặt trên lô làm riêng cho một dòng đơn tuỳ chỉnh. */
  orderItemId: string | null;
}

/** Chọn lô bị trừ: lô làm riêng trước, rồi lô dùng chung cũ nhất. */
export function planDraw(
  lots: readonly DrawableLot[],
  quantity: number,
  forOrderItemId?: string | null,
): LotSlice[] | null {
  const own = forOrderItemId
    ? lots.filter((lot) => lot.orderItemId === forOrderItemId)
    : [];
  const shared = lots
    .filter((lot) => lot.orderItemId === null)
    .sort(
      (a, b) =>
        a.receivedAt.getTime() - b.receivedAt.getTime() ||
        a.id.localeCompare(b.id),
    );

  const slices: LotSlice[] = [];
  let left = quantity;
  for (const lot of [...own, ...shared]) {
    if (left <= 0) break;
    const take = Math.min(left, lot.remainingQuantity);
    if (take <= 0) continue;
    slices.push({ lotId: lot.id, quantity: take });
    left -= take;
  }
  return left > 0 ? null : slices;
}

/** Rút đúng các lô được ghim; null nếu có lô lạ (không nằm trong tập đã khoá) hoặc lô không đủ. */
export function planPinnedDraw(
  lots: readonly DrawableLot[],
  pinned: readonly LotSlice[],
): LotSlice[] | null {
  const merged = new Map<string, number>();
  for (const slice of pinned) {
    if (!(slice.quantity > 0)) return null;
    merged.set(slice.lotId, (merged.get(slice.lotId) ?? 0) + slice.quantity);
  }
  const slices: LotSlice[] = [];
  for (const [lotId, quantity] of merged) {
    const lot = lots.find((item) => item.id === lotId);
    if (!lot || lot.remainingQuantity < quantity) return null;
    slices.push({ lotId, quantity });
  }
  return slices;
}

export interface DrawnLot {
  lotId: string;
  /** Số đơn vị chứng từ này đã lấy khỏi lô. */
  drawn: number;
  /** Số đơn vị đã trả lại theo cùng chứng từ. */
  returned: number;
}

/** Chia hàng trả về vào các lô chứng từ đã lấy; lô được ghim đi trước đúng số, phần còn lại theo thứ tự cũ. */
export function planReturn(
  lots: readonly DrawnLot[],
  quantity: number,
  pinned: readonly LotSlice[] = [],
): LotSlice[] | null {
  const slices: LotSlice[] = [];
  const room = new Map(
    lots.map((lot) => [lot.lotId, lot.drawn - lot.returned]),
  );
  let left = quantity;
  for (const slice of pinned) {
    const free = room.get(slice.lotId);
    if (!(slice.quantity > 0) || free === undefined || free < slice.quantity)
      return null;
    if (slice.quantity > left) return null;
    room.set(slice.lotId, free - slice.quantity);
    slices.push({ lotId: slice.lotId, quantity: slice.quantity });
    left -= slice.quantity;
  }
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(left, room.get(lot.lotId) ?? 0);
    if (take <= 0) continue;
    slices.push({ lotId: lot.lotId, quantity: take });
    left -= take;
  }
  return left > 0 ? null : slices;
}

/** Mức tồn sau mỗi phần khi áp dụng, tính từ mức trước cả phiếu. Dòng sổ cái lưu ở `balanceAfter`. */
export function runningBalances(
  before: number,
  signedQuantities: readonly number[],
): number[] {
  let balance = before;
  return signedQuantities.map((quantity) => (balance += quantity));
}

/** Giá vốn bình quân các đơn vị dòng đã lấy. */
export function averageUnitCost(
  rows: readonly { quantity: number; unitCost: number }[],
): number | null {
  let units = 0;
  let cost = 0;
  for (const row of rows) {
    units -= row.quantity;
    cost -= row.quantity * row.unitCost;
  }
  return units > 0 ? Math.round((cost / units) * 100) / 100 : null;
}
