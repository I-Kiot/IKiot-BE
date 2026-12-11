-- Thêm orders.delivered_at: lúc hàng tới tay khách; SALE ghi theo ngày này.

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "delivered_at" TIMESTAMPTZ(6);
