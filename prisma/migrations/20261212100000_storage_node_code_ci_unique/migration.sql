-- Mã vị trí không được trùng trong một địa điểm khi bỏ qua chữ hoa/thường (A-01 và a-01 coi là một mã).
-- Trước đây chỉ có unique (location_id, code) phân biệt hoa/thường, nên tạo được kệ a-01 cạnh A-01 và quét mã ô mở nhầm kệ.
-- Vị trí đã xoá mềm mang đuôi '#<8 ký tự id>' nên không chặn việc dùng lại mã cũ.
-- Prisma không mô tả được index theo biểu thức: nếu `prisma migrate dev` sinh lệnh DROP index này thì xoá lệnh đó đi.
CREATE UNIQUE INDEX "storage_nodes_location_id_lower_code_key"
  ON "storage_nodes" ("location_id", lower("code"));
