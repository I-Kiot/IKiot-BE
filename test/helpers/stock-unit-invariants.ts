import type { PrismaService } from '../../src/prisma/prisma.service';

/** Kiểm 6 bất biến của sổ từng chiếc; gọi ở cuối mọi suite đụng tới chiếc. Trả mảng mô tả vi phạm. */
export async function stockUnitViolations(
  prisma: PrismaService,
  tenantId: string,
): Promise<string[]> {
  const out: string[] = [];

  // 1. Mỗi lô của SKU SERIAL: số chiếc IN_STOCK + PACKED bằng số còn lại của lô.
  const lotCounts = await prisma.$queryRaw<
    { id: string; remaining: number; units: number }[]
  >`
    SELECT l.id, l.remaining_quantity AS remaining, COUNT(u.id)::int AS units
    FROM inventory_lots l
    JOIN product_items p ON p.id = l.product_item_id AND p.tracking_mode = 'SERIAL'
    LEFT JOIN stock_units u ON u.lot_id = l.id AND u.status IN ('IN_STOCK', 'PACKED')
    WHERE l.tenant_id = ${tenantId}
    GROUP BY l.id, l.remaining_quantity
    HAVING COUNT(u.id) <> l.remaining_quantity`;
  for (const r of lotCounts) {
    out.push(
      `lot ${r.id}: remaining ${r.remaining} but ${r.units} IN_STOCK/PACKED units`,
    );
  }

  // 2. Chiếc IN_STOCK / PACKED cùng nơi và cùng cờ bán được với lô.
  const lotMismatch = await prisma.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM stock_units u JOIN inventory_lots l ON l.id = u.lot_id
    WHERE u.tenant_id = ${tenantId} AND u.status IN ('IN_STOCK', 'PACKED')
      AND (u.location_id IS DISTINCT FROM l.location_id OR u.is_sellable <> l.is_sellable)`;
  for (const r of lotMismatch) {
    out.push(`unit ${r.id}: location or is_sellable differs from its lot`);
  }

  // 3. Ô của chiếc cùng nơi với chiếc và là loại chứa hàng.
  const badNode = await prisma.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM stock_units u JOIN storage_nodes s ON s.id = u.storage_node_id
    WHERE u.tenant_id = ${tenantId}
      AND (s.location_id IS DISTINCT FROM u.location_id
           OR s.type NOT IN ('BIN', 'FLOOR_ZONE', 'DISPLAY_ZONE'))`;
  for (const r of badNode) {
    out.push(
      `unit ${r.id}: storage node in another location or not a holding type`,
    );
  }

  // 4. Chiếc IN_TRANSIT có đúng một dòng chuyển đang mở, thuộc phiếu IN_TRANSIT.
  const transit = await prisma.$queryRaw<{ id: string; open: number }[]>`
    SELECT u.id,
      (SELECT COUNT(*)::int FROM stock_movement_item_units m
        JOIN stock_movement_request_items i ON i.id = m.item_id
        JOIN stock_movement_requests r ON r.id = i.request_id
        WHERE m.unit_id = u.id AND m.received_at IS NULL AND m.lost_at IS NULL
          AND m.cancelled_at IS NULL AND r.status = 'IN_TRANSIT') AS open
    FROM stock_units u
    WHERE u.tenant_id = ${tenantId} AND u.status = 'IN_TRANSIT'`;
  for (const r of transit) {
    if (r.open !== 1) {
      out.push(`unit ${r.id}: IN_TRANSIT with ${r.open} open movement rows`);
    }
  }

  // 5. transfer_count bằng số sự kiện TRANSFER_IN.
  const transfers = await prisma.$queryRaw<
    { id: string; transfer_count: number; events: number }[]
  >`
    SELECT u.id, u.transfer_count,
      (SELECT COUNT(*)::int FROM stock_unit_events e
        WHERE e.unit_id = u.id AND e.type = 'TRANSFER_IN') AS events
    FROM stock_units u
    WHERE u.tenant_id = ${tenantId}
      AND u.transfer_count <> (SELECT COUNT(*) FROM stock_unit_events e
        WHERE e.unit_id = u.id AND e.type = 'TRANSFER_IN')`;
  for (const r of transfers) {
    out.push(
      `unit ${r.id}: transfer_count ${r.transfer_count} but ${r.events} TRANSFER_IN events`,
    );
  }

  // 6. Chiếc PACKED theo (nơi, SKU) không vượt locked_stock.
  const packed = await prisma.$queryRaw<
    {
      location_id: string;
      product_item_id: string;
      packed: number;
      locked: number;
    }[]
  >`
    SELECT u.location_id, u.product_item_id, COUNT(*)::int AS packed,
      COALESCE(i.locked_stock, 0) AS locked
    FROM stock_units u
    LEFT JOIN inventories i ON i.tenant_id = u.tenant_id
      AND i.location_id = u.location_id AND i.product_item_id = u.product_item_id
    WHERE u.tenant_id = ${tenantId} AND u.status = 'PACKED'
    GROUP BY u.location_id, u.product_item_id, i.locked_stock
    HAVING COUNT(*) > COALESCE(i.locked_stock, 0)`;
  for (const r of packed) {
    out.push(
      `packed units ${r.packed} exceed locked_stock ${r.locked} for item ${r.product_item_id} at ${r.location_id}`,
    );
  }

  return out;
}
