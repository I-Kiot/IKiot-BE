-- Công nợ khách hàng: trường riêng trên đơn / khách và sổ phát sinh chỉ ghi thêm. Không backfill (đơn cũ đều NORMAL, nợ 0).

-- Đơn: điều khoản thanh toán và công nợ của đơn.
ALTER TABLE "orders"
  ADD COLUMN "payment_terms" TEXT NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN "debt_due_date" DATE,
  ADD COLUMN "debt_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "debt_paid" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "debt_returned" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "debt_outstanding" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_payment_terms_check" CHECK ("payment_terms" IN ('NORMAL', 'CREDIT')),
  ADD CONSTRAINT "orders_debt_nonneg_check" CHECK ("debt_amount" >= 0 AND "debt_paid" >= 0 AND "debt_returned" >= 0 AND "debt_outstanding" >= 0),
  ADD CONSTRAINT "orders_debt_balance_check" CHECK ("debt_outstanding" = "debt_amount" - "debt_paid" - "debt_returned");

-- Khách: tổng còn nợ và hạn mức nợ (<= 0 là không giới hạn).
ALTER TABLE "customers"
  ADD COLUMN "outstanding_debt" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "credit_limit" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "customers"
  ADD CONSTRAINT "customers_outstanding_debt_check" CHECK ("outstanding_debt" >= 0);

-- Sổ công nợ khách. amount có dấu (CHARGE / OPENING dương, PAYMENT / RETURN âm), balance_after là dư nợ của khách sau dòng đó. created_by NULL = hệ thống.
CREATE TABLE "customer_debt_entries" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "customer_id" TEXT NOT NULL,
  "order_id" TEXT,
  "order_return_id" TEXT,
  "branch_id" TEXT,
  "entry_type" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "balance_after" DECIMAL(14,2) NOT NULL,
  "payment_id" TEXT,
  "cash_flow_id" TEXT,
  "reference_code" TEXT,
  "note" TEXT,
  "created_by" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "customer_debt_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_debt_entries_type_check" CHECK ("entry_type" IN ('CHARGE', 'PAYMENT', 'RETURN', 'OPENING', 'ADJUST')),
  CONSTRAINT "customer_debt_entries_sign_check" CHECK (
    ("entry_type" IN ('CHARGE', 'OPENING') AND "amount" > 0)
    OR ("entry_type" IN ('PAYMENT', 'RETURN') AND "amount" < 0)
    OR ("entry_type" = 'ADJUST' AND "amount" <> 0)),
  CONSTRAINT "customer_debt_entries_balance_check" CHECK ("balance_after" >= 0)
);

ALTER TABLE "customer_debt_entries"
  ADD CONSTRAINT "customer_debt_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_debt_entries_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_debt_entries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_debt_entries_order_return_id_fkey" FOREIGN KEY ("order_return_id") REFERENCES "order_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_debt_entries_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_debt_entries_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_debt_entries_cash_flow_id_fkey" FOREIGN KEY ("cash_flow_id") REFERENCES "cash_flows"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_debt_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "customer_debt_entries_payment_id_key" ON "customer_debt_entries"("payment_id");
CREATE UNIQUE INDEX "customer_debt_entries_cash_flow_id_key" ON "customer_debt_entries"("cash_flow_id");
CREATE INDEX "customer_debt_entries_tenant_id_customer_id_created_at_idx" ON "customer_debt_entries"("tenant_id", "customer_id", "created_at");
CREATE INDEX "customer_debt_entries_tenant_id_created_at_idx" ON "customer_debt_entries"("tenant_id", "created_at");
CREATE INDEX "customer_debt_entries_order_id_idx" ON "customer_debt_entries"("order_id");

-- Chỉ ghi thêm: UPDATE bị chặn. DELETE vẫn được (cascade khi xoá khách / đơn, dọn dẹp e2e). Ngoại lệ duy nhất: ON DELETE SET NULL của order_return_id / branch_id / payment_id / cash_flow_id / created_by (chỉ các cột đó, chỉ về NULL).
CREATE FUNCTION customer_debt_entries_no_update() RETURNS trigger AS $$
BEGIN
  IF (NEW.order_return_id IS NULL OR NEW.order_return_id IS NOT DISTINCT FROM OLD.order_return_id)
     AND (NEW.branch_id IS NULL OR NEW.branch_id IS NOT DISTINCT FROM OLD.branch_id)
     AND (NEW.payment_id IS NULL OR NEW.payment_id IS NOT DISTINCT FROM OLD.payment_id)
     AND (NEW.cash_flow_id IS NULL OR NEW.cash_flow_id IS NOT DISTINCT FROM OLD.cash_flow_id)
     AND (NEW.created_by IS NULL OR NEW.created_by IS NOT DISTINCT FROM OLD.created_by)
     AND (to_jsonb(NEW) - 'order_return_id' - 'branch_id' - 'payment_id' - 'cash_flow_id' - 'created_by')
       = (to_jsonb(OLD) - 'order_return_id' - 'branch_id' - 'payment_id' - 'cash_flow_id' - 'created_by') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'customer debt ledger is append-only';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "customer_debt_entries_no_update" BEFORE UPDATE ON "customer_debt_entries" FOR EACH ROW EXECUTE FUNCTION customer_debt_entries_no_update();

-- Khoản thu nợ (kind DEBT): tạo lại payments_kind_check.
ALTER TABLE "payments" DROP CONSTRAINT "payments_kind_check";
ALTER TABLE "payments" ADD CONSTRAINT "payments_kind_check" CHECK ("kind" IN ('FULL', 'DEBT', 'DEPOSIT', 'BALANCE', 'REFUND', 'CHANGE'));

-- Tạo lại order_events_type_check thêm 'DEBT_CHARGED', 'DEBT_PAID' (order-event-type.spec.ts đọc migration cuối cùng định nghĩa CHECK này).
ALTER TABLE "order_events" DROP CONSTRAINT "order_events_type_check";
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_type_check" CHECK ("type" IN (
  'CREATED','EDITED','CUSTOMIZATION_SET','ASSIGNEE_CHANGED','PRIORITY_CHANGED','PACKED',
  'SHIPMENT_CREATED','PICKED_UP','DRIVER_CHANGED','SHIPPED','OUT_FOR_DELIVERY','DELIVERED','DELIVERY_FAILED',
  'DEPOSIT_RECORDED','CASH_COLLECTED','QR_PAID','REMITTANCE_CONFIRMED','PAID_OFFLINE',
  'PICKUP_COLLECTED','PICKUP_HANDED_OVER','CANCELLED','STATUS_CHANGED',
  'RETURN_CREATED','RETURN_RECEIVED','RETURN_INSPECTED','RETURN_CANCELLED','REPLACEMENT_LINKED',
  'PRODUCTION_REQUESTED','PRODUCTION_STARTED','PRODUCTION_RECEIVED','REFUNDED','HELD_KEPT',
  'DEBT_CHARGED','DEBT_PAID'));

-- Quyền mới. Seed `CATALOG` có cùng cặp; ON CONFLICT để DB đã seed không bị đụng.
INSERT INTO "permission_catalog" ("resource", "action", "label", "description") VALUES
  ('orders', 'sell_on_credit', 'Đơn hàng', 'Chọn "Tính công nợ" khi tạo đơn tay: khách nhận hàng rồi trả tiền sau, số chưa thu ghi thành công nợ của khách. Không áp dụng cho khách vãng lai.'),
  ('customers', 'collect_debt', 'Khách hàng', 'Ghi nhận khách trả nợ cho các đơn công nợ (thu theo đơn hoặc theo thứ tự cũ trước) và xem sổ công nợ của khách.')
ON CONFLICT ("resource", "action") DO NOTHING;
