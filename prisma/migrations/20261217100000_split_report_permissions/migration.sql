-- Tách `reports:read` (mở mọi báo cáo) thành một quyền cho mỗi màn báo cáo.
-- Vai trò đang có `reports:read` nhận đủ các quyền mới, nên không ai mất quyền xem khi nâng cấp;
-- chủ shop bỏ bớt ở màn Vai trò nếu muốn.

INSERT INTO "permission_catalog" ("resource", "action", "label", "description") VALUES
  ('reports', 'dashboard', 'Báo cáo', 'Màn Tổng quan: doanh thu, đơn cần xử lý, cảnh báo tồn.'),
  ('reports', 'statistics', 'Báo cáo', 'Màn Thống kê: biểu đồ tăng trưởng, so sánh kỳ, giờ bán; số bán ra ở chi tiết hàng hóa.'),
  ('reports', 'summary', 'Báo cáo', 'Báo cáo › Tổng hợp: kết quả bán hàng, doanh thu, thu chi, tồn kho, báo cáo tài chính và xuất Excel.'),
  ('reports', 'staff', 'Báo cáo', 'Báo cáo › Nhân viên: doanh thu theo nhân viên.'),
  ('reports', 'sales_journal', 'Báo cáo', 'Báo cáo › Sổ doanh thu.'),
  ('reports', 'cashflow', 'Báo cáo', 'Báo cáo › Sổ thu chi.'),
  ('reports', 'unreconciled', 'Báo cáo', 'Báo cáo › Đối soát tiền: tiền shipper chưa nộp, SePay chưa xử lý, thu dư.'),
  ('reports', 'inventory_movement', 'Báo cáo', 'Báo cáo › Nhập – xuất – tồn.'),
  ('reports', 'debts', 'Báo cáo', 'Báo cáo › Công nợ khách hàng và nhà cung cấp.')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "resource", "action")
SELECT rp."role_id", 'reports', a.action
FROM "role_permissions" rp
CROSS JOIN (VALUES
  ('dashboard'), ('statistics'), ('summary'), ('staff'), ('sales_journal'),
  ('cashflow'), ('unreconciled'), ('inventory_movement'), ('debts')
) AS a(action)
WHERE rp."resource" = 'reports' AND rp."action" = 'read'
ON CONFLICT DO NOTHING;

DELETE FROM "role_permissions" WHERE "resource" = 'reports' AND "action" = 'read';
DELETE FROM "permission_catalog" WHERE "resource" = 'reports' AND "action" = 'read';
