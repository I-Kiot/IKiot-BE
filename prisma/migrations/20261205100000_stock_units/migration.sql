-- Theo dõi từng chiếc (serial): product_items.tracking_mode / unit_seq, stock_units, stock_unit_events (chỉ ghi thêm), stock_movement_item_units.

-- AlterTable
ALTER TABLE "product_items" ADD COLUMN     "tracking_mode" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "unit_seq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "stock_units" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_item_id" TEXT NOT NULL,
    "serial_code" TEXT NOT NULL,
    "unit_no" INTEGER NOT NULL,
    "manufacturer_serial" TEXT,
    "lot_id" TEXT NOT NULL,
    "location_id" TEXT,
    "storage_node_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IN_STOCK',
    "is_sellable" BOOLEAN NOT NULL DEFAULT true,
    "order_item_id" TEXT,
    "transfer_count" INTEGER NOT NULL DEFAULT 0,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "last_moved_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_unit_events" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "from_location_id" TEXT,
    "to_location_id" TEXT,
    "from_storage_node_id" TEXT,
    "to_storage_node_id" TEXT,
    "from_lot_id" TEXT,
    "to_lot_id" TEXT,
    "reference_type" TEXT,
    "reference_id" TEXT,
    "order_item_id" TEXT,
    "auto_assigned" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "actor_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_unit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movement_item_units" (
    "id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "scanned" BOOLEAN NOT NULL DEFAULT false,
    "shipped_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6),
    "lost_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),

    CONSTRAINT "stock_movement_item_units_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_units_tenant_id_product_item_id_status_idx" ON "stock_units"("tenant_id", "product_item_id", "status");

-- CreateIndex
CREATE INDEX "stock_units_lot_id_status_idx" ON "stock_units"("lot_id", "status");

-- CreateIndex
CREATE INDEX "stock_units_tenant_id_location_id_storage_node_id_idx" ON "stock_units"("tenant_id", "location_id", "storage_node_id");

-- CreateIndex
CREATE INDEX "stock_units_order_item_id_idx" ON "stock_units"("order_item_id");

-- CreateIndex
CREATE INDEX "stock_units_tenant_id_manufacturer_serial_idx" ON "stock_units"("tenant_id", "manufacturer_serial");

-- CreateIndex
CREATE UNIQUE INDEX "stock_units_tenant_id_serial_code_key" ON "stock_units"("tenant_id", "serial_code");

-- CreateIndex
CREATE UNIQUE INDEX "stock_units_product_item_id_unit_no_key" ON "stock_units"("product_item_id", "unit_no");

-- CreateIndex
CREATE INDEX "stock_unit_events_unit_id_created_at_idx" ON "stock_unit_events"("unit_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_unit_events_tenant_id_reference_type_reference_id_idx" ON "stock_unit_events"("tenant_id", "reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "stock_movement_item_units_unit_id_idx" ON "stock_movement_item_units"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_item_units_item_id_unit_id_key" ON "stock_movement_item_units"("item_id", "unit_id");

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_product_item_id_fkey" FOREIGN KEY ("product_item_id") REFERENCES "product_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_storage_node_id_fkey" FOREIGN KEY ("storage_node_id") REFERENCES "storage_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_from_storage_node_id_fkey" FOREIGN KEY ("from_storage_node_id") REFERENCES "storage_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_to_storage_node_id_fkey" FOREIGN KEY ("to_storage_node_id") REFERENCES "storage_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement_item_units" ADD CONSTRAINT "stock_movement_item_units_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "stock_movement_request_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement_item_units" ADD CONSTRAINT "stock_movement_item_units_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK: trạng thái chiếc, loại sự kiện, chế độ theo dõi.
ALTER TABLE "product_items" ADD CONSTRAINT "product_items_tracking_mode_check" CHECK ("tracking_mode" IN ('NONE','SERIAL'));
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_status_check" CHECK ("status" IN (
  'IN_STOCK','PACKED','IN_TRANSIT','SOLD','RETURNED','WRITTEN_OFF','LOST'));
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_type_check" CHECK ("type" IN (
  'RECEIVE','OPENING','PUTAWAY','MOVE_BIN','TRANSFER_OUT','TRANSFER_IN','TRANSFER_CANCELLED','TRANSFER_LOSS',
  'PACK','UNPACK','SHIP','SALE_REVERSAL','RETURN','MARK_DAMAGED','REPAIR','WRITE_OFF','COUNT_FOUND','COUNT_MISSING'));
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_to_status_check" CHECK ("to_status" IN (
  'IN_STOCK','PACKED','IN_TRANSIT','SOLD','RETURNED','WRITTEN_OFF','LOST'));

-- stock_unit_events chỉ ghi thêm (cùng kiểu order_events): UPDATE bị chặn, DELETE vẫn được (cascade khi xoá chiếc, dọn dẹp e2e). Ngoại lệ duy nhất: ON DELETE SET NULL của actor_id (chỉ về NULL).
CREATE FUNCTION stock_unit_events_no_update() RETURNS trigger AS $$
BEGIN
  IF NEW.actor_id IS NULL AND (to_jsonb(NEW) - 'actor_id') = (to_jsonb(OLD) - 'actor_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'stock unit events are append-only';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "stock_unit_events_no_update" BEFORE UPDATE ON "stock_unit_events" FOR EACH ROW EXECUTE FUNCTION stock_unit_events_no_update();

-- Quyền theo dõi từng chiếc. Seed `CATALOG` có cùng cặp; ON CONFLICT để DB đã seed không bị đụng.
INSERT INTO "permission_catalog" ("resource", "action", "label", "description") VALUES
  ('stock_units', 'read', 'Từng chiếc (serial)', 'Xem danh sách, lịch sử và đường đi của từng chiếc hàng.'),
  ('stock_units', 'manage', 'Từng chiếc (serial)', 'Bật / tắt theo dõi từng chiếc cho một SKU.'),
  ('stock_units', 'move', 'Từng chiếc (serial)', 'Cất hoặc chuyển từng chiếc giữa các ô kho.')
ON CONFLICT ("resource", "action") DO NOTHING;
