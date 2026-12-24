// Serial của dòng đơn và của dòng hoá đơn, dựng lại từ lịch sử chiếc hàng (stock_unit_events).
// Không có cột lưu serial trên dòng hoá đơn: sự kiện PACK / SHIP / RETURN đã ghi dòng đơn của từng chiếc,
// kể cả sau khi chiếc được gỡ khỏi đơn (trả về, bán lại cho đơn khác), nên đọc ra được đúng serial từng thời điểm.
import type { Prisma } from '../../../generated/prisma/client';
import { UnitEventType, UnitStatus } from '../../common/constants/stock-unit';

/** Sự kiện đổi quan hệ chiếc ↔ dòng đơn. */
export const LINE_UNIT_EVENT_TYPES: readonly string[] = [
  UnitEventType.PACK,
  UnitEventType.UNPACK,
  UnitEventType.SHIP,
  UnitEventType.RETURN,
  UnitEventType.SALE_REVERSAL,
];

const RETURN_TYPES: readonly string[] = [
  UnitEventType.RETURN,
  UnitEventType.SALE_REVERSAL,
];

export interface LineUnitEvent {
  unitId: string;
  orderItemId: string;
  type: string;
  serialCode: string;
  serialSource: string;
}

/** Trạng thái của chiếc với dòng đơn: đang đóng gói, đã bán, hay đã trả về. */
export type LineSerialStatus =
  | typeof UnitStatus.PACKED
  | typeof UnitStatus.SOLD
  | typeof UnitStatus.RETURNED;

export interface LineSerial {
  serialCode: string;
  serialSource: string;
  status: LineSerialStatus;
}

export interface InvoiceSerial {
  serialCode: string;
  serialSource: string;
}

/** Sự kiện của các dòng đơn, theo thứ tự xảy ra. Một truy vấn cho mọi dòng. */
export async function loadLineUnitEvents(
  db: Pick<Prisma.TransactionClient, 'stockUnitEvent'>,
  tenantId: string,
  orderItemIds: readonly string[],
): Promise<LineUnitEvent[]> {
  if (orderItemIds.length === 0) return [];
  const rows = await db.stockUnitEvent.findMany({
    where: {
      tenantId,
      orderItemId: { in: [...new Set(orderItemIds)] },
      type: { in: [...LINE_UNIT_EVENT_TYPES] },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      unitId: true,
      orderItemId: true,
      type: true,
      unit: { select: { serialCode: true, serialSource: true } },
    },
  });
  return rows.map((row) => ({
    unitId: row.unitId,
    orderItemId: row.orderItemId!,
    type: row.type,
    serialCode: row.unit.serialCode,
    serialSource: row.unit.serialSource,
  }));
}

function groupByLine(
  events: readonly LineUnitEvent[],
): Map<string, LineUnitEvent[]> {
  const byLine = new Map<string, LineUnitEvent[]>();
  for (const event of events) {
    const list = byLine.get(event.orderItemId);
    if (list) list.push(event);
    else byLine.set(event.orderItemId, [event]);
  }
  return byLine;
}

/**
 * Serial hiện tại của từng dòng đơn, theo sự kiện cuối của mỗi chiếc trên dòng đó.
 * Chiếc đã gỡ khi huỷ đóng gói (UNPACK) không còn thuộc dòng nên bị bỏ.
 */
export function currentLineSerials(
  events: readonly LineUnitEvent[],
): Map<string, LineSerial[]> {
  const result = new Map<string, LineSerial[]>();
  for (const [lineId, lineEvents] of groupByLine(events)) {
    // Map giữ thứ tự chiếc xuất hiện lần đầu; xoá rồi đặt lại thì chiếc xuống cuối.
    const units = new Map<string, LineSerial>();
    for (const event of lineEvents) {
      if (event.type === UnitEventType.UNPACK) {
        units.delete(event.unitId);
        continue;
      }
      const status: LineSerialStatus =
        event.type === UnitEventType.PACK
          ? UnitStatus.PACKED
          : event.type === UnitEventType.SHIP
            ? UnitStatus.SOLD
            : UnitStatus.RETURNED;
      const existing = units.get(event.unitId);
      if (existing) existing.status = status;
      else {
        units.set(event.unitId, {
          serialCode: event.serialCode,
          serialSource: event.serialSource,
          status,
        });
      }
    }
    if (units.size > 0) result.set(lineId, [...units.values()]);
  }
  return result;
}

function distinctUnits(
  events: readonly LineUnitEvent[],
  types: readonly string[],
): LineUnitEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    if (!types.includes(event.type) || seen.has(event.unitId)) return false;
    seen.add(event.unitId);
    return true;
  });
}

/**
 * Chia serial của MỘT dòng đơn vào hoá đơn bán và các hoá đơn điều chỉnh, chỉ theo số lượng.
 *
 * - Hoá đơn bán = các chiếc đã bán trên dòng, trừ các chiếc trả về TRƯỚC khi phát hành. Hoá đơn bán đã trừ sẵn
 *   số trả trước đó (`saleUnits` nhỏ hơn số đã bán), nên số chiếc trả trước phát hành = đã bán − saleUnits,
 *   và đó là những chiếc trả về sớm nhất.
 * - Mỗi hoá đơn điều chỉnh, theo thứ tự phát hành, lấy tiếp số chiếc trả về bằng số lượng của nó.
 *
 * Chia theo số lượng chứ không so thời điểm phát hành với thời điểm sự kiện: `issuedAt` do máy chủ ứng dụng
 * ghi, còn `created_at` của sự kiện do Postgres ghi, hai đồng hồ có thể lệch nhau.
 */
export function allocateInvoiceSerials(
  events: readonly LineUnitEvent[],
  saleUnits: number,
  adjustmentUnits: readonly number[],
): { sale: InvoiceSerial[]; adjustments: InvoiceSerial[][] } {
  const shipped = distinctUnits(events, [UnitEventType.SHIP]);
  const returned = distinctUnits(events, RETURN_TYPES);
  const nettedCount = Math.max(0, shipped.length - Math.max(0, saleUnits));
  const netted = new Set(returned.slice(0, nettedCount).map((e) => e.unitId));
  const toSerial = (e: LineUnitEvent): InvoiceSerial => ({
    serialCode: e.serialCode,
    serialSource: e.serialSource,
  });

  const sale =
    saleUnits > 0
      ? shipped.filter((e) => !netted.has(e.unitId)).map(toSerial)
      : [];
  let cursor = nettedCount;
  const adjustments = adjustmentUnits.map((units) => {
    const taken = returned.slice(cursor, cursor + Math.max(0, units));
    cursor += taken.length;
    return taken.map(toSerial);
  });
  return { sale, adjustments };
}
