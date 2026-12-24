-- Sơ đồ kho: mở rộng storage_nodes, thêm storage_layouts và rack_templates.

-- CreateTable
CREATE TABLE "storage_layouts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "depth" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL DEFAULT 6,
    "grid_step" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "storage_layouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rack_templates" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rack_type" TEXT NOT NULL,
    "bays" INTEGER NOT NULL,
    "levels" INTEGER NOT NULL,
    "slots_per_bay" INTEGER NOT NULL DEFAULT 1,
    "bay_width" DOUBLE PRECISION NOT NULL,
    "depth" DOUBLE PRECISION NOT NULL,
    "level_heights" DOUBLE PRECISION[],
    "sides" INTEGER NOT NULL DEFAULT 1,
    "bin_capacity" INTEGER,
    "color" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rack_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "storage_layouts_location_id_key" ON "storage_layouts"("location_id");

-- CreateIndex
CREATE UNIQUE INDEX "rack_templates_tenant_id_name_key" ON "rack_templates"("tenant_id", "name");

-- AlterTable
ALTER TABLE "storage_nodes"
  ADD COLUMN "pos_z" DOUBLE PRECISION,
  ADD COLUMN "depth" DOUBLE PRECISION,
  ADD COLUMN "capacity" INTEGER,
  ADD COLUMN "template_id" TEXT,
  ADD COLUMN "rack_spec" JSONB,
  ADD COLUMN "bay_index" INTEGER,
  ADD COLUMN "level_index" INTEGER,
  ADD COLUMN "slot_index" INTEGER;

-- Cột `height` cũ là kích thước theo trục Y mặt bằng, nay thành `depth`; `height` chuyển sang chiều cao đứng.
UPDATE "storage_nodes" SET "depth" = "height", "height" = NULL;

-- CreateIndex
CREATE INDEX "storage_nodes_template_id_idx" ON "storage_nodes"("template_id");

-- AddForeignKey
ALTER TABLE "storage_nodes" ADD CONSTRAINT "storage_nodes_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "rack_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storage_layouts" ADD CONSTRAINT "storage_layouts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storage_layouts" ADD CONSTRAINT "storage_layouts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rack_templates" ADD CONSTRAINT "rack_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK: loại vị trí kho và kiểu kệ.
ALTER TABLE "storage_nodes" ADD CONSTRAINT "storage_nodes_type_check" CHECK ("type" IN ('AREA','AISLE','RACK','LEVEL','BIN','FLOOR_ZONE','DISPLAY_ZONE'));
ALTER TABLE "rack_templates" ADD CONSTRAINT "rack_templates_rack_type_check" CHECK ("rack_type" IN ('SELECTIVE_PALLET','SHELVING','CANTILEVER'));

-- Quyền sơ đồ kho. Seed `CATALOG` có cùng cặp; ON CONFLICT để DB đã seed không bị đụng.
INSERT INTO "permission_catalog" ("resource", "action", "label", "description") VALUES
  ('warehouse_layout', 'read', 'Sơ đồ kho', 'Xem sơ đồ kho, vị trí và mức lấp đầy tại nơi mình làm việc.'),
  ('warehouse_layout', 'update', 'Sơ đồ kho', 'Sửa mặt bằng, kệ, ô và vị trí hàng trên sơ đồ kho.')
ON CONFLICT ("resource", "action") DO NOTHING;
