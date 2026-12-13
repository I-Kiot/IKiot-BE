-- Gộp serial hãng vào serial_code: lúc nhập hàng từ NCC/Xưởng, có serial hãng thì dùng làm mã chiếc, không thì tự sinh.
-- serial_source cho biết mã nào là của hãng (lọc hàng có serial thật để bảo hành), khỏi đoán từ dạng chuỗi.
ALTER TABLE "stock_units" ADD COLUMN "serial_source" TEXT NOT NULL DEFAULT 'GENERATED';
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_serial_source_check"
  CHECK ("serial_source" IN ('GENERATED', 'MANUFACTURER'));

-- Cột manufacturer_serial chưa có đường nhập nào ghi vào; nếu có dòng nào đã mang giá trị thì chuyển sang serial_code
-- khi không trùng mã khác trong shop (không phân biệt hoa/thường), còn lại để nguyên mã tự sinh.
UPDATE "stock_units" u
SET "serial_code" = u."manufacturer_serial", "serial_source" = 'MANUFACTURER'
WHERE u."manufacturer_serial" IS NOT NULL
  AND btrim(u."manufacturer_serial") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "stock_units" o
    WHERE o."tenant_id" = u."tenant_id"
      AND o."id" <> u."id"
      AND lower(o."serial_code") = lower(u."manufacturer_serial")
  )
  AND (
    SELECT count(*) FROM "stock_units" d
    WHERE d."tenant_id" = u."tenant_id"
      AND lower(d."manufacturer_serial") = lower(u."manufacturer_serial")
  ) = 1;

DROP INDEX "stock_units_tenant_id_manufacturer_serial_idx";
ALTER TABLE "stock_units" DROP COLUMN "manufacturer_serial";

-- Serial hãng không phân biệt hoa/thường (abc123 và ABC123 là một), kể cả với mã tự sinh.
-- Prisma không mô tả được index theo biểu thức: nếu `prisma migrate dev` sinh lệnh DROP index này thì xoá lệnh đó đi.
CREATE UNIQUE INDEX "stock_units_tenant_id_lower_serial_code_key"
  ON "stock_units" ("tenant_id", lower("serial_code"));
