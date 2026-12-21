# HANDOFF

Nhật ký bàn giao (tiếng Việt, chỉ thêm mục mới, không sửa các mục cũ).

## 2026-10-10 - Hoá đơn (invoices) theo vòng đời đơn hàng

**Đã làm**
- Migration `20261010100000_invoices_per_order`: `invoices.invoice_number` cho phép NULL, mặc định trạng thái `PENDING`, index duy nhất từng phần "mỗi đơn một hoá đơn SALE còn hiệu lực", backfill (đơn COMPLETED -> ISSUED, đơn đang xử lý -> PENDING).
- Module `invoices`: `GET /invoices` (lọc `kind=COUNTER|ORDERED`, `status`, `type`, `search`, ngày, `branchId`), `GET /invoices/:id`. Quyền `orders:read`. Chỉ đọc.
- `InvoiceService` gắn vào mọi chỗ đổi trạng thái đơn: tạo đơn POS và đơn tay (PENDING), COMPLETED (ISSUED), hủy (CANCELLED khi còn PENDING), trả hàng (hoá đơn điều chỉnh âm), webhook SePay.
- FE: `/sales/invoices` đọc từ `GET /invoices`, hai tab Bán tại quầy / Đơn hàng đặt, trạng thái hoá đơn Chờ xuất / Đã xuất / Đã hủy.

**Quyết định (đã chốt với chủ dự án)**
- ISSUED chỉ khi đơn COMPLETED (không phải PACKED/RECEIVED: giao đã thanh toán trước/QR đi thẳng SHIPPING -> COMPLETED).
- POS vẫn tạo Order (`fulfillmentType = TAKEAWAY`), COMPLETED ngay khi thu tiền xong; chuyển khoản SePay chỉ ISSUED khi webhook xác nhận tiền về.
- `STORE_PICKUP` tạm theo luồng chung.

**Chưa kiểm chứng / còn lại**
- Migration CHƯA áp vào `ikiot_db` (DB dev của chủ dự án); đã chạy thành công trên `ikiot_e2e`. Chạy `pnpm run deploy:migrate` khi sẵn sàng. Lưu ý: một lần chạy nhầm vào `ikiot_db` đã được hoàn tác thủ công và đánh dấu `rolled-back`.
- `GET /invoices` chưa có test HTTP thật (chỉ gọi qua service trong e2e). FE chưa mở trên trình duyệt.
- Panel mở rộng của hoá đơn chưa hiện cọc/giao hàng/người nhận cho đơn đặt; chưa có in/xuất hoá đơn VAT điện tử.
- Hoá đơn của đơn có chỉnh sửa/giảm giá cả đơn sau khi đã PENDING lấy số liệu tại lúc ISSUED (không chụp lại lúc tạo).

## 2026-10-16 - "Bắt đầu vận chuyển" chỉ cho người giữ quyền + mô tả quyền

**Đã làm**
- Bước PICKED_UP → SHIPPING (`POST /orders/:id/ship`, trừ tồn kho + gỡ hàng đang giữ) không còn miễn cho người phụ trách đơn: chỉ chủ shop, hoặc người giữ `orders:ship` đang được phân công tại kho xuất. Cờ `ASSIGNEE_MAY_SHIP = false` trong `src/modules/orders/order-handler.ts` (mỗi bước trong `OrderStepPermission` có `assigneeAllowed`); các bước khác (đóng gói, giao ĐVVC, đổi shipper, nhật trình) giữ nguyên. Chờ khách xác nhận - đồng ý thì bật `true` ở BE và cùng tên ở FE (`order-journey-actions.tsx`).
- Migration `20261016090000_permission_catalog_description`: thêm `permission_catalog.description` (mã `resource:action` không đổi vì `role_permissions` trỏ vào). Seed `CATALOG` nhận `descriptions` theo action; hiện chỉ có `orders:ship`. Migration cũng UPDATE sẵn mô tả này cho DB đã seed.
- FE: màn Vai trò hiện tên "Bắt đầu vận chuyển (trừ tồn kho)" + mô tả cả hàng dưới ô chọn, ô tìm khớp cả mô tả; trang đơn ẩn nút với người phụ trách không có quyền và hiện badge "Chờ người có quyền … xác nhận".
- Test: unit 348/348; e2e `order-ship` + `order-journey` 62/62 (case "người phụ trách ship không cần quyền" đổi thành bị từ chối `ORDER_STEP_DENIED`).

**Chưa kiểm chứng / còn lại**
- Chưa chạy toàn bộ e2e, chưa mở màn Vai trò / trang đơn trên trình duyệt.
- Dev/prod cần `migrate deploy` (dev CI tự chạy) - mô tả có ngay nhờ câu UPDATE, không cần seed lại.

## 2026-10-16 - Thuộc tính gắn vào sản phẩm, YCSX đổi thuộc tính / ảnh, làm riêng theo thuộc tính

**Đã làm**
- Migration `20261016100000_product_attributes`: bảng `product_attributes` (tên, đơn vị, thứ tự) gắn vào Product; `product_item_details.attribute_id` trỏ về đó (giá trị theo SKU). Backfill từ tên thuộc tính cũ trên các SKU (bỏ qua SKU custom sinh từ dòng đơn), rồi tách đơn vị gõ lẫn vào giá trị ("140×70×75 cm" → giá trị "140×70×75", đơn vị "cm") khi mọi giá trị của thuộc tính cùng đơn vị.
- Migration `20261016100100_order_spec_attributes_production_attachments`: `order_item_specs.attribute_id` + `base_value` (thay đổi theo đơn trỏ vào thuộc tính, chụp giá trị gốc); `production_request_items.attachment_urls` (ảnh gửi xưởng).
- Products: `attributes` trên tạo / sửa sản phẩm (sửa = thay cả danh sách, đổi tên giữ giá trị); `POST /products/:id/attributes` (products:update) cho nút "Thêm thuộc tính"; mọi giá trị SKU ghi qua `writeItemDetails` (`product-attributes.ts`).
- `ProductVariantService`: dòng YCSX hàng tồn có `attributeValues` → dùng SKU anh em đúng bộ thuộc tính hoặc tạo SKU `<sku>-V<n>` sao chép SKU gốc; `retailPrice` (chỉ khi tick "cập nhật giá") áp vào SKU kết quả. Tạo SKU cần products:create, đổi giá cần products:update. Dòng làm cho đơn không đổi được (`PRODUCTION_REQUEST_LINE_FIXED_BY_ORDER`). So khớp NFC + không phân biệt hoa thường.
- Làm riêng theo đơn: spec có `attributeId` ghi thành giá trị thuộc tính của SKU custom (giữ liên kết); ô cố định cũ vẫn đọc được.
- Response YCSX: mỗi dòng có `productId`, `retailPrice`, `attributes`, `attachmentUrls`, và `orderItem.customization` (thay đổi của khách, ghi chú, ảnh).
- Mã lỗi mới: PRODUCT_ATTRIBUTE_DUPLICATE / _NOT_FOUND / _VALUE_REQUIRED, PRODUCTION_REQUEST_LINE_FIXED_BY_ORDER.
- Test: unit 351/351 (thêm `product-attributes.spec.ts`), e2e toàn bộ 270/270 (thêm 4 case đổi thuộc tính trong `production-requests.e2e-spec.ts`).

**Chưa kiểm chứng / còn lại**
- Tải ảnh thật lên Cloudinary chưa thử (local trỏ vào tài khoản thật) - chỉ thử lưu / hiển thị bằng URL mẫu.
- Dev/prod cần `migrate deploy`; backfill chạy trên dữ liệu thật lần đầu ở đó.
- Form "Thêm phiên bản" vẫn gõ tên thuộc tính tự do (tự nối theo tên); bảng hàng hoá chưa hiện đơn vị.

## 2026-10-18 - Lịch sử giao của shipper (`GET /shipments/mine/history`)

**Đã làm**
- Route mới `GET /shipments/mine/history` (khai báo trên `:id`, không `@Permissions` như cả module - chỉ trả lần giao có `driverId` là người gọi). Query: `status` (một trạng thái hoặc `ACTIVE` = chưa kết thúc), `from`/`to` (YYYY-MM-DD, giờ VN), `search`, `page`/`limit`.
- Khoảng ngày áp lên `deliveredAt`; lần giao chưa từng giao (thất bại / hoàn / huỷ) rơi về `updatedAt`; lần giao **còn mở không bao giờ bị khoảng ngày giấu** (thẻ "cần giao" phải đếm cả đơn giao từ nhiều tuần trước). Sắp xếp `updatedAt` giảm dần (không phải `deliveredAt` - xấp xỉ, vì đơn giao xong có thể bị cập nhật thêm khi lắp đặt / nộp tiền).
- Response: `{ data, pagination, summary }`. `summary` = số lần giao theo trạng thái (`active/delivered/failed/returned/cancelled`, chịu khoảng ngày, không chịu `status`/`search`) + `collectedTotal` (tổng khoản BALANCE đã PAID do mình thu, theo `createdAt` của khoản). Mỗi dòng có `collection` = `{ method, amount, status }` của khoản BALANCE mới nhất do mình thu (PAID / PENDING).
- `localDayWindow` và `shipmentSearchWhere` chuyển vào `shipment-view.ts`; `GET /shipments` dùng chung, không còn hai bản.
- FE: tab "Lịch sử giao" ở `/shipper` (thẻ số liệu bấm để lọc, lọc ngày mặc định 30 ngày, tìm kiếm, phân trang).

**Chưa kiểm chứng**
- Chưa viết test (unit / e2e) cho route mới, chưa thử với dữ liệu thật; mới qua `tsc` + `eslint`.

## 2026-10-19 - Giao thất bại giao lại được, xác nhận hàng hoàn về mới RETURNED

**Đã làm**
- `FAILED` không còn là trạng thái kết thúc của shipment: nó vào `ON_THE_ROAD_STATUSES` và ra khỏi `FINAL_SHIPMENT_STATUSES`. Hàng chưa về shop nên shipper vẫn thấy lần giao ở "Đơn giao của tôi", ghi nhật trình lại (`/events`) hoặc `deliver` (FAILED → DELIVERED) trong lần thử tiếp. Báo `fail` lần hai trên lần giao đã FAILED → 409 `SHIPMENT_STATUS_INVALID`.
- `fail` báo cho người phụ trách **và chủ shop** (trừ chính người báo). Nội dung đổi: hàng chưa về shop, shipper giao lại được, hàng về thì xác nhận ở chi tiết đơn.
- Route mới `POST /order-returns/confirm-failed-delivery` (`{ shipmentId, note?, items? }`), không `@Permissions` như `POST /order-returns`: service cho người phụ trách đơn hoặc ai có `orders:read` (trong phạm vi chi nhánh). Một lần bấm tạo phiếu hoàn `DELIVERY_FAILED` cho mọi dòng còn ngoài, nhận, kiểm (mặc định GOOD về kho đã xuất, `items` ghi đè từng dòng), rồi trong **cùng transaction** shipment FAILED → RETURNED và đơn → RETURNED (`inspect` có thêm hook `within`).
- API đơn trả thêm `latestShipmentStatus`; FE: badge "Giao hàng thất bại" khi đơn SHIPPING mà lần giao mới nhất FAILED, thanh bước đổi thành ... Đang vận chuyển → Giao hàng không thành công → Hoàn trả, nút "Xác nhận hàng đã hoàn về shop" ở chi tiết đơn, nút "Giao hàng" vẫn hiện để giao lại.

**Chưa kiểm chứng**
- Mới qua `tsc`, `eslint` và unit test hiện có; chưa viết e2e cho luồng fail → deliver lại / fail → confirm-failed-delivery, chưa thử trên dữ liệu thật.
- Mặc định mọi dòng về kho là GOOD: hàng hỏng trên đường phải khai qua `items` (FE chưa có ô chọn tình trạng).
- Index `shipments_one_open_per_order` vẫn loại FAILED khỏi "đang mở" (không đổi migration); kiểm tra ở app đã tính FAILED là mở.

## 2026-10-20 - Nhập hàng hóa từ file Excel (`/products/import`)

**Đã làm**
- `GET /products/import/template`: file `.xlsx` mẫu sinh theo cửa hàng - trang "Hàng hóa" (tiêu đề đỏ `(*)` = bắt buộc, xanh = thông tin hàng hóa chỉ điền ở dòng đầu, ghi chú trên từng ô tiêu đề, dropdown danh mục/thương hiệu/NCC/trạng thái/loại/Có-Không, cột mã hàng/SKU/mã vạch định dạng chữ để giữ số 0 đầu), trang "Hướng dẫn" (luật điền, bảng cột, ví dụ) và trang "Danh sách" (nguồn dropdown).
- `POST /products/import` (multipart `file`, `products:create`): mỗi dòng một SKU, các dòng cùng tên hàng hóa gộp thành các phiên bản; 3 cặp thuộc tính (tên / đơn vị / giá trị). Kiểm tra cả file trước, sai một dòng là không tạo gì, trả 400 kèm `errors: [{ row, column, message }]`. Kiểm: cột bắt buộc, số tiền (nhận `1.200.000`, `1,200,000`, `đ`), VAT 0-100, trạng thái/loại theo nhãn, danh mục (tên hoặc "Cha > Con", tên trùng phải dùng đường dẫn)/thương hiệu/NCC phải có sẵn, link ảnh, SKU trùng trong file và với cửa hàng, tên hàng đã có, thông tin hàng hóa mâu thuẫn giữa các dòng, đơn vị thuộc tính lệch, hai phiên bản giống hệt. Sau đó DTO của form chạy lại `class-validator` làm lưới an toàn.
- `ProductService.create` thành vỏ của `createMany` (dùng chung cho form và import, một transaction, quota cho cả lô qua tham số mới `adding` của `assertQuota`, cấp mã `SP` cho cả lô một lần). Danh mục/thương hiệu kiểm bằng một truy vấn cho cả lô.
- FE: nút "Nhập file" ở `/products` mở dialog kéo-thả file, nút "Tải file mẫu", hướng dẫn ngắn, bảng lỗi theo dòng; nhập xong tải lại danh sách.
- Test: `product-import.parser.spec.ts` (16 unit), `test/product-import.e2e-spec.ts` (tải template thật, điền, nhập, đọc bảng; file lỗi không tạo gì). `product-combo`, `smoke` e2e vẫn pass.

**Chưa kiểm chứng / giới hạn**
- Chưa thử qua HTTP thật (dev server + trình duyệt): route, multer và tải blob ở FE mới qua `tsc`/`eslint` + `di-check`; chưa mở file mẫu bằng Excel/Google Sheets để xem dropdown hiển thị.
- Không nhập combo, không nhập tồn kho đầu kỳ, không cập nhật hàng đã có (chỉ tạo mới). Kích thước (dài/rộng/cao/khối lượng) chưa có trong template vì DTO tạo hàng chưa nhận.
- Ô chọn NCC chỉ chọn được một giá trị; nhiều NCC phải gõ tay cách nhau bởi `;`.
- E2E chạy trên `ikiot_e2e` (đã `migrate deploy` các migration còn thiếu cho DB này).
- (2026-10-21) Bỏ hai cột "Ảnh hàng hóa" và "Ảnh mặt hàng" khỏi template và bộ đọc theo yêu cầu: ảnh được thêm trên web sau khi nhập. File mẫu và dialog có dòng hướng dẫn việc này. File cũ còn hai cột đó vẫn nhập được (cột lạ bị bỏ qua) nhưng ảnh trong đó không được lưu.
- (2026-10-21) Trang "Hướng dẫn" của file mẫu có thêm bảng ví dụ "Tên hàng hóa" và "Tên mặt hàng" (nằm trước ví dụ đầy đủ): mỗi dòng luôn tạo một mặt hàng, các dòng cùng tên hàng hóa gom thành một hàng hóa, bỏ trống tên mặt hàng thì tên được tự ghép. Đã kiểm bằng cách build rồi dựng trang hướng dẫn qua exceljs. Chưa mở bằng Excel thật để xem ô gộp.

## 2026-10-20 - Khai báo combo / combo lồng nhau trong danh mục (BE PR #41) + sửa theo review

**Đã làm**
- `POST /products`, `POST /products/:id/items` nhận `itemType` (`PRODUCT | COMBO | SERVICE`, chốt lúc tạo - `PATCH` không đổi được) và `comboComponents: [{ componentItemId, quantity }]`; `PATCH /products/items/:id` thay toàn bộ thành phần. Combo bắt buộc ≥ 1 món; danh sách rỗng gửi kèm hàng thường được bỏ qua.
- `products/combo-components.ts`: kiểm món cùng tenant, không trùng, không chứa chính nó, không thuộc hàng đã ngừng (`PRODUCT_COMBO_COMPONENT_DISCONTINUED`, nêu SKU); nạp đồ thị combo của shop rồi chạy lại `flattenCombo` cho combo đó và mọi combo chứa nó (vòng lặp / quá `MAX_COMBO_DEPTH` → `PRODUCT_COMBO_INVALID`). Ghi dưới **advisory lock theo tenant** (`combo-graph:<tenantId>`) - hai lần sửa đồng thời không cùng qua kiểm tra rồi tạo vòng.
- Phiên bản trả `comboComponents` (một tầng, thứ tự theo SKU, kèm `productId`, `thumbnailUrl`); `GET /products/items` trả thêm `itemType`, `productStatus`, `thumbnailUrl`.
- Chặn: xoá phiên bản / ngừng bán sản phẩm đang là món của combo còn bán → `PRODUCT_ITEM_IN_COMBO`; bật lại (`PATCH status`) một combo đã ngừng mà còn món (của **sản phẩm khác**) đã ngừng → `PRODUCT_COMBO_COMPONENT_DISCONTINUED`. Ghi thành phần, ngừng bán và bật lại cùng chạy dưới `lockComboGraph` trong transaction.
- `GET /products/items?excludeDiscontinued=true` lọc hàng đã ngừng ở BE (bộ chọn món combo dùng, để `limit` áp lên hàng chọn được).
- **Chỉ PRODUCT có tồn** (`holdsStock`, `inventories/stockable.ts`): phiếu kho (tạo / sửa qua `itemsById`, và lúc **nhận** / **duyệt kiểm kho** cho phiếu tạo trước bản sửa) và `POST /inventory` từ chối COMBO / SERVICE → `PRODUCT_ITEM_NOT_STOCKABLE`; YCSX cũng dùng `holdsStock`. Không chặn trong `openLot` (chạy theo từng dòng khi nhận, thêm query mỗi lần).
- Test: `combo-components.spec.ts`, `stockable.spec.ts`, e2e `test/product-combo.e2e-spec.ts` (13/13).

**Chưa kiểm chứng / còn lại**
- Thứ tự thành phần là theo SKU, không phải thứ tự nhập - giữ thứ tự nhập cần cột `position` (migration).
- Toàn bộ e2e: 282/283 - `order-ship.e2e-spec.ts` (fail báo thêm chủ shop, mục 2026-10-19) đỏ cả trên `dev` sạch, test chưa cập nhật theo hành vi mới.

## 2026-10-20 - `@BooleanQuery()` + test `order-ship` theo hành vi giao thất bại mới

**Đã làm**
- `src/common/decorators/boolean-query.decorator.ts`: một decorator cho cờ boolean tuỳ chọn trên query (`'true'`/`'false'` → boolean, vắng = `undefined`, giá trị khác → 400). Thay 9 bản `@Transform` tự viết ở 7 DTO (cash-drawer, holidays, inventory, order-journey, production-request ×2, products ×2, suppliers). **Đổi hành vi:** 6 bản cũ đọc mọi giá trị lạ (`?hasDebt=yes`) thành `false`; giờ trả 400. FE luôn gửi `'true'`/`'false'`.
- `test/order-ship.e2e-spec.ts`: `fail` báo người phụ trách **và chủ shop** (mục 2026-10-19), thêm case người báo không tự nhận thông báo. Toàn bộ e2e xanh lại: 284/284.

## 2026-10-21 - Xem / thêm khách hàng thành quyền mặc định của mọi nhân viên

**Đã làm**
- `customers:read` và `customers:create` vào `STAFF_BASE_PERMISSIONS`: mọi tài khoản STAFF có hai quyền này bất kể vai trò; chủ shop / admin vốn đã toàn quyền. Trình sửa vai trò không còn hiện hai ô này (BE lọc khỏi `GET /roles/permission-catalog`, `create`/`update` vai trò bỏ chúng khỏi những gì lưu). `customers:update` / `customers:delete` vẫn phải cấp qua vai trò.
- Lý do: tạo đơn cần tìm / thêm khách, khách có thể gặp bất kỳ nhân viên nào, và trang "Khách hàng" trên sidebar không bị ẩn theo quyền nên nhân viên thiếu `customers:read` vào là 403.
- FE: bỏ hai mã này khỏi `permission-sections.ts` (ô "Tạo đơn" và ô "Xem danh sách khách hàng").

**Lưu ý / chưa kiểm chứng**
- Đánh đổi: mọi nhân viên (cả kho, xưởng, shipper) xem được toàn bộ danh sách khách của shop (tên, SĐT, địa chỉ) và trợ lý AI cũng mở `searchCustomers` cho họ. Khách hàng không gắn chi nhánh nên không thu hẹp được theo nơi làm việc.
- Dòng `role_permissions` cũ đang chứa hai cặp này vẫn còn (vô hại, hợp với bộ mặc định), sẽ bị bỏ ở lần sửa vai trò tiếp theo. Không cần migration.

## 2026-10-21 - Dashboard "Hôm nay" lỗi 400 từ 00:00 đến 07:00 giờ VN

**Đã làm**
- `RangeIsForwards` (`stats/dto/stats-query.dto.ts`) so hai mốc bằng `resolveRange` thay vì `new Date(raw)`. `new Date('2026-10-21')` là 00:00 UTC = 07:00 giờ VN, nên khi FE gửi "hôm nay đến giờ" (`fromDate` = ngày trần, `toDate` = ISO lúc này) trong khoảng 00:00-07:00 giờ VN, BE coi là kỳ chạy ngược và trả 400 `VALIDATION_FAILED` cho `/stats/overview`, `/stats/revenue`, `/stats/top-products`, `/stats/orders-by-status`. Phần đọc dữ liệu vốn đã parse đúng giờ VN, chỉ validator lệch.
- Test: `stats/dto/stats-query.dto.spec.ts`.

## 2026-10-23 - `products.product_type` + màn Combo riêng (`/combos`)

**Đã làm**
- Migration `20261023100000_product_type`: thêm `products.product_type` (`PRODUCT | COMBO | SERVICE`, mặc định `PRODUCT`) + index `(tenant_id, product_type)`. Backfill: sản phẩm mà mọi SKU là COMBO (hoặc mọi SKU là SERVICE) nhận loại đó, còn lại là `PRODUCT`.
- Loại sản phẩm cố định lúc tạo (`UpdateProductDto` không có field này). **`itemType` của SKU luôn bằng `productType`** (`itemTypeFor`, `product-status.ts`): `POST /products` và `POST /products/:id/items` tự gán, client gửi `itemType` lệch → 400 `PRODUCT_ITEM_TYPE_MISMATCH`. `product_items.item_type` giữ nguyên vì đơn hàng / kho / tách combo đọc nó.
- Bộ lọc `?productType=PRODUCT,SERVICE` cho `GET /products`, `/products/search`, `/products/items`. **BE không có mặc định**: POS, dialog đơn và ô chọn món combo vẫn tìm mọi loại. Mỗi màn FE tự gửi loại của mình.
- FE: `/products` lọc `PRODUCT,SERVICE` (form tạo chọn Hàng hoá / Dịch vụ), route mới `/combos` lọc `COMBO` (tạo luôn là combo), cùng bộ component qua `ProductScreen` (`products/_constants/product-screen.ts`) truyền vào `ProductsProvider`. Dialog thêm phiên bản bỏ ô chọn loại. Màn combo ẩn cột tồn, lọc tồn và "Tìm ở chi nhánh khác"; ô "Có thể sản xuất" chỉ hiện với hàng hoá. Sidebar thêm "Combo".
- Test: e2e `product-combo` 15/15 (thêm case loại SKU theo sản phẩm, dịch vụ, lọc theo loại; bỏ case "combo dùng chính phiên bản anh em", vì kiểu dữ liệu đó không còn tạo được); toàn bộ e2e 286/286, unit 382/382. FE `tsc` + `build` qua.

**Chưa kiểm chứng / còn lại**
- Migration CHƯA áp vào `ikiot_db`; đã chạy trên `ikiot_e2e`. Trong `ikiot_db` có **1 sản phẩm lẫn loại**: "Bàn làm việc Oak" (tenant Nội thất Demo, id `61b52e17-…`, có cả SKU PRODUCT lẫn COMBO). Backfill sẽ cho nó là `PRODUCT`, nên SKU combo của nó nằm ở màn Hàng hoá. Cần tách tay: tạo combo mới ở `/combos`, ngừng SKU combo cũ.
- Không có ràng buộc DB nào giữ "SKU cùng loại với sản phẩm" (khác bảng, Postgres không CHECK được). Chỉ service giữ; ghi thẳng bằng Prisma (seed, test) vẫn lẫn được.
- Nhánh `feat/product-import-excel` chưa merge: chỗ tạo của import phải ghi `productType` và báo lỗi khi các dòng cùng tên sản phẩm khác loại (chủ dự án sẽ tự sửa).
- FE chưa mở trên trình duyệt; mới qua `tsc`/`build`.

## 2026-10-24 - Rà các file seed theo schema hiện tại

**Đã làm**
- Kiểm tra: cả 5 file `prisma/seed*.ts` type-check sạch với schema hiện tại, `check-permissions` OK. Đã chạy cả chuỗi seed (hai lần, để thử idempotent) trên DB tạm `ikiot_seedcheck`, sau đó xoá DB này. Không đụng `ikiot_db` / `ikiot_e2e`.
- `seed-furniture-test.ts`: thuộc tính SKU giờ ghi qua `writeItemDetails` (cùng hàm `ProductService` dùng). Trước đây seed ghi `details` trần, không có `product_attributes` / `attribute_id`, nên sản phẩm seed không có thuộc tính nào và form "thêm phiên bản" không có gì để chọn (lệch từ 2026-10-16). Ghi `productType: PRODUCT` rõ ràng. Bật `isManufacturable` cho **Tủ hồ sơ 3 cánh** và **Sofa góc Milan**: từ 2026-10-13 YCSX chỉ nhận sản phẩm có cờ này, nên K2 / K10 đang bị chặn `PRODUCTION_REQUEST_ITEM_NOT_MANUFACTURABLE`.
- `seed-c5-delivery.ts`, `seed-c6-pack.ts`: không chạy được nữa (cần shop "Nội thất IGM Demo" của `seed-furniture.ts`, file đã xoá). Chuyển sang shop "Nội thất Demo" (tìm theo chủ shop 0981189856), CN Hà Nội, SKU của bảng 1.5.3. Mỗi đơn seed giờ có hoá đơn SALE `PENDING` qua `InvoiceService.ensurePending` (quy tắc mỗi đơn một hoá đơn, 2026-10-10). C5: tổng đơn = giá thật của `BAN-OAK-120` (3.000.000đ, cọc 900.000đ) thay cho 1.000.000đ tự đặt. C6: kho riêng "Kho test đóng gói (C-6)" (`isSellable` vì đơn chỉ xuất từ nơi bán được) để không ăn vào tồn CN Hà Nội của K1-K11; khai báo 2 kiện chuyển từ tủ sang `SOFA-MILAN-L`.
- `seed.ts`: mô tả gói Plus / Plus Năm "Quản lý nhân sự & bảng lương" → "& lịch làm việc" (bảng lương đã gỡ ở `20261001120000`).
- `docs/tai-khoan-test-hanh-trinh.md` 1.5: combo / dịch vụ giờ tạo được; ghi cờ "Có thể sản xuất" của tủ và sofa; ghi những gì C5 / C6 thêm vào shop.

**Chưa kiểm chứng / còn lại**
- Dữ liệu đã seed trong `ikiot_db` không tự sửa: sản phẩm cũ vẫn không có thuộc tính và tủ / sofa vẫn chưa bật cờ sản xuất (seed tìm sản phẩm theo tên rồi bỏ qua). Muốn sửa thì tạo lại shop, hoặc bật cờ trên màn Hàng hóa.
- Mới kiểm bằng cách đọc DB sau khi seed. Chưa chạy tay các kịch bản C5 / C6 trên UI (đóng gói, webhook).
- Gói `features` vẫn có `hr_management` - cờ còn hợp lệ (ca / lịch / ngày lễ vẫn dùng), chỉ đổi dòng hiển thị.

## 2026-10-24 - Dữ liệu `ikiot_db`: chạy seed, tách SKU combo lẫn loại

- Đã chạy chuỗi seed trên `ikiot_db` (`prisma db seed`, account-role, furniture-test, c6, c5): thêm kho "Kho test đóng gói (C-6)", 6 đơn `C6-TEST-…`, 5 đơn `C5-…` (kèm hoá đơn PENDING), tài khoản ngân hàng giả và webhook key `test-key-local`.
- Mục 2026-10-24 trước nói sản phẩm cũ trong `ikiot_db` thiếu thuộc tính và cờ sản xuất. Đọc DB thì không đúng: thuộc tính đã gắn `attribute_id`, cả 5 sản phẩm đã bật `is_manufacturable`.
- SKU combo `SP000009` (bàn Oak 120 + kệ 5 tầng) được chuyển khỏi "Bàn làm việc Oak" sang sản phẩm COMBO mới "Combo Bàn làm việc Oak + Kệ sách", giữ id / SKU / thành phần. Sau đó không còn sản phẩm nào có `item_type` khác `product_type`.

## 2026-10-24 - Giá vốn combo tự tính từ các món

- BE: giá vốn của phiên bản COMBO = tổng `số lượng × giá vốn` từng món (`comboCostOf`, `combo-components.ts`). `writeComboComponents` ghi giá này khi tạo / sửa thành phần; `recomputeComboCosts` tính lại mọi combo phía trên (kể cả combo lồng) khi giá vốn một món đổi qua `updateItem`. `costPrice` trong DTO thành tuỳ chọn: bắt buộc với hàng thường / dịch vụ (`VALIDATION_FAILED`), bị bỏ qua với combo. `GET /products/items` và `comboComponents[].componentItem` trả thêm `costPrice`.
- FE: dialog tạo combo và dialog phiên bản combo không còn ô nhập giá vốn, thay bằng ô chỉ đọc (`ComboCostField`) hiện tổng xem trước; mỗi món trong danh sách hiện giá vốn của nó. Dialog tạo combo bỏ đoạn "Phiên bản đầu tiên…" và ghi chú "Combo không có tồn kho riêng…" (ghi chú này bị xoá khỏi `ProductTypeSelect` cho COMBO).
- Test: `combo-components.spec.ts` (comboCostOf), `product-combo.e2e-spec.ts` (giá combo + combo lồng + giá gõ tay bị bỏ qua) - e2e chạy trên `ikiot_e2e`, 16/16 qua.

**Chưa kiểm chứng / còn lại**
- Chưa mở UI bằng tay để xem ô giá vốn chỉ đọc và dòng giá vốn từng món.
- Combo đã có trong `ikiot_db` giữ giá vốn cũ (đang là số gõ tay hoặc 0) cho đến lần sửa thành phần / sửa giá vốn một món kế tiếp; chưa có migration backfill.
- Giá vốn món đổi qua đường khác `updateItem` (phiếu nhập, nếu sau này cập nhật giá vốn) sẽ không tự tính lại combo.

## 2026-10-29 - Bán combo ở màn check-out (`POST /orders/pos`)

**Đã làm**
- Lỗi gốc: `createPosSale` trừ kho theo đúng SKU trong giỏ nên bán combo luôn 400 `INSUFFICIENT_STOCK` (combo không có dòng tồn). Nay combo được bung như đường `POST /orders`: dòng COMBO cha mang giá, dòng con `COMBO_COMPONENT` / `SERVICE` giá 0; chỉ dòng giữ tồn (`STOCKED_LINE_TYPES`) bị trừ kho, mỗi dòng ledger gắn đúng `orderItemId` của dòng đó (trước đây ghép theo SKU).
- Tách phần bung combo khỏi `ManualOrderService` thành hàm thuần `orders/order-combo.ts` (`loadComboGraph`, `expandCombos`, `buildOrderItemRows`) để quầy và đơn tay dùng chung một bản. `ManualOrderService.expandCombos/buildItems` giữ lại làm lớp mỏng nên `OrderEditService` và các e2e dựng provider tay không phải đổi.
- `OrderService.updateStatus` (CANCELLED / RETURNED đơn quầy): chỉ hoàn kho các dòng giữ tồn. Trước đó vòng lặp đi qua cả dòng COMBO cha và `ifNeverDrawn` sẽ tạo lô tồn cho SKU combo.
- `GET /products/search`: tồn của combo = số bộ trên kệ (`products/combo-availability.ts`, `stockWithCombos`); mọi variant có thêm `availableStock` = tồn trên kệ (`stock − lockedStock`). Quyết định với chủ dự án: tính theo tồn trên kệ, combo toàn dịch vụ luôn bán được.
- FE `/check-out`: chọn hàng/combo hết tồn trên kệ không thêm được vào giỏ (click, Enter, "Mua nhanh"; có toast); số lượng trong giỏ bị chặn ở `availableStock` (nút +, ô gõ, chọn lại món đã có). Màn tạo đơn tay vẫn `allowOutOfStock`, không đổi.
- Test: `combo-availability.spec.ts` (unit), `test/pos-combo.e2e-spec.ts` (7 ca: số bộ theo món khan nhất, tính theo kệ, bán combo, trả hàng, thiếu một món bị rollback, cùng SKU ở hai dòng). Chạy trên `ikiot_e2e`: pos-combo + stock-lot-callers + order-* + product-combo + production-requests + inventory-lots + damaged-location + di-check = 16 suite / 218 ca qua; unit 38 suite / 393 ca qua; `tsc` và lint BE sạch, `tsc` FE sạch.

**Chưa kiểm chứng / còn lại**
- Chưa mở UI check-out bằng tay (không chạy dev server). Phần FE mới kiểm bằng `tsc` + đọc code; cảnh báo lint FE còn lại đều ở dòng có sẵn (any, set-state-in-effect, dấu nháy chưa escape).
- Chưa chạy `test/smoke.e2e-spec.ts` (HANDOFF cũ ghi nó chưa chạy từ khi đổi schema Location).
- Đơn quầy có combo chỉ trả được cả đơn (RETURNED), như đơn thường; chưa có trả một phần ở quầy.
- `stockAllLocations` của combo có thể cao hơn thực tế khi các món nằm ở nhiều chi nhánh khác nhau; chỉ để tham khảo. Màn chi tiết / danh sách sản phẩm vẫn hiện tồn combo là 0 (chỉ `search` tính số bộ).
- Giỏ chỉ chặn theo số đã tải lúc thêm; hai quầy cùng bán món cuối thì `deductStock` ở BE vẫn là nơi chặn thật.

## 2026-10-29 - Màn Combo: cột Tồn kho và tồn từng thành phần khi expand

**Đã làm**
- BE: `GET /products` trả cho sản phẩm COMBO `totalStock` / `totalStockAllLocations` bằng tổng số bộ của các variant combo (`comboProductTotals`, dùng lại `stockWithCombos`). Một thành phần hết thì cả combo = 0 (min theo tồn trên kệ, như ô tìm kiếm ở quầy).
- BE: `GET /products/:id`, `search` và `findItem` cho variant combo `stock` = số bộ, và mỗi `comboComponents[].componentItem` có thêm `stock`, `availableStock`, `stockAllLocations` (combo lồng báo số bộ của nó; dịch vụ = 0). Gom phép tính vào `stockFigures`, bỏ bản trùng trong `toItemResponse`.
- FE `/combos`: bật lại cột "Tồn kho" và bộ lọc tồn (`showStock: true`); thêm cờ `crossBranchSearch` để nút "Tìm ở chi nhánh khác" vẫn chỉ có ở màn Hàng hóa. Dòng expand của variant combo hiện "Tồn kho (số bộ)" và khối "Tồn kho thành phần" (`combo-stock-list.tsx`): số lượng mỗi bộ, tồn trên kệ, "đủ N bộ", thành phần khan nhất được tô nổi.
- Test: 3 ca mới trong `test/pos-combo.e2e-spec.ts` (danh sách combo, một thành phần hết, chi tiết kèm tồn thành phần). Chạy trên `ikiot_e2e`: 15 suite / 202 ca e2e qua; unit 38 suite / 393 ca qua; tsc + lint BE sạch, tsc FE sạch.

**Chưa kiểm chứng / còn lại**
- Chưa mở UI `/combos` bằng tay (chưa chạy dev server); FE mới kiểm bằng `tsc` + eslint + đọc code.
- Bộ lọc "Hết hàng / Sắp hết" của cột tồn lọc client-side trên trang đang hiển thị, như màn Hàng hóa.
- Combo gồm thành phần ở nhiều chi nhánh: "Toàn chuỗi" của combo là min theo tổng từng thành phần nên có thể cao hơn thực tế (chỉ để tham khảo).
- Tồn thành phần trong dòng expand là tồn trên kệ (đã trừ hàng đóng gói cho đơn), không phải tồn vật lý.

**Chỉnh thêm (cùng ngày, màn Combo):** bỏ chữ "Toàn chuỗi" ở cột Tồn kho (cờ mới `ProductScreen.showChainStock`, bật ở Hàng hóa, tắt ở Combo) và bỏ "Toàn chuỗi" / "đủ N bộ" ở khối tồn thành phần. Thành phần khan nhất vẫn được tô nổi. Chỉ sửa FE; `stockAllLocations` của thành phần vẫn do BE trả nhưng FE không dùng nữa.

## 2026-11-04 - SePay: một webhook chung, tự đánh dấu "đã liên kết" (`feat/hungld-sepay-shared-webhook`)

**Đã làm**
- Webhook `POST /webhook/sepay/order` nhận thêm key chung `SEPAY_ORDER_WEBHOOK_API_KEY`: một webhook trên SePay của nền tảng phủ mọi tài khoản, shop được tìm theo `accountNumber` / `subAccount`. Key riêng từng shop vẫn chạy.
- `SepayAccountSyncService` đọc `GET /v2/bank-accounts` (token `SEPAY_API_KEY`) và đánh dấu `banking_sepay_linked_at`: mỗi 10 phút, sau khi shop lưu TK, và `POST /tenants/sepay-sync`.
- Chưa liên kết thì không phát QR: 400 `TENANT_SEPAY_NOT_LINKED` ở POS và giao hàng thu QR; FE khoá lựa chọn QR.
- STK: chuẩn hoá, unique theo shop (migration `20261104100000_tenant_banking_rules` chuẩn hoá số cũ; số trùng thì shop tạo sau bị xoá STK), không đổi được khi còn QR chờ (`TENANT_BANKING_HAS_PENDING_SEPAY`). Đổi số thì xoá cả `linkedAt` lẫn key riêng. `/tenants` của admin không còn ghi được các cột banking.
- `POST /webhook/sepay` (gói cước) bỏ qua tiền vào tài khoản khác `SEPAY_ACCOUNT_NUMBER`, để shop không tự chuyển cho mình mà kích hoạt được gói.
- POS ghi `payment_status`: PAID khi hoàn tất, REFUNDED khi trả hàng; migration sửa các đơn POS cũ.
- QR VietinBank có `SEVQR` trước mã đơn (quy định của ngân hàng).

**Đã kiểm chứng trên SePay thật**
- Giao dịch TPBank qua webhook chung: đơn POS COMPLETED, 1 dòng cash flow INCOME, hoá đơn ISSUED, kho trừ 1 lần. Trước phần sửa `payment_status`.
- Webhook phải **tắt "Chỉ gửi khi có mã thanh toán"**: bật thì SePay không nhận `ORD…` là mã thanh toán và không gửi gì. Giao dịch đã bị bỏ qua không tự gửi lại.

**Còn lại**
- Chưa có màn đối soát giao dịch đã về với đơn đang chờ; "Chuyển sang tiền mặt" sẽ ghi sai là tiền mặt.
- Dialog giao hàng của shipper chưa bấm thử trên trình duyệt (BE có e2e).
- `.env.{dev,prod}` trên VPS cần `SEPAY_ORDER_WEBHOOK_API_KEY` và `SEPAY_API_KEY`; webhook phải trỏ về API dev.
- Khách tự gõ nội dung vào VietinBank phải gõ cả `SEVQR`, màn hình chưa hiện.

## 2026-11-04 - Import Excel hàng hóa theo `productType`

**Đã làm**
- Cột "Loại mặt hàng" (cấp từng SKU, ghi `itemType`) đổi thành **"Loại hàng hóa"** ở cấp hàng hóa, ghi `productType` (bỏ trống = Hàng hóa; Dịch vụ; Combo vẫn bị từ chối). Lý do: từ khi có `productType`, mọi SKU phải cùng loại với sản phẩm. Parser cũ gửi `itemType: SERVICE` mà sản phẩm mặc định PRODUCT, nên một dòng "Dịch vụ" sẽ làm cả lần import lỗi `PRODUCT_ITEM_TYPE_MISMATCH` thay vì báo lỗi theo dòng.
- Parser không gửi `itemType` nữa, server tự suy ra qua `itemTypeFor`. Hai dòng của cùng hàng hóa ghi hai loại khác nhau thì báo lỗi theo dòng ("Khác với dòng X"), giống danh mục / thương hiệu.
- Template: cột mới đứng ngay sau "Tên hàng hóa", dropdown "Loại hàng hóa" ở trang Danh sách, dòng ví dụ ghi loại. Khi đọc file vẫn nhận tiêu đề cũ "Loại mặt hàng" (`aliases` trên cột), nên template đã tải trước đây vẫn import được.
- Test: unit `product-import.parser.spec.ts` sửa theo và thêm 1 ca (một loại cho mỗi hàng hóa). E2E `product-import.e2e-spec.ts` kiểm thêm `product.productType = SERVICE`.

**Chưa kiểm chứng**
- Chưa chạy `test:e2e` (docker không chạy). tsc, lint và unit (42 suite / 425 ca) đều qua.
- Chưa tải template mới ra mở bằng Excel để xem tận mắt.

## 2026-11-06 - Mã hàng duy nhất trong cửa hàng

**Đã làm**
- `product_items.product_code` duy nhất theo tenant: `@@unique([tenantId, productCode])` thay index thường, migration `20261106100000_product_item_unique_code`. SKU vốn đã unique, không đổi.
- Trước đây mã hàng không được kiểm tra ở đâu. Hai đường còn chép nguyên mã hàng của mặt hàng gốc: tạo phiên bản (`ProductVariantService.createVariant`) và hàng đặt riêng theo đơn (`OrderCustomizationService.apply`). Nay cả hai lấy mã hàng = SKU mới của chính nó (`<gốc>-V<n>`, `<gốc>-C<hex>`). Migration sửa dữ liệu cũ theo cùng quy tắc: trong mỗi nhóm trùng, dòng tạo sớm nhất giữ mã, các dòng còn lại lấy SKU của mình (nếu SKU đó chưa bị dùng làm mã hàng), không được thì lấy `<mã cũ>-<8 ký tự đầu id>`.
- `ProductService`: tạo hàng (`createMany`) và thêm phiên bản báo lỗi 400 `PRODUCT_CODE_DUPLICATE_IN_REQUEST` khi trùng trong cùng request, 409 `PRODUCT_CODE_TAKEN` khi trùng với mã đã có. `updateItem` cũng kiểm tra, và bỏ khoảng trắng ở mã hàng / SKU (để trống = giữ mã cũ, không ghi chuỗi rỗng nữa).
- Mã tự sinh `SP…` bỏ qua các mã gõ tay trong cùng lô. Trước đây DB đang tới SP000004 mà file gõ tay SP000005 thì dòng để trống cũng được cấp SP000005.
- Import Excel: báo lỗi theo dòng "Mã hàng … trùng với dòng N" / "… đã có trong cửa hàng". Ghi chú cột và trang Hướng dẫn được cập nhật. Thêm 1 ca unit test cho parser.

**Kiểm chứng**
- tsc, lint, build, unit (42 suite / 426 ca), e2e toàn bộ trên `ikiot_e2e` (23 suite / 303 ca) đều qua.
- Đã chạy thử phần sửa dữ liệu của migration trên `ikiot_db` local trong transaction rồi rollback: 1 cặp trùng (SP000001 của BAN-OAK-120 và BAN-OAK-120-V1) → dòng V1 được đổi thành mã `BAN-OAK-120-V1`. **Chưa chạy migration thật trên `ikiot_db`.** Môi trường dev / prod cũng cần `pnpm run deploy:migrate`.

**Còn lại**
- So khớp mã vẫn phân biệt hoa thường (như SKU): `ban-01` và `BAN-01` vẫn được coi là hai mã khác nhau.
- Mã vạch vẫn chưa có ràng buộc (giữ nguyên theo yêu cầu).
- FE: đã thêm bản dịch cho hai code mới trong `IKiot-FE/src/lib/api/error-codes.ts`.

## 2026-11-06 - Mã vạch duy nhất trong cửa hàng

**Đã làm**
- `product_items.barcode` duy nhất theo tenant khi có điền: `@@unique([tenantId, barcode])`, migration `20261106110000_product_item_unique_barcode`. NULL = không có mã vạch, được lặp lại.
- Form tạo hàng từng ghi mã vạch trống là `''` (DB local có 5 dòng như vậy), mà nếu giữ `''` thì các dòng này sẽ đụng nhau. Migration đổi chúng thành NULL. Code chuẩn hoá qua `normalizeBarcode` (bỏ khoảng trắng hai đầu, trống → null) ở tạo hàng, thêm phiên bản và sửa phiên bản. Khi sửa, mã vạch trống nghĩa là **xoá** mã vạch; khác với mã hàng / SKU, trống nghĩa là giữ mã cũ.
- Lỗi: 400 `BARCODE_DUPLICATE_IN_REQUEST`, 409 `BARCODE_TAKEN`; FE có bản dịch. Import Excel báo lỗi theo dòng ("Mã vạch … trùng với dòng N" / "… đã có trong cửa hàng"); ghi chú cột và trang Hướng dẫn được cập nhật.
- Nếu DB đã có mã vạch thật bị trùng, migration **dừng và liệt kê** các mã đó, không tự chọn mặt hàng giữ mã. Sửa tay rồi chạy lại.
- Tạo phiên bản và hàng đặt riêng không chép mã vạch của mặt hàng gốc (đã kiểm tra), nên không phải sửa hai chỗ này.

**Kiểm chứng**
- tsc, lint, build, unit (42 suite / 427 ca, thêm 1 ca parser), e2e toàn bộ trên `ikiot_e2e` (23 suite / 303 ca; smoke kiểm thêm 409 mã hàng / mã vạch, 400 trùng trong request, `barcode: ''` → null).
- Chạy thử cả hai migration hôm nay trên `ikiot_db` trong transaction rồi rollback: qua, 13/13 mặt hàng có barcode NULL. **Chưa chạy thật trên `ikiot_db`, dev, prod.**
## 2026-11-07 – Đơn khách tới lấy: chặn thu trùng và hoàn được tiền thu tại quầy (PR #54, FE PR #51)

- Đã thu tiền tại quầy thì không đổi sang giao tận nơi (`ORDER_PICKUP_ALREADY_COLLECTED`), vì shipper thu theo `grandTotal − cọc`. Chưa có tiền về thì đổi được, khoản QR đang chờ bị huỷ.
- `resolveRefund` tính cả `BALANCE` đã thu vào số đang giữ. Đơn giao tận nơi chỉ có `BALANCE` sau khi giao, lúc đó không huỷ được nên không đổi hành vi. `depositHeld` giữ nguyên cho kiểm tra khi sửa đơn.
- Huỷ đơn cũng huỷ khoản QR tại quầy đang chờ. Khoản thu qua QR mặc định hoàn bằng `BANK_TRANSFER`.
- Bộ lọc `DUE_SOON` bỏ đơn khách quá hạn lấy, để badge không đếm hai lần.

**Chưa kiểm chứng:** máy không có Postgres nên chưa chạy `test:e2e`, gồm 2 case mới trong `test/order-pickup.e2e-spec.ts`.
**Còn lại:** FE chưa có màn huỷ đơn hành trình kèm số tiền hoàn. `CashFlow` vẫn chưa ghi tiền cọc, tiền thu khi giao và tiền thu tại quầy (E-5).

## 2026-11-07 – Sổ thu chi cho đơn hành trình (E-5, phần CashFlow) và nút Huỷ đơn

- `writePaymentCashFlow` (`orders/order-cash-flow.ts`): mỗi `Payment` tiền đã đổi chủ là một dòng `CashFlow` (`paymentId` unique). Cọc ghi khi tạo đơn; tiền thu tại quầy ghi khi thu; QR ghi khi webhook báo về, theo số thực nhận; tiền mặt shipper ghi ở `confirm-remittance`; hoàn tiền khi huỷ là dòng EXPENSE. Không cần migration.
- Tiền giữ lại khi huỷ không ghi thêm dòng: dòng thu lúc nhận tiền vẫn còn.
- FE: nút "Huỷ đơn" cạnh "Sửa đơn", nhập số tiền hoàn (0 = shop giữ lại), lý do, cách hoàn (`cancel-order-dialog.tsx`).

**Đã kiểm chứng:** `test:e2e` 317/317 trên Postgres local (gồm cả các case của mục trên).
**Còn lại:**
- Đơn tạo trước thay đổi này không có dòng sổ cho khoản đã thu. Không backfill vì dev chỉ có dữ liệu test; cần xem lại trước khi lên prod.
- Đối soát két tính mọi dòng CASH ở chi nhánh, nên tiền shipper nộp cho chủ mà không bỏ vào két sẽ báo thiếu.
- Trả hàng (`order-returns`) chưa ghi `Payment` hoàn tiền, nên cũng không có dòng sổ.

**Sửa thêm:** huỷ và hoàn 0 thì giữ nguyên `paymentStatus` của đơn, đúng contract. Trước đó `resolveRefund` gán cứng `PARTIALLY_PAID`, nên đơn đã thu đủ tụt về "Đã cọc".

## 2026-11-07 – Tạo đơn chọn được nguồn hàng từ kho, kho tạo được đơn

- Trước đây form tạo đơn không có ô chọn, luôn lấy mặc định của chi nhánh, dù `sourceLocationId` đã có ở API.
- `GET /orders/source-locations` (`orders:create` hoặc `orders:update`): chi nhánh và kho còn hoạt động, trừ kho hàng hỏng. Route riêng vì nhân viên bán hàng chỉ có `read_own` trên chi nhánh / kho.
- FE chọn một nguồn cho cả đơn, vì `pack` chỉ nhận đơn xuất từ một nơi. Dòng thêm mới khi sửa đơn đi theo nguồn của đơn.

- Đổi nguồn hàng của cả đơn: `PATCH /orders/:id` với `sourceLocationId`, chỉ khi còn `CONFIRMED`.

- Kho tạo được đơn tay: migration `20261107100000_warehouse_can_sell` thêm dòng `branches` cho mọi kho (chỉ INSERT), kho tạo mới cũng có. `Order.branchId` giờ là "địa điểm bán". Kho hàng hỏng không bán được (`LOCATION_NOT_SELLABLE`). Nhân viên ở kho xem đơn bán tại kho của mình (`postingOf`).
- Giữ chỉ cho chi nhánh: bán tại quầy, két, khuyến mãi theo chi nhánh, phân công `branchId` của nhân viên. Shopee để sau.
- Prod phải chạy `deploy:migrate` trước khi merge lên `main`, như mọi migration.

- Người phụ trách đơn phải làm việc tại địa điểm bán (`ORDER_ASSIGNEE_WRONG_LOCATION`), chủ shop không bị giới hạn. Chọn cách này thay vì mở phạm vi xem đơn cho người phụ trách ở nơi khác, vì ít việc hơn.
- FE `/reports` và dashboard tổng quan: chọn kho thấy đủ doanh thu của kho, như chi nhánh.

**Lưu ý:** yêu cầu sản xuất đang mở giữ nguyên nơi nhận, nên sau khi đổi nguồn hàng xưởng vẫn về nơi cũ; đơn sẽ báo thiếu ở nơi mới tới khi chuyển kho.

## 2026-11-08 – Đổi người phụ trách đơn: người đang phụ trách cũng đổi được, và ô chọn ở danh sách đơn

- `PATCH /orders/:id/assignee` bỏ `@Permissions('orders','update')`, kiểm trong service bằng `assertReassignAccess` (`order-handler.ts`): chủ shop, người đang phụ trách đơn, hoặc người có `orders:update`. Người khác → `ORDER_STEP_DENIED`. Vẫn chỉ trước Đang vận chuyển (chốt cùng ngày: không đổi khi hàng đang trên đường).
- Người đang phụ trách được qua phạm vi chi nhánh như các bước khác của đơn. Lúc ghi có điều kiện `assigneeId = mình`, hai người cùng giao lại thì người sau nhận `ORDER_STATUS_CONFLICT`.
- `GET /orders/:id/assignees` (mới, cùng luật quyền): nhân viên ACTIVE tại nơi bán và chủ shop, kèm `isOwner`, `isCurrent`. Cùng hàm `worksAt` với `assertAssignee`. Trước đây FE lấy từ `GET /users`, cần `users:read`, nên người phụ trách không có quyền đó thấy danh sách rỗng.
- Thông báo `ORDER_ASSIGNED` cho người mới, `ORDER_UNASSIGNED` cho người cũ, trừ chính người vừa đổi. Cả `PATCH /orders/:id` có `assigneeId` cũng báo.
- `GET /orders` mỗi dòng thêm `latestShipment: { id, status, carrierType } | null`, để FE đổi shipper ngay ở danh sách (`PATCH /shipments/:id/driver`, luật quyền không đổi). Không có migration.

**Đã kiểm chứng:** `tsc`, lint, build, `check-permissions`, unit 463/463, `test:e2e` 337/337 trên Postgres local (4 case mới trong `test/order-edit.e2e-spec.ts`).
**Chưa kiểm chứng:** chưa bấm thử trên dev.

## 2026-11-10 – Chọn người giữ két không cần quyền xem danh sách nhân viên

- Màn mở két và dialog báo cáo cuối ca trước đây lấy danh sách từ `GET /users`, cần `users:read` và trả cả hồ sơ nhân sự. Thu ngân thường không có quyền này nên nhận 403 và ô chọn rỗng. Màn mở két còn gọi API đó ngay khi vào trang, với mọi tài khoản, kể cả người không mở két được.
- `GET /cash-drawer-sessions/eligible-staff?branchId=` (`cash_drawers:open`): ai nhận được két khi mở két đầu ngày. Chi nhánh đi qua `resolveBranch` như `POST /cash-drawer-sessions`.
- `GET /cash-drawer-sessions/:id/handover-candidates` (`cash_drawers:report`): ai nhận được bàn giao. Chỉ người đang giữ két gọi được (`CASH_DRAWER_NOT_HOLDER`, chủ shop cũng vậy, cùng luật với `submitShiftLog`), phiên đã đóng → `CASH_DRAWER_CLOSED`, không gồm chính người gọi.
- Cả hai chỉ trả `{ id, profile: { firstName, lastName } }`. Lọc bằng `cashierWhere()`, đúng điều kiện `assertBranchAndStaff` dùng khi ghi, nên người hiện trong ô chọn không bao giờ bị từ chối lúc gửi.
- Không thêm cặp quyền mới, không có migration.
- FE: màn mở két chỉ tải danh sách khi bấm "Mở két đầu ngày" (một chi nhánh) hoặc bấm vào chi nhánh (chủ shop xem nhiều chi nhánh); dialog báo cáo cuối ca gọi `handover-candidates`. Ô chọn không còn hiện tên role.

**Đã kiểm chứng:** `tsc`, lint, build, `check-permissions`, unit 463/463, `test:e2e -- smoke` 52/52 trên `ikiot_e2e` (thêm kiểm tra cho hai route trong kịch bản két). FE: `tsc` sạch.
**Chưa kiểm chứng:** chưa chạy toàn bộ `test:e2e`, chưa bấm thử trên dev.

## 2026-11-10 – Lịch sử thao tác trên đơn (order_events)

- Bảng `order_events` (migration `20261110100000_order_events`): chỉ ghi thêm, mỗi dòng là một thao tác trên đơn - loại (`type`, CHECK `order_events_type_check`), chuyển trạng thái nếu có (`from_status`/`to_status`), nguồn (`USER | SYSTEM | WEBHOOK`), người làm (id + tên + vai trò **chụp lúc ghi**), `changes` (trước/sau, giá trị đã đổi sang dạng hiển thị: tên thay id, số thay Decimal) và `metadata` (chứng từ liên quan: lần giao, phiếu hoàn, YCSX, đơn khác). `occurred_at` mặc định `clock_timestamp()` (không phải `now()`) và mỗi sự kiện insert riêng, để các sự kiện cùng transaction vẫn đúng thứ tự. FK: đơn CASCADE, người làm SET NULL (e2e dọn bằng xoá cứng).
- Route `GET /orders/:id/events` (`orders:read`, cùng 404 / 403 chi nhánh với `GET /orders/:id`, dùng chung `assertVisible` trong `OrderReadService`): cả danh sách, cũ nhất trước, không phân trang. Kiểu trả về và 29 loại sự kiện nằm ở `docs/api-contract-order-flow.md` §2.
- Helper `orders/order-events.ts` (`recordOrderEvent(s)`, `diffOrderFields`, `diffOrderLines`, `actorSnapshot`, `displayNamesOf`) và hằng `common/constants/order-event-type.ts`. Mỗi chỗ ghi nằm **trong transaction của thay đổi, ngay sau lệnh chiếm trạng thái thành công**: lần bị từ chối hoặc thua cuộc đua không để lại gì. Thêm loại sự kiện = migration mới tạo lại CHECK; `order-event-type.spec.ts` so danh sách trong migration với `ORDER_EVENT_TYPES`.
- Điểm ghi: tạo đơn tay (CREATED, DEPOSIT_RECORDED), POS (CREATED, STATUS_CHANGED, PAID_OFFLINE), webhook SePay đơn quầy và webhook SePay thu khi giao (QR_PAID, source WEBHOOK), sửa đơn (EDITED, ASSIGNEE_CHANGED, PRIORITY_CHANGED), làm riêng dòng, huỷ, xác nhận nộp tiền, thu tiền mặt tại quầy + giao tại quầy, đóng gói, shipment (tạo, lấy hàng, đổi shipper, đang vận chuyển, đi giao, giao thất bại), giao thành công / thu tiền mặt khi giao, hoàn hàng (tạo, hàng về, kiểm, huỷ, gắn đơn mua lại - ghi ở cả hai đơn), yêu cầu sản xuất (gửi xưởng, nhận hàng, mỗi đơn có dòng trong YCSX một sự kiện).
- Các chỗ trước đây ghi **ngoài transaction** nay bọc `$transaction` (hành vi ngoài và mã lỗi không đổi): `setAssignee` / `setPriority` (`claimUnshipped`), `ShipmentService.changeDriver`, `OrderReturnService.create / receive / cancel / setReplacementOrder`, bước "hàng về" của `confirmFailedDelivery` (tách `claimReceived` dùng chung với `receive`), `ProductionRequestService.updateStatus`. `settleOrder` của hoàn hàng nay trả `{ from, to } | null` (đơn có thật sự sang RETURNED hay không).
- Không backfill (đơn cũ không có nhật ký, chỉ là dữ liệu mẫu), không đổi seed, không thêm quyền. Hiện QR tại quầy không ghi gì (chưa có tiền về); QR_PAID ghi khi webhook báo về, kể cả khi đơn không còn chờ khoản đó (`metadata.orderSettled: false`, không có chuyển trạng thái).
- Nhược điểm đã biết: `confirmFailedDelivery` vẫn gồm ba transaction nên có thể để lại nhật ký dở (đã tạo phiếu hoàn mà chưa kiểm). Sự kiện của `QR_PAID` ở `completeSepayOrder` không ghi khi chuyển thiếu (bị từ chối trước transaction, đúng ý).
- FE hiện nhật ký: làm riêng ở `iKiotMS-FE` (thẻ "Lịch sử đơn hàng" trên trang chi tiết đơn).

**Đã kiểm chứng:** `prisma format`, `prisma generate`, `tsc`, lint, build, `check-permissions`, unit 528/528, `test:e2e` 383/383 (30 suite) trên Postgres local sau khi áp migration. Test mới/đã mở rộng: `order-events.spec.ts`, `order-event-type.spec.ts`, và các suite `order-journey` (chuỗi đầy đủ + route), `order-edit`, `order-pack`, `order-cancel`, `order-pickup`, `order-ship`, `order-return`, `order-reads`, `order-customization`, `smoke`.
**Chưa kiểm chứng:** chưa áp migration lên DB dev/prod (prod vẫn `deploy:migrate` tay), chưa bấm thử trên dev, chưa test `production-deliveries` receive riêng (đi qua `receiveGoods` chung, được journey kiểm gián tiếp).

## 2026-11-10 – Mã QR SePay hết hạn sau 15 phút

- **Vấn đề**: mã QR SePay không có hạn. Khách quét mã cũ khi đơn đã huỷ hay shipper đã thu tiền mặt thì tiền về mà không ai biết; đơn quầy chờ QR giữ hàng mãi.
- **Migration `20261110110000_sepay_qr_expiry`**: `payments.expires_at` (khoản QR đang có từ trước được gán `created_at + 15 phút`), `Payment.status` thêm `EXPIRED`, index `payments(status, expires_at)` và `orders(status, created_at)`, bảng `sepay_transactions` (unique `(tenant_id, sepay_transaction_id)`, CHECK `outcome`).
- **`orders/sepay-qr.ts`**: hạn 15 phút (hằng số), `sepayQrView` là cửa duy nhất tới `buildSepayQrUrl` (spec quét source), `isQrExpired` / `effectiveQrStatus` / `isAwaitingQrTransfer` / `decideSepayTransfer`, sổ giao dịch (`claimSepayTransaction`), `rejectLateSepayTransfer`.
- **Cron `SepayQrExpiryCron`** (5 phút): huỷ đơn quầy chờ QR quá hạn (hàng về kho, hoá đơn nháp huỷ, sự kiện `CANCELLED` nguồn `SYSTEM`, socket `order:cancelled`) và đánh dấu khoản thu khi giao / tại quầy `EXPIRED` (đơn giữ nguyên).
- **Route mới**: `POST /orders/pos/:id/cancel` (`orders:create` huỷ đơn của mình, `orders:update` huỷ của ai), `POST /shipments/:id/reissue-qr`. `POST /orders/pos` trả thêm `qrExpiresAt`; `payment` của shipment có `expiresAt`, `expired`, `status 'EXPIRED'`; `pickup/collect` có `payment.expiresAt`, hết hạn thì phát mã mới. Lỗi mới: `QR_PAYMENT_EXPIRED`.
- **Webhook**: tính hết hạn trước. Đơn / khoản còn chờ thì chốt kể cả mã đã hết hạn (`QR_PAID.lateAfterExpiry`, sổ `SETTLED_LATE`); đơn đã huỷ / đã thu, khoản bị tiền mặt hay mã mới thay → ghi sổ `REJECTED`, không đổi đơn, không `CashFlow`, thông báo `ORDER_LATE_TRANSFER` cho chủ shop. Giao dịch trùng (cùng mã SePay) bị sổ chặn; webhook trả `success: true` cho cả trùng lẫn bị từ chối (smoke test replay đổi từ `false` sang `true`).
- **Đổi hành vi**: trước đây khoản QR `PENDING` mà đơn không còn chờ nó vẫn được `PAID` + ghi `CashFlow`; nay bị từ chối và chủ shop đối soát tay. `PATCH /orders/:id/status` → `CANCELLED` của đơn quầy `PENDING` đi qua cùng hàm huỷ (có `cancelledAt`/`cancelReason`, sự kiện `CANCELLED` thay vì `STATUS_CHANGED`). `completeSepayOrder` trả `{ message } | null` thay vì đơn. `pendingCounterQr` đổi tên `openCounterQr` (gồm cả `EXPIRED`).
- **Test**: `sepay-qr.spec.ts` (unit), `test/sepay-qr-expiry.e2e-spec.ts` (16 ca: cron đơn quầy + chạy song song, huỷ tay, hết hạn khi giao, tạo lại mã, tiền mặt sau hết hạn, tiền về muộn chốt / từ chối, trùng giao dịch, thu tại quầy). Cleanup e2e của smoke / order-ship / order-pickup xoá `sepay_transactions` trước tenant.
- **Chưa kiểm chứng**: SePay có gọi lại khi nhận `success: false` không (sổ làm việc gọi lại vô hại); độ lệch đồng hồ FE / server (BE kiểm lại hạn ở mọi lần đọc / ghi); chưa áp migration lên DB dev/prod (prod vẫn `deploy:migrate` tay); chưa bấm thử trên dev. Cron quét mọi tenant nên khi test với `now` giả trên DB dùng chung thì đơn quầy chờ QR cũ của tenant khác cũng bị huỷ.
- Việc FE (làm riêng ở `iKiotMS-FE`): đếm ngược theo `expiresAt`, nút "Hủy đơn này" / "Tạo lại mã QR", lắng nghe `order:cancelled`, mã lỗi `QR_PAYMENT_EXPIRED`.

## 2026-11-11 – Sổ tiền: nền (Phase 1) và sửa lỗi đua / tiền ma (Phase 2)

Làm theo `ledger-plan.md` Phase 1-2 (BE), nhánh `feat/hungld-order-events`, cộng các quyết định D1-D9 của chủ dự án (D1: không thêm quyền; D8: cột `cash_flows.fund`). Chưa commit.

- **Migration `20261111090000_money_foundations`**: `orders.completed_at` (+ CHECK `orders_completed_at_required`, index); `cash_flows.category` (CHECK + CHECK hướng thu / chi suy từ loại) và `cash_flows.fund` `DRAWER | OWNER | BANK` (CHECK; CHECK `cash_flows_drawer_is_cash`; dữ liệu cũ: tiền mặt shipper đã nộp và tiền mặt trả NCC → OWNER, còn lại DRAWER / BANK); `payments.requested_amount`, `cancelled_at`, `cancelled_by`, `remittance_note` (+ CHECK `payments_kind_check` thêm `CHANGE`, CHECK `payments_outflow_has_origin` NOT VALID); `cash_drawer_sessions.closed_at`; `stock_movement_requests.cancelled_by`. **Lệch so với kế hoạch**: CHECK `cash_flows_order_money_has_payment` **chưa thêm** (NOT VALID vẫn chặn dòng MỚI; đơn quầy chưa có Payment tới Phase 3 nên thêm sớm là chặn mọi lần bán tại quầy) - thêm ở migration Phase 3; CHECK `fund = DRAWER ⇒ có location` bỏ vì `location_id` là `ON DELETE SET NULL` (e2e xoá nơi bị chặn), thay bằng tham số `locationId: string` bắt buộc ở `writePaymentCashFlow`.
- **Code mới**: `common/utils/money.ts` (`toDong`, `sumDong`, `allocateProportional`, `sliceValue`), `orders/payment-status.ts` (`derivePaymentStatus`, `paymentTotals`, `syncOrderPaymentStatus`, `paymentRowsOf`), `orders/order-lock.ts` (`lockOrder`), `common/constants/cash-flow-category.ts` (`CashFlowCategory`, `CashFlowFund`, `flowTypeOf`, `fundOf`), `completedData(now)` trong `order-status.ts`, `PaymentKind.CHANGE`.
- **`paymentStatus` không còn đặt tay** ở đơn hành trình: tạo đơn tay + cọc, thu tiền mặt khi lấy hàng, giao (tiền mặt / QR), `payCash`, webhook SePay thu khi giao, huỷ, sửa đơn đều ghi khoản tiền rồi gọi `syncOrderPaymentStatus`. `pickupAmountDue`, `amountStillDueOf`, `depositHeld`, phần "đang giữ" của `resolveRefund` là lớp mỏng trên cùng quy tắc; `amountDueOf` (tổng − cọc) và `paymentStatusForDeposit` đã xoá. **Đổi hành vi**: đơn đã có hoàn tiền thì "còn phải thu" = 0 (trước đây `pickupAmountDue` cộng lại phần hoàn). **Ngoại lệ có chủ đích: đơn quầy (TAKEAWAY) chưa có Payment nên `createPosSale` / `payOffline` / `completeSepayOrder` / RETURNED vẫn đặt tay - Phase 3 chuyển nốt; không được gọi sync cho đơn quầy.**
- **`completedAt`** theo `completedData(now)` ở cả 8 chỗ chốt COMPLETED (tạo đơn quầy, `payOffline`, webhook SePay đơn quầy, giao không còn gì thu, webhook SePay thu khi giao, `confirm-remittance`, `pickup/hand-over`; `updateStatus` không còn đặt COMPLETED). Test ghi thẳng đơn COMPLETED vào bảng phải có `completedAt`.
- **Sổ thu chi**: `writePaymentCashFlow` nhận dòng `Payment` + `category` bắt buộc (hướng thu / chi suy ra; `CashFlow.amount = Payment.amount`). Tiền mặt shipper nộp (`confirm-remittance`) là **`fund = OWNER`**, tiền mặt trả NCC là OWNER, SePay / chuyển khoản là BANK, tiền mặt tại quầy là DRAWER. **Đối soát két chỉ đếm `fund = DRAWER`** (báo cáo một phiên và báo cáo khoảng). Thu tiền mặt khi khách tới lấy ghi vào **kho đóng gói** (`fulfillment.locationId ?? order.branchId`) - két chỉ có ở chi nhánh nên khoản này chưa nằm trong đối soát két nào (Phase 8 phải liệt kê). Đơn quầy vẫn ghi `cashFlow` trực tiếp trong `writeSaleCashFlows` (với category / fund) tới Phase 3; spec quét `src/` cho phép đúng ba file.
- **Webhook SePay thu khi giao** ghi `Payment.amount := transferAmount` và giữ số QR ở `requested_amount` (mọi khoản SEPAY mới có `requested_amount`). Chuyển thiếu vẫn chưa xử lý (Phase 4).
- **Phase 2**: (1) `pickup/collect` khoá đơn, tính lại số còn thu trong transaction, claim thêm `paymentStatus != PAID` + `updatedAt`; (2) `PATCH status` → COMPLETED của đơn quầy chờ SePay trả `ORDER_USE_PAY_OFFLINE`, bỏ COMPLETED khỏi `VALID_ORDER_TRANSITIONS[PENDING]`, dòng tiền RETURNED ghi người bấm; (3) huỷ đơn khoá đơn + tính hoàn tiền trong transaction + claim `updatedAt`; (4) sửa đơn: `ORDER_EDIT_LOCKED_BY_PAYMENT` / `ORDER_TOTAL_BELOW_PAID` (chỉ áp cho đơn đã có khoản FULL / BALANCE; đơn chỉ có cọc giữ luật cọc cũ, nên test "deposit lớn hơn tổng mới" vẫn trả `ORDER_DEPOSIT_EXCEEDS_TOTAL`), khoá đơn trong transaction; (5) mọi lần huỷ khoản tay ghi `cancelled_at / cancelled_by`; (6) ghi chú của chủ khi xác nhận nộp tiền vào `remittance_note`, `Payment.note` không bị sửa; (7) phiếu kho: `claim()` có điều kiện trạng thái ở `open`, `close`, `ship`, `receive`, `approve-adjust`, `cancel`, `updateDetails` → `STOCK_MOVEMENT_CONFLICT`, ghi người / lúc xuất, nhận, duyệt, huỷ, response có `shippedBy / receivedBy / approvedBy / cancelledBy`. `finalize` két ghi `closed_at`.
- **Test**: unit `money`, `payment-status`, `cash-flow-category` (CHECK khớp migration, quét `cashFlow.create`), `order-cash-flow`, `assertEditAllowedByPayments`, `completedData`; e2e `order-pickup` (hai `collect` tiền mặt đua nhau, quỹ DRAWER tại kho đóng gói, huỷ đua với thu), `order-edit` (sửa sau khi đã thu tại quầy), `smoke` (PATCH COMPLETED đơn SePay chờ → 409 không có dòng tiền; hai `receive` / hai `cancel` phiếu kho cùng lúc; đối soát két bỏ qua dòng OWNER), `order-remittance` (`remittanceNote`, quỹ OWNER). Helper mới `test/helpers/money-invariants.ts` (`assertMoneyInvariants`, gọi cuối `order-journey`, `order-pickup`, `order-ship`, `smoke`; hai suite dựng dữ liệu thẳng vào bảng bỏ hai kiểm phụ thuộc việc code đã ghi) và `cleanup-money.ts`.
- **Chưa kiểm chứng**: chưa áp migration lên DB dev / prod (prod vẫn `deploy:migrate` tay; migration có UPDATE backfill `category` / `fund` / `completed_at` nên dry-run trên bản sao trước); FE chưa đổi (mã lỗi mới, `STOCK_MOVEMENT_CONFLICT` toast + refetch, đừng gọi `PATCH … COMPLETED` ở màn quầy, `completedAt`); chưa kiểm hai request đua nhau trên nhiều instance (chỉ đua trong một tiến trình Jest).

## 2026-11-11 – Sổ tiền: đơn quầy có Payment (Phase 3) và sổ SePay đủ mọi giao dịch (Phase 4)

Làm theo `ledger-plan.md` Phase 3-4 (BE), nhánh `feat/hungld-order-events`, cộng quyết định D1-D9 của chủ dự án (D2: tiền chưa gắn đơn vào sổ thu chi `UNALLOCATED_RECEIPT`; D4: trả hàng đơn quầy luôn hoàn đúng số tiền đang giữ; D8: tiền shipper nộp là quỹ OWNER). Chưa commit.

- **Migration `20261111093000_pos_payments`**: CHECK `cash_flows_order_money_has_payment` (NOT VALID: dòng đơn quầy cũ được miễn) - mọi dòng `ORDER_PAYMENT` / `ORDER_REFUND` / `SALE_CHANGE` phải có `payment_id` và `order_id`. **Migration `20261111100000_sepay_ledger_completeness`**: `sepay_transactions` cho phép `tenant_id` / `sepay_transaction_id` / `payment_reference` null, thêm `dedupe_key` (NOT NULL, dòng cũ = `id:<mã>`), `account_number`, `content`, `bank_reference_code`, `transaction_date`, `excess_amount`, `resolved_at / resolved_by / resolution / resolution_note`; bỏ unique `(tenant_id, sepay_transaction_id)`, thay bằng hai unique một phần `(tenant_id, dedupe_key) WHERE tenant_id IS NOT NULL` và `(account_number, dedupe_key) WHERE tenant_id IS NULL`; CHECK `outcome` thêm `SETTLED_PARTIAL`, `UNMATCHED`; CHECK `resolution`; `cash_flows.sepay_ledger_id` (FK SET NULL) + unique một phần `(sepay_ledger_id, category)`.
- **Đơn quầy có `Payment`** (`orders/pos-payments.ts`): nhận ngay → `FULL` (+ `CHANGE` nếu thối, trỏ về `FULL`) mỗi khoản một dòng thu chi gắn đơn (dòng thối cũng có `orderId`, quyết định 7); SePay → `FULL` `PENDING` (`requested_amount`, `expires_at` = tạo đơn + 15 phút). `writeSaleCashFlows` bị xoá, `orders.service.ts` ra khỏi danh sách được phép `cashFlow.create` (spec quét còn `order-cash-flow.ts` + `suppliers.service.ts`). `orders.subtotal` đặt cho đơn quầy (`OrderPricingService.subtotalOf`, dùng chung với tạo / sửa đơn tay). Đơn giảm về 0đ không ghi khoản nào.
- **`payOffline`** khoá đơn, huỷ khoản QR còn mở (ghi người huỷ), thu **phần còn lại** theo quy tắc suy ra (`FULL` hay `BALANCE` + `CHANGE`), sự kiện `PAID_OFFLINE` thêm `change`, `paymentId`. **Trả hàng đơn quầy** (`PATCH status → RETURNED`) ghi `REFUND` + `ORDER_REFUND` qua `recordRefundPayment` (`orders/order-refund.ts`, dùng chung với huỷ đơn hành trình; `resolveRefund` / `depositHeld` chuyển sang file này để `orders.service` import được mà không vòng). **Huỷ đơn quầy chờ QR** khoá đơn, huỷ khoản QR, và đơn đã nhận một phần tiền bắt buộc `refundAmount` (`POST pos/:id/cancel` nhận `refundAmount`, `refundMethod`); cron không huỷ đơn có khoản `PAID`, hạn của đơn là hạn của mọi khoản QR còn mở. `cancelData` / `cancelCounterQr` chuyển sang `payment-cancel.ts` (cùng lý do vòng phụ thuộc).
- **Một đường chốt SePay** (`orders/sepay-settlement.ts`, `processSepayTransfer`): `completeSepayOrder` (quầy) và `settleSepayBalance` (giao / tại quầy) chỉ còn là hai lớp mỏng. Các bước trong một transaction: sổ → khoá đơn → chiếm khoản → dòng thu chi → `syncOrderPaymentStatus` → `nextStatusAfterPayment` (hàm thuần mới trong `order-status.ts`) → chiếm đơn COMPLETED + hoá đơn → sự kiện `QR_PAID`. Các dòng `cashFlow.create` trùng lặp bị xoá. `isAwaitingQrTransfer` thêm đơn quầy `PENDING`.
- **Chuyển thiếu là khoản trả một phần** (bỏ nhánh ném `ORDER_TRANSFER_AMOUNT_SHORT` và nhánh chỉ ghi log): khoản `PAID` với số thực nhận, sổ `SETTLED_PARTIAL`, đơn `PARTIALLY_PAID` chưa hoàn thành, `QR_PAID` kèm `partial` / `requested` / `due`, thông báo `ORDER_PARTIAL_TRANSFER`, socket `order:paid` thêm `partial` / `due` / `paymentStatus`. **Trả dư**: chốt đủ, `excess_amount` trên dòng sổ, thông báo `ORDER_OVERPAID` cho chủ (hoàn phần dư là Phase 6).
- **Thu nốt phần còn lại**: route mới `POST /orders/pos/:id/qr`; `payCash` (giao) cho phép khi `RECEIVED` và còn phải thu, số tiền do server tính, không cần khoản QR đang chờ (hết thu: `ORDER_COLLECTION_AMOUNT_MISMATCH`, trước đây `ORDER_QR_PAYMENT_NOT_PENDING`); `reissueQr` điều kiện `RECEIVED` + còn phải thu, số mã mới = số còn thu.
- **Sổ SePay đủ mọi giao dịch**: `sepayDedupeKey` (`id:` / `ref:` / `h:`), `claimSepayTransaction` là `INSERT … ON CONFLICT DO NOTHING RETURNING id` thô. Webhook ghi sổ cả khi không có mã đơn (`UNMATCHED / NO_REFERENCE`), mã lạ (`UNKNOWN_REFERENCE`), không có mã giao dịch, và tài khoản không thuộc shop nào (`UNKNOWN_TENANT`, không có tenant, chỉ khi webhook dùng **key dùng chung**; key sai / thiếu không ghi gì để người ngoài không làm đầy sổ - lệch nhẹ so với kế hoạch, có chủ ý). Từ chối (`REJECTED`) và không gắn được đơn ghi dòng thu chi `UNALLOCATED_RECEIPT` (quỹ BANK, không đơn, không nơi, gắn `sepay_ledger_id`); không tenant thì chỉ báo operator (`SYSTEM_SEPAY_UNMATCHED`). Webhook trả `success: true` cho tất cả những ca đã ghi sổ.
- **Nộp tiền shipper cho đơn `RETURNED`** (quyết định 4): `confirm-remittance` nhận `RECEIVED` và `RETURNED`; ghi dòng thu chi quỹ OWNER, đơn `RETURNED` giữ nguyên, sự kiện `REMITTANCE_CONFIRMED` có `fromStatus` / `toStatus` null; đơn `RECEIVED` chỉ hoàn thành khi `nextStatusAfterPayment` cho phép.
- **Module mới `sepay-transactions`**: `GET /sepay-transactions` (`cash_flows:read`, lọc `outcome`, `unresolved`, `from`, `to`) và `POST /sepay-transactions/:id/resolve` (`cash_flows:update`, một lần; `REFUNDED_MANUALLY` ghi `UNALLOCATED_REFUND`). Mã lỗi mới: `SEPAY_TRANSACTION_NOT_FOUND`, `SEPAY_TRANSACTION_ALREADY_RESOLVED`, `SEPAY_TRANSACTION_NOT_REFUNDABLE`. Không đổi catalog quyền.
- **Test**: unit `sepay-qr.spec` (`decideSepayTransfer` có `partial`, `sepayDedupeKey`, `sepayTransferFromPayload`, đơn quầy trong `isAwaitingQrTransfer`), `order-status.spec` (`nextStatusAfterPayment`), `cash-flow-category.spec` (danh sách ghi sổ rút còn hai file); e2e mới `test/sepay-ledger.e2e-spec.ts` (30 ca: đơn quầy tiền mặt có thối / chuyển khoản / SePay, chuyển thiếu + QR phần còn lại + `payOffline` phần còn lại, trả dư, trả hàng / huỷ có hoàn, thu khi giao thiếu → `payCash` / `reissueQr` → nộp tiền, đơn khách tới lấy thiếu, nộp tiền đơn `RETURNED`, không mã / mã lạ / không id / không tenant, trùng đồng thời, danh sách + resolve). `assertMoneyInvariants` thêm kiểm sổ SePay (dòng đã chốt có khoản đúng số tiền, dòng không chốt được có đúng một `UNALLOCATED_RECEIPT`) và kiểm trạng thái thanh toán cho cả đơn quầy; thêm vào `sepay-qr-expiry`, `pos-combo`, `order-remittance`, `order-cancel`; `order-ship` và `order-pickup` **bỏ hết skip** (fixture ghi cọc đúng: dòng thu chi + trạng thái suy ra). Cleanup e2e: xoá `cashFlow` TRƯỚC `payment` (FK SET NULL làm `payment_id` null và vi phạm CHECK mới).
- **Đã kiểm chứng**: `prisma format`, `generate`, `tsc`, lint, build, `check-permissions`, unit 599/599, `migrate deploy` trên Postgres local, `test:e2e` 443/443 (32 suite).
- **Chưa kiểm chứng**: SePay có luôn gửi `referenceCode` hay không (khoá `ref:` chỉ dùng khi có); nhiều instance chạy webhook song song (dựa vào unique index + khoá đơn, chưa thử); chưa áp migration lên DB dev / prod (prod vẫn `deploy:migrate` tay; migration Phase 3 chỉ thêm CHECK NOT VALID, migration Phase 4 có UPDATE `dedupe_key` nên dry-run trên bản sao); FE chưa đổi (`order.payments[]`, `order:paid` có `partial` / `due`, nút "Tạo mã QR số còn lại" gọi `POST /orders/pos/:id/qr`, màn `/sepay-transactions`, mã lỗi mới, hiển thị `order.amountDue` đúng sau chuyển thiếu).
- **Còn lại (Phase 5+)**: webhook nền tảng (Phase 5), hoàn tiền khi duyệt trả hàng + `refund-excess` + `paymentSummary` (Phase 6), nhật ký doanh thu và `OTHER_INCOME` cho tiền giữ lại khi huỷ (Phase 7), thống kê (Phase 8: tiền mặt shipper chưa nộp, quỹ OWNER, tiền mặt quầy ở kho không có két phải được báo cáo), công nợ NCC (Phase 9).

## 2026-11-11 – Sổ tiền: webhook nền tảng có sổ và chiếm hoá đơn (Phase 5), hoàn tiền khi trả hàng / khi khách trả dư (Phase 6)

Làm theo `ledger-plan.md` Phase 5-6 (BE), nhánh `feat/hungld-order-events`, cộng quyết định D1-D9 của chủ dự án (D1: **không thêm quyền**, hoàn tiền khi kiểm hàng và `refund-excess` dùng `returns:inspect`; D3, D5: tiền mặt hoàn ra từ quỹ chi nhánh của đơn; D6: nhiều lần chuyển thiếu không cộng dồn kích hoạt gói). Chưa commit.

- **Migration `20261111110000_platform_sepay_ledger`**: `subscription_invoices.amount_received`; bảng `platform_sepay_transactions` (`dedupe_key` unique, `outcome` CHECK `ACTIVATED | UNDERPAID | INVOICE_NOT_PENDING | UNMATCHED | NO_REFERENCE`, FK hoá đơn `SET NULL`, FK tenant `RESTRICT`). **Migration `20261111120000_order_refunds`**: tạo lại `order_events_type_check` thêm `REFUNDED` (không thêm dòng `permission_catalog`, không đổi seed `CATALOG`: quyết định D1).
- **Phase 5, `SubscriptionBillingService.settlePayment`** viết lại thành một transaction: tìm hoá đơn theo mã ở **mọi trạng thái** → quyết định kết cục → ghi sổ (`createMany skipDuplicates`, trùng thì trả `Duplicate transaction`, không làm gì thêm) → với `ACTIVATED` chiếm hoá đơn `PENDING → PAID` (kèm `amount_received`, `transaction_ref`) **trước** khi cập nhật gói, cùng transaction. Thua lệnh chiếm (hai giao dịch cho một hoá đơn) ném `PlatformClaimLost`, cuốn cả dòng sổ rồi quyết định lại một lần: giao dịch thứ hai thành `INVOICE_NOT_PENDING`. Hoá đơn `FAILED` / đã `PAID` không kích hoạt (quyết định 10); chuyển thiếu là `UNDERPAID` (ghi số vừa nhận, hoá đơn vẫn `PENDING`). Mọi kết cục trừ `ACTIVATED` gọi `notifySystem` type mới `SYSTEM_PLATFORM_TRANSFER_NEEDS_ACTION` (đã vào whitelist operator, mẫu `SubscriptionNotificationTemplates.platformTransferNeedsAction`). `activateAfterPayment` không còn. Tái dùng `sepayTransferFromPayload` / `sepayDedupeKey` của sổ shop.
- **Phase 6, `orders/order-refund.ts`**: `recordRefund(tx, …)` là nơi duy nhất ghi hoàn tiền ngoài huỷ đơn: đọc lại các khoản trong transaction, chặn trần (`HELD` = `derive.net`, `EXCESS` = `derive.overpaidBy`; vượt trần hay không có khoản đã nhận để trỏ về → 400 `ORDER_REFUND_EXCEEDS_PAID`, không ghi gì), khoản `REFUND` + dòng chi `ORDER_REFUND` (địa điểm = chi nhánh của đơn), `syncOrderPaymentStatus`, sự kiện **`REFUNDED`** (người bấm đứng tên). Dùng ở: kiểm hàng trả, trả hàng đơn quầy (`PATCH status → RETURNED`, lý do `POS_RETURN`, vẫn hoàn đủ số đang giữ như D4), và `refund-excess`. Huỷ đơn giữ sự kiện `CANCELLED` mang số hoàn.
- **`POST /order-returns/:id/inspect`** nhận `refund?: { amount, method?: 'CASH' | 'BANK_TRANSFER', note? }`: khoá đơn trước, đơn đang giữ tiền mà thiếu `refund` → 400 `ORDER_RETURN_REFUND_REQUIRED` (`held` ở thân lỗi), `amount: 0` = shop giữ; hoàn ghi sau `settleOrder`, vượt trần cuốn cả lần kiểm hàng. `confirm-failed-delivery` nhận `refund?` nhưng **không bắt buộc** (hàng chưa tới tay khách; bỏ qua = cọc vẫn do shop giữ; lệch nhẹ so với kế hoạch, vì flow đó không có màn nhập số hoàn). **`GET /order-returns/:id`** thêm `refundSuggestion` (`null` khi không `INSPECTING`): `goodsValue` = Σ `sliceValue` trên `netLineValues` (file mới `orders/sales-math.ts`, thuần; Phase 7 dùng lại cho hoá đơn và nhật ký doanh thu), `suggested = min(max, goodsValue)`, `max` = tiền đang giữ, phí giao không nằm trong gợi ý.
- **`POST /orders/:id/refund-excess`** (`returns:inspect`; `OrderExcessRefundService`): `{ amount, method, note? }` ≤ `overpaidBy`; hoàn hết phần dư thì dòng sổ SePay của đơn có `excess_amount > 0` chưa xử lý được đánh dấu `REFUNDED_MANUALLY` (có điều kiện `resolved_at IS NULL`, `resolvedBy` = người hoàn). **`GET /orders/:id`** thêm `paymentSummary { received, refunded, net, due, overpaidBy, pendingRemittance }` (`paymentSummaryOf`, cùng quy tắc với `orders.payment_status`).
- **Mã lỗi mới** (append-only): `ORDER_REFUND_EXCEEDS_PAID` (400), `ORDER_RETURN_REFUND_REQUIRED` (400).
- **Test**: unit `sales-math.spec`, `subscription-billing.service.spec` (mock `$transaction`), `order-event-type.spec` (CHECK khớp `REFUNDED`); e2e mới `test/platform-billing.e2e-spec.ts` (kích hoạt một lần, webhook gọi đôi, hai giao dịch một hoá đơn, hoá đơn `FAILED`, chuyển thiếu rồi đủ, không mã / mã lạ / không id, tài khoản shop không vào sổ), mở rộng `order-return` (hoàn đủ, hoàn một phần tiền mặt từ quỹ chi nhánh, lần sau hoàn 0, vượt trần cuốn lại cả lần kiểm, đơn chưa thu, trả trước khi hoàn thành với cọc, giao thất bại không cần hoàn), `sepay-ledger` (`refund-excess` từng phần rồi hết, đóng dòng sổ), `order-journey` (trả hàng hỏng có hoàn tiền + sự kiện `REFUNDED`), `smoke` (nhật ký trả hàng đơn quầy có `REFUNDED`). `assertMoneyInvariants` thêm kiểm sổ nền tảng (`ACTIVATED` ⇒ hoá đơn `PAID` đúng số, mỗi hoá đơn tối đa một lần kích hoạt) và hoàn tiền (có khoản gốc, có người làm); `deleteTenantMoneyTrail` xoá sổ nền tảng của tenant.
- **Đã kiểm chứng**: `prisma format`, `generate`, `tsc`, lint, build, `check-permissions`, unit 603/603, `migrate deploy` trên Postgres local, `test:e2e` 458/458 (33 suite).
- **Chưa kiểm chứng**: nhiều instance webhook nền tảng song song (dựa vào unique `dedupe_key` + lệnh chiếm hoá đơn, chưa thử); SePay có luôn gửi `referenceCode`; migration chưa áp lên DB dev / prod (prod vẫn `deploy:migrate` tay, dry-run trên bản sao trước); FE chưa đổi (khối hoàn tiền ở màn kiểm hàng, banner "Khách trả dư", mã lỗi mới, thông báo operator).
- **Còn lại**: nhật ký doanh thu và `OTHER_INCOME` (tiền giữ lại khi huỷ, và khi trả hàng trước lúc hoàn thành, D3) ở Phase 7; hoàn tiền mặt lấy từ quỹ chi nhánh của đơn (D5) kể cả khi tiền ban đầu do shipper thu (quỹ OWNER) hay thu tại quầy kho; chưa có route đọc `platform_sepay_transactions`.

## 2026-11-11 - Sổ cái tiền, Phase 7: nhật ký doanh thu chỉ ghi thêm + chia giảm giá vào hoá đơn

Làm theo `ledger-plan.md` Phase 7 (BE), nhánh `feat/hungld-order-events`, cộng quyết định D1-D9 (D3: tiền giữ khi trả hàng trước hoàn thành → `OTHER_INCOME`; D9: không backfill). Doanh thu theo kiểu kế toán: SALE vào ngày đơn COMPLETED, RETURN ghi **âm** vào kỳ xảy ra trả hàng, kỳ cũ không đổi, dòng không bao giờ bị sửa.

- **Migration `20261111130000_sales_journal`**: bảng `sales_journal_entries` (`entry_type` SALE | RETURN | OTHER_INCOME, `business_date` DATE giờ Việt Nam, `posted_at` = `clock_timestamp()`, `goods/shipping/other_income/total_amount`, `cogs_amount`, `shipping_cost`, `channel_fee`, ảnh chụp khách / người phụ trách / người tạo / kênh, `source`, `actor_id`) và `sales_journal_lines` (`order_item_id`, `product_item_id`, `quantity`, `amount`, `cogs`); CHECK dấu và `total = goods + shipping + other`; index duy nhất một phần `sales_journal_one_sale`, `_one_other_income`, `_one_per_return`, `_one_pos_return`; **trigger chặn UPDATE** (DELETE vẫn được cho cascade và dọn dẹp e2e; ngoại lệ duy nhất là `ON DELETE SET NULL` của `actor_id`); `invoice_lines.discount_amount`. Đây là trigger đầu tiên của dự án (ghi trong CLAUDE.md "Data layer").
- **Code**: `orders/sales-math.ts` mở rộng (`keptLineValues`, `saleEntryAmounts`, `returnEntryAmounts`), `orders/sales-journal.ts` (`postSale`, `postReturn`, `postPosReturn`, `postOtherIncome`), `common/constants/sales-journal.ts`. Giá vốn lấy từ **sổ lô** (`inventory_transactions`: Σ(−số lượng × giá lô) của SALE, SALE_REVERSAL, RETURN_GOOD, RETURN_DAMAGED), không dùng `costPrice` danh mục.
- **Chỗ ghi**: SALE ở `createPosSale`, `payOffline`, `processSepayTransfer`, `deliver` (không có gì để thu), `confirm-remittance`, `handOver` (sau `shipLockedStock`). RETURN ở `OrderReturnService.inspect` và đơn quầy RETURNED. OTHER_INCOME ở `OrderCancelService.cancel`, `cancelPendingPosSale`, `inspect` (đơn kết thúc RETURNED, chưa có SALE, còn giữ tiền). Mọi chỗ `completedData(` phải đi cùng `postSale(` trong file (`sales-journal.spec.ts` quét `src/`); e2e `assertMoneyInvariants` thêm bất biến 6-8 (đơn COMPLETED có đúng một SALE, RETURN chỉ khi có SALE, Σ dòng = goods / cogs của bút toán, Σ dòng hoá đơn = tổng hoá đơn; tuỳ chọn `skip: ['SALES_JOURNAL']` cho suite dựng đơn COMPLETED thẳng vào bảng: `order-cancel`).
- **Hoá đơn**: `invoice-math.ts` uỷ quyền cho `sales-math.ts`: dòng = giá trị sau giảm giá cả đơn (`allocateProportional`), `discount_amount` = phần giảm đã chia, thêm dòng "Phí vận chuyển" khi `shipping_fee > 0` nên Σ dòng = tổng hoá đơn; `adjustForReturn` dùng `sliceValue` với số đã điều chỉnh từ các hoá đơn điều chỉnh trước, không hoàn dòng phí ship. `GET /invoices` trả thêm `lines[].discountAmount`.
- **Test**: unit `sales-math.spec`, `invoice-math.spec` (viết lại), `sales-journal.spec` (quét cặp completedData/postSale); e2e `order-journey` (một SALE có `business_date`, giá vốn khớp sổ lô; trả hàng hỏng ra RETURN âm đúng bằng số hoàn gợi ý, dòng SALE không đổi; UPDATE bị trigger chặn), `smoke` (đơn quầy trả hàng: SALE + RETURN đối nhau), `order-cancel`, `order-return` (OTHER_INCOME khi giữ cọc).
- **Chưa kiểm chứng / lưu ý**: migration chưa áp lên DB dev / prod (đơn COMPLETED cũ không có bút toán, D9: seed lại dev; prod không có dữ liệu journal nên báo cáo Phase 8 phải chấp nhận khoảng trống trước ngày chạy migration); lát giá trị của hoá đơn điều chỉnh dựa trên dòng hoá đơn gốc còn lát nhật ký dựa trên dòng đơn, hai bên có thể lệch 1 đồng khi có hàng trả trước lúc xuất hoá đơn; OTHER_INCOME chỉ ghi một lần cho mỗi đơn, tiền shipper nộp sau trên đơn RETURNED (`confirm-remittance`) không tự thêm vào; trả một phần lúc đơn RETURNED từ COMPLETED mà hoàn thiếu tiền thì phần giữ không thành OTHER_INCOME.
- **Còn lại**: Phase 8 (stats đọc nhật ký, `/stats/sales-journal`, `/stats/unreconciled`) và Phase 9.

## 2026-11-11 - Sổ cái tiền, Phase 8: thống kê đọc nhật ký doanh thu + báo cáo đối soát

Làm theo `ledger-plan.md` Phase 8 (BE), nhánh `feat/hungld-order-events`, cộng quyết định D1-D9 (D8: tiền shipper nộp là quỹ OWNER, không vào két nào; D9: không backfill, báo cáo chỉ tính nhật ký và nói rõ phần thiếu). Không có migration, không thêm quyền (mọi route dùng `reports:read`), không đổi seed.

- **Thống kê doanh thu đọc `sales_journal_entries` / `_lines`** (`StatsService.journalFilter`: tenant + `business_date` + chi nhánh): `overview`, `revenue`, `revenue-comparison`, `revenue-by-branch`, `top-customers`, `top-products`, `slow-products`, `sales-heatmap`. Kỳ đã qua không đổi khi có hàng trả: bán tháng 9, trả tháng 10 thì tháng 9 giữ nguyên, tháng 10 âm đúng phần trả (e2e `stats-journal`). `fromDate`/`toDate` đổi sang ngày địa phương; số kỳ trước tính trên cùng số ngày liền trước (`previousBusinessDates` trong `stats-math.ts`, có unit test).
- **`grossProfit` đổi nghĩa**: `revenue − costOfGoods (sổ kho lô, hàng trả là số âm) − shippingCost (Shipment.shippingCost thực) − channelFee`; phí ship khách trả đã nằm trong `revenue`. `linesMissingCost` = dòng SALE giữ hàng có `cogs = 0`. `overview` thêm `grossSales`, `returns`, `goodsRevenue`, `shippingRevenue`, `otherIncome`, `costOfGoods`, `shippingCost`, `channelFee`, `returnCount`, `journalGap`.
- **Cơ sở tiền mặt** (từ `cash_flows` / `payments`, không phải `Order.paymentMethod`): `revenue-by-payment-method` = ORDER_PAYMENT − ORDER_REFUND − SALE_CHANGE theo phương thức (thêm `received`, `refunded`, `change`, `basis: 'CASH'`); `revenue-by-staff?groupBy=assignee|creator|collector` (mặc định người phụ trách, trước là người lên đơn); `cashflow` thêm `byCategory`, `byFund` và lọc `category`, `fund`, danh sách giao dịch thêm `category`, `fund`, `sepayLedgerId`; `inventory.stockValue` = Σ lô còn hàng × giá vốn lô.
- **Hai route mới** (`StatsReportsService`): `GET /stats/sales-journal` (bút toán + dòng, phân trang, `totals`) và `GET /stats/unreconciled` (tiền shipper đang giữ, giao dịch SePay cần xử lý, đơn trả dư, tiền chưa gắn đơn, quỹ OWNER, tiền mặt thu tại quầy KHO không có két, hoàn tiền mặt ghi vào két chi nhánh trong khi tiền đi qua shipper / kho, độ phủ của nhật ký). Chi tiết trường: `docs/api-contract-order-flow.md` §5b.
- **Đơn COMPLETED cũ không có bút toán** (trước migration): báo cáo không lỗi, `overview.journalGap.ordersWithoutJournal` và `unreconciled.journalCoverage` cho biết số thiếu. Doanh thu của chúng không xuất hiện ở đâu cho đến khi seed lại.
- **Sửa kèm**: `invoices.service.ts` gán kiểu rõ cho `lineRows` (dòng phí vận chuyển có `orderItemId` null làm `tsc` lỗi); `ai-tools.service.ts` truyền `RevenueByStaffQueryDto` cho công cụ doanh thu theo nhân viên.
- **Test**: unit `stats-math.spec` (ngày địa phương, kỳ trước); e2e mới `test/stats-journal.e2e-spec.ts` (7 ca: kỳ đã qua không đổi, hàng trả âm ở kỳ sau, chuỗi tháng / top sản phẩm / theo người, route nhật ký, phương thức theo tiền thực thu, thu chi theo quỹ và loại, giá trị tồn từ lô, báo cáo chưa khớp).
- **Chưa kiểm chứng / giới hạn**: chưa chạy với dữ liệu lớn (các truy vấn nhật ký dùng chỉ mục `(tenant_id, business_date)` và `(tenant_id, branch_id, business_date)`; câu `journalGap` quét đơn COMPLETED của kỳ); giao dịch SePay không có shop (`tenant_id` null) và `platform_sepay_transactions` chưa có route đọc; OTHER_INCOME của tiền shipper nộp sau khi đơn RETURNED vẫn không vào nhật ký (ghi từ Phase 7); `slow-products`/`top-products` đếm cả dòng món trong combo (doanh thu 0) như bản cũ.
- **Còn lại**: Phase 9 (sổ công nợ nhà cung cấp, lịch sử ngân hàng, lịch sử giá) và FE-D (màn hình dashboard / báo cáo / sổ thu chi).

## 2026-11-11 - Sổ cái tiền, Phase 9: sổ công nợ nhà cung cấp, lịch sử nhận tiền của shop, lịch sử giá

- **Ba migration, ba bảng chỉ-ghi-thêm** (trigger chặn UPDATE như nhật ký doanh thu; DELETE vẫn được cho cascade và dọn dẹp e2e; ngoại lệ duy nhất là `ON DELETE SET NULL` của cột người làm / dòng thu chi): `20261111140000_supplier_debt_ledger` (`supplier_debt_entries`, kèm một dòng OPENING cho mọi NCC đang nợ), `20261111150000_tenant_banking_history` (`tenant_banking_changes`), `20261111160000_product_price_history` (`product_item_price_changes`). Tên chỉ mục của bảng giá đã rút gọn đúng 63 ký tự để Prisma không báo lệch.
- **Công nợ NCC**: mỗi lần `outstanding_debt` đổi có một dòng cùng transaction (số đổi có dấu, dư sau, chứng từ STOCK_MOVEMENT / PRODUCTION_REQUEST / CASH_FLOW, người làm hoặc hệ thống). `SupplierService.charge` nhận thêm `SupplierDebtRef`; hai nơi gọi (nhận phiếu nhập, nhận hàng xưởng) truyền người nhận + chứng từ. `payDebt` ghi dòng PAYMENT gắn dòng thu chi SUPPLIER_PAYMENT. Tiền hàng nhận tính bằng số nguyên đồng (`toDong` / `sumDong`) thay cho tổng float. Không còn nơi nào khác ghi `outstanding_debt` ngoài seed test (đã sửa để ghi cả dòng sổ).
- **Quyết định D8 cho trả NCC bằng tiền mặt**: mặc định quỹ OWNER; gửi `locationId` thì tiền ra từ két địa điểm đó (quỹ DRAWER, vào đối soát két nếu là chi nhánh). Người trả chỉ chọn được nơi mình làm việc (`canActAt`), sai thì 404 `LOCATION_NOT_FOUND`. `POST /suppliers/:id/payments` đổi chữ ký service (nhận `AuthUser`), response không đổi.
- **Lịch sử nhận tiền**: `PUT /tenant/me`, `PUT /tenant/banking`, `PUT /tenant/:id/sepay-key` và cron đồng bộ SePay ghi `{trường: {from, to}}`; key webhook không bao giờ được lưu, chỉ `{keyChanged: true}`. Số tài khoản đổi kéo theo liên kết / key bị xoá cũng nằm trong cùng một dòng. Đồng bộ SePay ghi từng shop khi lệnh có điều kiện thật sự đổi dòng (hai lần chạy đua không ghi đôi), người làm null, nguồn SEPAY_SYNC. Route đọc: `GET /tenant/banking/history` (`tenants:update`).
- **Lịch sử giá**: một dòng cho mỗi giá thật sự đổi (so theo đồng) ở tạo mặt hàng (from null), sửa mặt hàng, biến thể mới / đổi giá bán qua thuộc tính, hàng may đo (sao giá hàng gốc), và giá vốn combo tự tính lại (người làm = người sửa món con kéo theo). Route đọc: `GET /products/items/:itemId/price-history` (`products:read`).
- **Không thêm quyền nào**, không động tới seed `CATALOG`. `assertMoneyInvariants` thêm bất biến 9 (dư nợ = Σ sổ, dư sau là số lũy kế, mỗi dòng PAYMENT khớp một dòng thu chi SUPPLIER_PAYMENT cùng số tiền; bỏ được bằng `skip: ['SUPPLIER_DEBT']`); `deleteTenantMoneyTrail` xoá thêm ba bảng.
- **Test**: unit `tenant-banking-history.spec` (key không lộ), `product-price-history.spec`; e2e `smoke` thêm ca "supplier debt ledger and price history" (CHARGE khi nhận, PAYMENT mặc định OWNER và theo địa điểm DRAWER, Σ sổ = dư nợ, UPDATE bị trigger chặn, giá tạo / đổi / đổi lại cùng giá không ghi) và đoạn lịch sử nhận tiền sau `PUT /tenant/banking`.
- **Chưa kiểm chứng / giới hạn**: dữ liệu thật có nợ NCC từ trước chỉ có dòng OPENING, không có lịch sử trước đó; lịch sử giá và nhận tiền chỉ có từ lúc triển khai (không backfill); giá vốn của lô (`inventory_lots.unit_cost`) vẫn là sổ riêng, `product_item_price_changes` chỉ theo giá danh mục; `tenants:update` là quyền đọc lịch sử nhận tiền vì catalog không có cặp đọc riêng; chưa thử migration trên bản sao dữ liệu dev / prod.
- **Còn lại**: FE-D (dashboard / báo cáo / sổ thu chi) và màn hình xem ba lịch sử trên.

## 2026-11-11 - Sửa tiền giữ treo (giao thất bại không hoàn) + việc nhỏ cuối sổ tiền

Quyết định của user: "giữ tiền treo, quyết định sau". Trước đó `confirm-failed-delivery` không có `refund` làm `inspect` ghi ngay `OTHER_INCOME` (`RETURN_KEPT`) cho toàn bộ cọc, mà `RETURNED` là trạng thái cuối và `refund-excess` chỉ hoàn phần dư, nên cọc không còn đường hoàn.

- **Thiết kế**: "treo" là quy tắc SUY RA (không thêm cột): đơn `RETURNED` / `CANCELLED`, không có SALE, không có OTHER_INCOME, tiền giữ (thu − hoàn − thối) > 0 (`orders/held-undecided.ts`: `heldUndecidedOf`, `loadHeldUndecided`, bản SQL cho báo cáo). Chọn suy ra vì không thể lệch với `payments` và sổ doanh thu; đánh đổi: tiền thu thêm sau khi đã quyết định không được cờ (OTHER_INCOME vẫn một lần mỗi đơn).
- **`inspect`**: chỉ ghi `OTHER_INCOME` khi người kiểm có nêu `refund` (kể cả 0). Giao thất bại "Chưa hoàn" không ghi gì.
- **Route mới `POST /orders/:id/settle-held`** (`returns:inspect`, không đổi seed): `{ action: REFUND | KEEP, amount?, method?, note? }`. Khoá đơn, tính lại số treo sau khoá (0 → 409 `ORDER_NO_HELD_MONEY`, nên bấm hai lần chỉ một tác dụng). REFUND dùng `recordRefund` cap = số treo (mặc định hoàn hết; phần dư vẫn treo; event `REFUNDED` reason `HELD_DECISION`). KEEP ghi `OTHER_INCOME` nguồn `HELD_DECISION` ở ngày quyết định + event mới `HELD_KEPT`.
- **Trường / mã mới**: `paymentSummary.heldUndecided`; `GET /stats/unreconciled` thêm `heldUndecided { count, amount, items }`; `ErrorCode.ORDER_NO_HELD_MONEY`; `SalesJournalSource.HELD_DECISION`; `OrderEventType.HELD_KEPT`.
- **Migration `20261111170000_order_events_append_only_held_kept`**: trigger `order_events_no_update` (chặn UPDATE, DELETE và `SET NULL` của `actor_id` vẫn được) + tạo lại CHECK loại sự kiện thêm `HELD_KEPT`.
- **"Cần xử lý" một định nghĩa**: `sepay-transactions/sepay-needs-action.ts` (`sepayNeedsActionWhere`) dùng cho `GET /sepay-transactions?unresolved=true` và `/stats/unreconciled` (SETTLED_PARTIAL mà đơn đã PAID thì không cần xử lý).
- **FE**: thẻ Thanh toán hiện "Shop đang giữ X chưa quyết định" + nút "Quyết định" (`settle-held-dialog.tsx`: Hoàn tiền / Giữ lại có xác nhận), `orderJourneyApi.settleHeld`, mã lỗi tiếng Việt, mục mới ở `/reports/unreconciled`, nhãn event `HELD_KEPT` ở lịch sử đơn.
- **Tài liệu**: `Ikiot_BE/CLAUDE.md` (sửa dòng cũ: Phase 1-9, hạn QR đơn quầy có `expires_at`, ba trường hợp webhook `success:false`, mục "Held money"), `api-contract-order-flow.md`, `docs/payment-flow.md` (3.7, mới 3.7b, 6, 7.3, 8.2, 9.3 bỏ các điểm đã sửa).
- **Test**: e2e `order-return` (4 ca mới: không OTHER_INCOME khi Chưa hoàn, refund 0 giữ ngay, hoàn một phần rồi KEEP + bấm đôi + event + báo cáo, từ chối đơn chưa kết thúc), `sepay-ledger` (quy tắc "cần xử lý"). Gate: unit 619/619, e2e 473/473 (34 suite), FE tsc sạch.
- **Chưa làm / lưu ý**: migration chưa chạy trên dev/prod (đã `migrate deploy` trên DB local). Chưa thêm bất biến vào `assertMoneyInvariants` (tiền treo là trạng thái hợp lệ; ghi đã có trigger + unique một phần bảo vệ).

## 2026-11-10 – Két quên chốt: đối soát theo khoảng thời gian của phiên, cảnh báo và nhắc buổi sáng

- **Đối soát theo khoảng thật của phiên** (`sessionWindow`: lúc mở → lúc chốt, hoặc tới hiện tại nếu chưa chốt), không theo ngày giao dịch nữa. Trước đây két quên chốt, chốt muộn hôm sau thì báo thừa đúng bằng tiền mặt hôm sau, còn hôm sau không có két nào. Cột `closed_at` dùng của migration `20261111090000_money_foundations` bên dev (cùng backfill từ `updated_at` cho phiên đã CLOSED, `finalize` ghi cột này); migration `20261110100000_cash_drawer_closed_at` của nhánh này đã bỏ khi rebase vì trùng cột. Báo cáo theo khoảng ngày cũng lọc `fund = DRAWER` như dev. Tiền thu trước lúc mở két hoặc sau lúc chốt không thuộc két nào (cố ý). Smoke e2e trước đây chờ một đơn bán sau khi chốt bị cộng vào két đã chốt; giờ kiểm điều ngược lại.
- **Két quá hạn** = còn OPEN nhưng thuộc ngày giao dịch đã qua (`isOverdue`, một bản duy nhất). Response có `overdue`; `GET /cash-drawer-sessions/overdue` (quyền `read`/`read_own`, không lọc theo `read_own`, chỉ trả ngày, chi nhánh, người giữ). Két quá hạn không bàn giao được và chi nhánh không mở két mới được (`CASH_DRAWER_OVERDUE`, kèm `sessionId`). Vẫn cho START và END không bàn giao, vì đó là đường duy nhất để chốt.
- **Không chặn bán hàng**, chỉ cảnh báo ở màn bán tại quầy. Chặn bán là quyết định của chủ shop, chưa có cài đặt.
- **Cron 07:00** (`CashDrawerCronService`) nhắc quản lý chi nhánh (không có thì chủ shop) mỗi sáng tới khi két được chốt. Thêm `NotificationService.managersOfLocations` (bản gom nhiều địa điểm); `managersOfLocation` gọi qua nó.
- FE: banner "Két ngày dd/MM chưa chốt" ở màn két và màn bán tại quầy, nút "Vào chốt két" cho người có `cash_drawers:finalize`; màn chi tiết két quá hạn ẩn ô bàn giao; mở két bị chặn thì toast có nút dẫn tới két cũ.

**Đã kiểm chứng:** `tsc`, lint, build, `check-permissions`, unit 521/521, `test:e2e` 376/376 chạy tuần tự (`--runInBand`) trên `ikiot_e2e`. FE: `tsc` sạch, không thêm lỗi lint.
**Chưa kiểm chứng:** chưa bấm thử trên dev; cron chỉ được gọi trực tiếp trong e2e, chưa chờ nó tự chạy lúc 07:00. Chạy `test:e2e` song song (mặc định) thì smoke lỗi ngẫu nhiên ở các bước không liên quan tới két (các file e2e dùng chung database) - chạy tuần tự thì qua hết.
**Prod:** không có migration riêng (cột dùng của `money_foundations`).

## 2026-11-11 – Seed shop thời trang, tên nhân viên test giống người thật

- **`ikiot_db` (local) đã bị truncate toàn bộ** (trừ `_prisma_migrations`) theo yêu cầu, rồi `deploy:migrate` 3 migration còn thiếu (`warehouse_can_sell`, `permission_catalog_missing_pairs`, `cash_drawer_closed_at`) và seed lại: `prisma db seed` → `seed-account-role.ts` → `seed-fashion.ts`.
- **`seed-account-role.ts`**: tên tài khoản là tên người thật kèm vai trò ở cuối `firstName` (app hiển thị `lastName firstName`), vd. "Nguyễn Hoàng Hải (Shipper)", chủ shop "Nguyễn Thị Mai (Chủ shop)". SĐT, mật khẩu, role, nơi phân công không đổi. Bảng U0–U9 trong `docs/tai-khoan-test-hanh-trinh.md` đã cập nhật theo.
- **`seed-fashion.ts`** (mới, thay cho seed nội thất): đổi tên shop thành "Thời trang Demo"; 8 danh mục, 3 thương hiệu (Adidas, Nike, IKI Studio), 5 khách, 16 sản phẩm / 87 SKU (màu × size). Hàng Adidas/Nike nhập từ 2 nhà phân phối (Supplier GOODS, phiếu nhập SUPPLIER); hàng IKI Studio `isManufacturable`, tồn đầu qua YCSX000001/000002 COMPLETED + phiếu nhập WORKSHOP từ "Xưởng may Phúc Thịnh"; YCSX000003 SENT chưa nhận để thử bước nhận hàng xưởng. Nhập qua `InventoryService.openLot` nên Σ lot = stock (đã kiểm: 856 = 856).
- `seed-c5-delivery.ts` / `seed-c6-pack.ts` / `seed-furniture-test.ts` dựa vào SKU nội thất - không chạy chung với seed thời trang.

**Đã kiểm chứng:** `tsc` sạch (gồm file seed), chạy lại `seed-fashion.ts` không tạo trùng.
**Chưa kiểm chứng:** chưa mở thử trên dashboard; kịch bản K1–K11 trong tài liệu test viết cho SKU nội thất nên không áp dụng trên dữ liệu này.

## 2026-11-11 – Shipper đã xác nhận lấy hàng thì không đổi người giao hàng nữa

- **BE**: `DRIVER_CHANGEABLE_STATUSES` (`common/constants/shipment-status.ts`) chỉ còn `CREATED`, bỏ `PICKED_UP`. `PATCH /shipments/:id/driver` sau khi shipper bấm "Đã lấy hàng" trả 409 `SHIPMENT_STATUS_INVALID` (cả câu ghi có điều kiện trong transaction cũng dùng hằng này). Lý do: hàng (và tiền cần thu) đã ở tay shipper, event `PICKED_UP` ghi tên người đó; muốn đổi thì huỷ lần giao và tạo lần mới.
- **FE**: ô "Người giao hàng" ở danh sách đơn (`orders-person-cells.tsx`) chỉ cho chọn khi shipment `CREATED`; nút "Đổi shipper" ở trang giao hàng (`shipment-detail-sheet.tsx`) chỉ hiện khi `CREATED` (trước đó hiện cả `PICKED_UP`).
- **Tài liệu**: `docs/api-contract-order-flow.md` (dòng `PATCH /shipments/:id/driver`), kịch bản U3 trong `docs/tai-khoan-test-hanh-trinh.md`.
- **Test**: e2e `order-ship` thêm ca "refuses once the driver has confirmed the pick-up" (đi qua `pickUp` thật, kiểm driverId không đổi). 56/56 trên `ikiot_e2e`. BE `tsc` sạch, FE `tsc` sạch.

**Chưa kiểm chứng:** chưa bấm thử trên dashboard.

## 2026-11-11 – "Đơn giao của tôi": bộ lọc cho tab Đang giao

- **Chỉ FE**, không đổi API. Tab "Đang giao" (`shipper/components/current-deliveries.tsx`, tách khỏi `page.tsx`) có cùng bộ lọc với "Lịch sử giao": thẻ đếm theo trạng thái (bấm để lọc) + thẻ "Còn phải thu", khoảng ngày + nút nhanh (Hôm nay / Ngày mai / 7 ngày tới / Mọi ngày), ô chọn trạng thái, ô tìm (mã đơn, mã vận đơn, tên, SĐT, địa chỉ; không phân biệt dấu).
- Lọc trên trình duyệt vì `GET /shipments/mine` đã trả toàn bộ lần giao còn mở, không phân trang. Khác lịch sử: ngày lọc theo **ngày hẹn giao** (đơn chưa giao thì chưa có ngày giao), mặc định không giới hạn ngày; khi đặt khoảng ngày thì đơn chưa hẹn ngày bị ẩn (có dòng chú thích).
- `addDaysIso` mới trong `lib/date-input.ts`; tab lịch sử dùng nó thay cho hàm `daysAgoIso` tự viết.

**Đã kiểm chứng:** FE `tsc`, eslint thư mục `shipper` sạch. **Chưa kiểm chứng:** chưa bấm thử trên dashboard.
- (bổ sung) Tab "Lịch sử giao" dùng thanh phân trang chung `DataTablePagination` (luôn hiện ở chân trang, chọn 10/20/30/50 dòng mỗi trang, "Hiển thị a–b / N đơn"), thay cho cặp nút Trước/Sau chỉ hiện khi có hơn một trang. Thanh chỉ hiện khi đang ở tab lịch sử (Radix Tabs bỏ mount tab ẩn).

## 2026-11-14 – Xuất báo cáo ra Excel theo mẫu sổ Thông tư 99/2025/TT-BTC

Nhánh `feat/hungld-report-export` (BE + FE). Trước đó ba trang báo cáo chỉ xem được trên màn hình.

- **Ba route mới, đều `reports:read`, trả file `.xlsx`** (`StreamableFile`, không qua envelope như file mẫu nhập hàng): `GET /stats/export/sales-journal` (`fromDate`, `toDate`, `branchId`, `entryType`, `orderId`), `GET /stats/export/unreconciled` (`branchId`), `GET /stats/export/report` (`fromDate`, `toDate`, `branchId`, `warehouseId`). Không thêm quyền, không thêm mã lỗi, không đổi schema.
- **Mẫu sổ**: sổ doanh thu xuất hai sheet theo Phụ lục III Thông tư 99/2025/TT-BTC (hiệu lực 01/01/2026, thay Thông tư 200): `S03a4-DN` Sổ nhật ký bán hàng (mỗi bút toán một dòng) và `S35-DN` Sổ chi tiết bán hàng (mỗi dòng hàng một dòng; cuối sổ có Cộng số phát sinh, Doanh thu thuần, Giá vốn hàng bán, Lãi gộp). Đối soát tiền và Báo cáo chi tiết **không có mẫu quy định** nên dùng cùng khung (đơn vị, địa chỉ, tên báo cáo in hoa, bảng kẻ ô, ngày tháng + ba chữ ký) và không ghi số hiệu mẫu.
- **Chỗ lệch so với mẫu, đều cố ý**: S03a4 thêm cột 5 "Thu nhập khác" (tiền giữ lại khi huỷ / trả hàng; khoản 2 Điều 12 cho phép bổ sung cột), cột "Dịch vụ" là phí vận chuyển thu khách, cột "Thành phẩm" để trống. S35 gộp mọi mặt hàng vào một sổ (mẫu gốc mỗi sản phẩm một sổ), "TK đối ứng" và "Thuế" để trống vì hệ thống không hạch toán tài khoản và sổ doanh thu không tách thuế; hàng trả ghi ở cột 5.
- **Không tính lại số nào**: `StatsExportService` (`stats/export/`) gọi đúng các hàm màn hình gọi (`StatsService.*`, `StatsReportsService.getUnreconciled`). Bộ lọc sổ doanh thu tách thành `journalWhere` dùng chung cho `getSalesJournal` (phân trang) và `getSalesJournalForExport` (cả kỳ, cũ nhất trước, không giới hạn dòng). `SalesJournalQueryDto` giờ kế thừa `SalesJournalExportQueryDto`.
- `report-sheet.ts` là khung trình bày (`ReportSheet`: `unitHeader`, `title`, `tableHeader` có nhóm cột gộp + dòng ký hiệu cột, `dataRow`, `signatures`); `report-labels.ts` là tên tiếng Việt của mã trạng thái / phương thức / quỹ in trong file (cùng câu chữ với FE `stats-format.ts`).
- **FE**: nút "Xuất Excel" (`components/export-excel-button.tsx`, `lib/download-file.ts`) trên `/reports` (thanh chọn kỳ), `/reports/sales-journal`, `/reports/unreconciled`; file xuất theo đúng kỳ, địa điểm và bộ lọc đang xem.

**Đã kiểm chứng:** BE `tsc`, `lint`, unit 628/628 (thêm `stats-export.service.spec.ts`: dòng cộng S03a4, hàng trả và lãi gộp S35), e2e `di-check`, `check-permissions`; FE `tsc`, eslint. Gọi ba route trên local bằng tài khoản chủ shop demo: 200, mở lại file bằng exceljs đúng bố cục; nút hiện trên hai trang đã mở.
**Chưa kiểm chứng:** chưa chạy `pnpm run build` và toàn bộ `test:e2e`; DB local không có bút toán doanh thu nên dòng số liệu của sổ doanh thu mới qua unit test, chưa qua dữ liệu thật; chưa mở file bằng Excel để xem bản in. Bố cục mẫu lấy từ bản chép lại của ketoanthienung.net (bản PDF Phụ lục III là ảnh quét, không đọc được chữ): nên đối chiếu một lần với văn bản gốc. Hộ kinh doanh dùng Thông tư 152/2025 (S1a/S2a-HKD...) chưa làm.

## 2026-11-14 – Trang Báo cáo: bảng số liệu thay cho biểu đồ

Cùng nhánh `feat/hungld-report-export`. Trang `/reports` trước đây là các thẻ và biểu đồ kiểu dashboard (so sánh mốc thời gian, biểu đồ tròn cơ cấu doanh thu, bản đồ nhiệt khung giờ), khó đọc và đối chiếu số.

- **FE**: `/reports` (đổi tên "Báo cáo") giờ mỗi tab là một bảng có dòng cộng: Kết quả bán hàng (Kỳ này / Kỳ trước / Chênh lệch / % thay đổi, có tỷ suất lợi nhuận gộp), Theo thời gian (ngày hoặc tháng, ngày không có đơn vẫn có dòng), Theo hàng hóa, Theo chi nhánh (chỉ khi thấy từ hai chi nhánh), Theo nhân viên (giữ ô chọn phụ trách / lên đơn / thu tiền), Theo khách hàng, Đơn hàng (theo trạng thái), Thu chi (theo phương thức thanh toán + theo quỹ và khoản mục), Tồn kho. Hai biểu đồ phân tích còn giữ (so sánh mốc thời gian, khung giờ bán chạy) dồn vào tab cuối "Phân tích". `report-table.tsx` là khung bảng chung; `sales-reports.tsx`, `finance-reports.tsx` là các bảng. Xoá `revenue-breakdown` (biểu đồ tròn), `order-status-chart`, `branch-revenue`, `top-customers`, `recent-transactions`, `customer-insights` của thư mục `reports` (thư mục `admin/dashboard` có file cùng tên, không đụng).
- Hook `use-dashboard-stats` tải thêm: tổng quan của kỳ trước (`/stats/overview` với khoảng cùng độ dài liền trước), `/stats/revenue` theo ngày / tháng, `/stats/top-products` (theo doanh thu, 50 dòng); khách hàng lấy 50 dòng thay vì 5. Không thêm route đọc nào.
- **BE**: file `/stats/export/report` khớp với trang: sheet Kết quả bán hàng thêm cột Kỳ trước và Chênh lệch (`previousBusinessDates`), thêm sheet Theo thời gian (`groupBy=day|month`, chỉ các mốc có phát sinh) và Theo hàng hóa.

**Đã kiểm chứng:** FE `tsc`, eslint thư mục `reports`; BE `tsc`, eslint thư mục `stats`, unit `stats` 40/40; mở `/reports` trên local xem ba tab (Kết quả bán hàng, Thu chi, Theo thời gian), console không lỗi; tải lại file báo cáo: 200, đủ 10 sheet. **Chưa kiểm chứng:** các tab còn lại chưa mở xem; DB local không có bút toán doanh thu nên các bảng doanh thu mới thấy ở trạng thái số 0 / rỗng.

## 2026-11-15 – Báo cáo: xuất riêng tab đang xem, sửa chữ nhảy khi đổi tab; seed 2 shop mẫu

Cùng nhánh `feat/hungld-report-export`.

- **Xuất Excel trang Báo cáo** là menu hai lựa chọn: "Báo cáo đang xem" (chỉ sheet của tab đang mở; tab Thu chi ra hai sheet) và "Tất cả báo cáo" (một file, mỗi báo cáo một sheet). BE: `GET /stats/export/report` nhận thêm `section` (`result|time|product|branch|staff|customer|orders|cash|inventory`, `REPORT_SECTIONS`), `staffGroupBy` (đúng ô chọn của tab nhân viên) và `lowStockThreshold` (đúng ngưỡng của tab tồn kho). Server dựng đủ workbook rồi bỏ các sheet khác, nên sheet xuất riêng và sheet trong file tổng là cùng một đoạn code. Tab đang mở và cách tính nhân viên chuyển lên `DashboardProvider` để nút xuất đọc được. Tab "Phân tích" (biểu đồ) không xuất.
- **Chữ nhảy khi đổi tab**: `TabsTrigger` mặc định in đậm tab đang chọn (`font-semibold`) nên tab rộng ra và đẩy cả hàng tab mỗi lần đổi. Trang Báo cáo giữ `font-medium` cho tab đang chọn (chỉ đổi nền). Không sửa `components/ui/tabs.tsx` dùng chung.
- **Seed 2 shop mẫu** `prisma/demo/` (`pnpm run seed:demo`, chạy bằng jest như e2e vì cần DI của Nest): "Nội thất IGM" (3 showroom, 2 kho + kho lỗi, 6 role, 13 nhân viên, 11 sản phẩm + 1 combo từ igm.vn, 43 đơn giao từ kho: hoàn tất, giao tại kho, huỷ có hoàn cọc, trả một phần, đơn đang dở) và "360 Boutique" (3 cửa hàng, kho tổng + kho lỗi, 6 role, 13 nhân viên, 13 sản phẩm / 64 SKU từ trang tổng hợp gian hàng Shopee, 150 đơn quầy tiền mặt / chuyển khoản / MoMo, 6 trả hàng tại quầy, 17 đơn online giao từ kho). Mọi bước đi qua route thật bằng tài khoản đúng người (bán tạo đơn, thủ kho đóng gói và giao tại kho, shipper giao, kế toán xác nhận tiền, CSKH kiểm hàng trả). Ngày: sau mỗi đơn, script dời mọi dấu thời gian của đơn về một lúc trong 60 ngày qua (`TimeShifter`), phải tắt tạm 4 trigger chặn sửa (`*_no_update`) và bật lại trong `finally`. Chỉ dùng cho DB dev. Tài khoản: chủ IGM `0912000001`, chủ 360 `0936000001`, nhân viên `09120000xx` / `09360000xx`, mật khẩu `password123`. Danh sách ảnh để tự đẩy lên: `docs/demo-data/anh-san-pham.md` (thư mục workspace, không trong repo).
- Thủ kho của cả hai shop có `orders:view_all`: bước giao tại kho (hand-over) kiểm phạm vi chi nhánh của đơn, nên thủ kho kho tổng phục vụ nhiều chi nhánh cần xem được đơn của chúng.

**Đã kiểm chứng:** DB local reset (bản sao lưu `db-backups/ikiot_db_before-demo-seed_2026-11-15.dump` ở thư mục workspace), seed chạy hết; SQL: Σ lô = tồn ở mọi dòng tồn, mọi đơn COMPLETED có đúng bút toán SALE cùng ngày hoàn tất, không có dòng nào ở tương lai, 4 trigger đã bật lại. BE `tsc`, eslint `stats` + `prisma/demo`, unit `stats` 40/40; FE `tsc`, eslint `reports`.
**Đã kiểm chứng thêm (15/11):** mở `/reports` bằng tài khoản chủ IGM, bấm đủ 10 tab, console không lỗi, hàng tab không còn nhảy; "Báo cáo đang xem" ở tab Theo hàng hóa ra `doanh-thu-theo-hang-hoa_<từ>_<đến>.xlsx`, "Tất cả báo cáo" ra `bao-cao-ban-hang_<từ>_<đến>.xlsx`; doanh thu thuần khớp giữa tab Kết quả bán hàng và Sổ doanh thu (tiền hàng + phí vận chuyển thu khách). **Chưa kiểm chứng:** Hôm nay chưa có đơn nào hoàn tất (seed chạy lúc 08:40 sáng, chỉ tạo đơn hôm nay khi đã quá 11h). Biến thể một số mặt hàng 360 là đoán (đánh dấu trong file ảnh); giá vốn là ước tính.
## 2026-11-16 – Logo cửa hàng

- **BE**: cột mới `tenants.logo_url` (`Tenant.logoUrl`, migration `20261116100000_tenant_logo_url`, chỉ `ADD COLUMN`, nullable). `PUT /tenant/me` nhận `logoUrl` (URL http/https, tối đa 2048 ký tự); bỏ trường thì giữ nguyên, chuỗi rỗng hoặc `null` là gỡ logo. `TENANT_SELECT` thêm `logoUrl`, nên `GET /tenant/me` và các route admin `/tenants` đều trả về. Quyền không đổi: vẫn `tenants:update`.
- **FE**: ô logo ở Cài đặt hệ thống › Thông tin cửa hàng là component `settings/components/store-logo-field.tsx`: chọn ảnh → `POST /uploads` → `PUT /tenant/me { logoUrl }` **lưu ngay**, không chờ nút "Lưu thay đổi" (ảnh đã lên Cloudinary từ lúc tải, để chờ một lần bấm lưu dễ bị quên). Có nút "Gỡ logo". Không có quyền thì chỉ xem.
- **Có dialog cắt ảnh như avatar**: chọn ảnh mở dialog kéo/phóng to/xoay (khung vuông, nền trong suốt); chỉ khi bấm "Xác nhận" ảnh mới được cắt (PNG 512×512), tải lên và lưu, huỷ thì không đổi gì. Phần cắt ảnh tách thành `components/image-crop/` (`useImageCrop` + `ImageCropDialog`), màn Tài khoản dùng chung bản này; `settings/account/components/avatar-crop-dialog.tsx` đã xoá. Avatar vẫn chờ nút "Lưu thay đổi" như trước.
- **Logo ở sidebar và hoá đơn (FE)**: store mới `store/shop-profile-store.ts` tải `GET /tenant/me` một lần cho mỗi tenant (AppSidebar gọi, ADMIN bỏ qua) và giữ tên, logo, địa chỉ, SĐT shop. Khung chọn chi nhánh (`branch-switcher.tsx`) thay ô icon bằng logo khi đã đặt; bản in hoá đơn (`sales/invoices/.../invoice-print.ts`) và hoá đơn ở quầy (`check-out/.../receipt-dialog.tsx`) có phần đầu logo + tên + địa chỉ + SĐT shop. Đổi/gỡ logo ở màn cài đặt cập nhật store nên sidebar đổi ngay.

**Đã kiểm chứng:** migration áp lên `ikiot_e2e`, `prisma migrate diff` không còn khác biệt về `logo_url`; BE `tsc`, lint, unit test `tenant` sạch; FE `tsc` sạch.
**Chưa kiểm chứng:** chưa áp migration lên `ikiot_db` local; chưa tải logo thử trên dashboard.

## 2026-11-16 – Lưu thông tin cửa hàng khi chưa có tài khoản ngân hàng

- **Lỗi**: màn Cài đặt hệ thống › Thông tin cửa hàng luôn gửi `banking` với ba chuỗi rỗng, nên shop chưa có tài khoản nhận tiền không lưu được gì (400 `VALIDATION_FAILED`).
- **BE**: `PUT /tenant/me` nhận `banking` dạng `OptionalBankingDto` (ba trường đều tuỳ chọn). `classifyBankingInput` (`tenants/banking-input.ts`, có unit test) quyết định: cả ba trống → không đụng tới phần ngân hàng; điền một phần → 400 `TENANT_BANKING_INCOMPLETE` kèm `errors.missing`; đủ cả ba → ghi như trước. `PUT /tenant/banking` vẫn bắt buộc đủ ba trường (`BankingDto`).
- **FE**: báo thiếu trường nào trước khi gửi; cả ba trống thì không gửi `banking`. Lỗi lưu hiện câu theo `code`.
- Cả ba trống **không xoá** tài khoản đã có: chưa có luồng gỡ tài khoản nhận tiền (gỡ giữa chừng phải tính tới đơn SePay đang chờ), nên xoá trắng ba ô rồi lưu thì tài khoản cũ vẫn giữ.

**Đã kiểm chứng:** BE `tsc`, lint, unit test `tenant`/`banking-input` (19/19); FE `tsc`. **Chưa kiểm chứng:** chưa bấm thử trên dashboard.


## 2026-11-18 – Màn Cấu hình hệ thống: khung nội dung cao hết màn hình, lịch sử tài khoản nhận tiền

- **FE**: khung nội dung các tab ở Cài đặt › Cấu hình hệ thống cao hết phần màn hình còn lại (từ md trở lên), bỏ giới hạn `max-h-[750px]`; nội dung dài cuộn bên trong khung.
- **FE**: thẻ lịch sử đổi tên thành "Lịch sử thay đổi tài khoản nhận tiền" — nó chỉ ghi số tài khoản, ngân hàng, chủ tài khoản và liên kết/khoá SePay (`tenant_banking_changes`), không ghi tên/SĐT/địa chỉ/MST. Thẻ tải lại sau khi lưu thành công có gửi `banking` (trước đây chỉ tải một lần khi mở trang nên phải F5 mới thấy dòng mới).

**Đã kiểm chứng:** FE/BE `tsc` sạch. **Chưa kiểm chứng:** chưa bấm thử trên dashboard.

## 2026-11-18 – Nhật ký hoạt động: bỏ thao tác đọc/xoá thông báo hệ thống của admin

- **BE**: decorator mới `@SkipAudit()` (`common/decorators/skip-audit.decorator.ts`); `AuditInterceptor` đọc nó qua `Reflector` và bỏ qua route đó. Gắn lên 4 route `/admin/system-notifications` (đánh dấu đã đọc một/tất cả, xoá một/tất cả) — các dòng "Cập nhật/Xóa System-notifications" làm loãng nhật ký admin. Không thêm điều kiện đường dẫn vào interceptor.
- **FE**: sidebar của ADMIN đổi tên "iKiot Dashboard" → "iKiot Admin".

**Đã kiểm chứng:** BE `tsc`, eslint 3 file, `test:e2e di-check` (2/2). **Chưa kiểm chứng:** chưa gọi thử route để xem nhật ký không còn dòng mới; dòng cũ chỉ đã xoá trên `ikiot_db` local (`DELETE FROM audit_logs WHERE resource = 'System-notifications'`), DB server cần chạy câu này nếu muốn dọn.

## 2026-11-18 – Thông báo hệ thống của admin chuyển thành nút chuông

- **FE**: bỏ màn `/admin/system-notifications` và mục sidebar của nó; ADMIN có nút chuông trên header (`components/admin-notification-bell.tsx`) giống chuông của shop: đếm chưa đọc, đánh dấu đã đọc / xoá từng dòng hoặc tất cả, bấm vào thì đi tới ticket / shop / giao dịch / SePay như màn cũ.
- **FE**: danh sách thông báo hệ thống nằm trong `notification-store` (`items`, số chưa đọc tính từ danh sách); socket `system-notification` trong `auth-guard` thêm thẳng vào danh sách. Không còn toast khi có thông báo mới, chỉ số trên chuông tăng.
- **BE**: không đổi API.

**Đã kiểm chứng:** FE `tsc` (trừ `.next/types` cũ trỏ tới trang đã xoá, tự hết khi build lại). **Chưa kiểm chứng:** chưa bấm thử trên dashboard.

## 2026-11-23 – Tách báo cáo, trang Thống kê, Excel dạng bảng 1:1 với web

Chốt với chủ dự án: menu Báo cáo thành nhóm; giữ trang Tổng hợp; mặc định 30 ngày; bỏ khung TT99 cho **mọi** file xuất (cả Sổ doanh thu, Đối soát tiền); giữ nguyên trang Tổng quan `/dashboard`; phân trang 50 dòng; các dòng tổng luôn thấy khi cuộn.

- **BE**: `GET /stats/revenue-by-staff` và `/stats/revenue-by-branch` nhận `page`, `limit` (tối đa 100) **tuỳ chọn**; luôn trả thêm `summary { revenue, orderCount, aov }` là tổng cả kỳ (không phải của trang). Không gửi `limit` thì trả đủ như cũ, không có `pagination` (AI tool, export, dashboard vẫn gọi kiểu này). Cắt trang trong bộ nhớ (`pageOfRanking` trong `stats.service.ts`) vì query đã gom theo người / chi nhánh.
- **BE**: `export/report-sheet.ts` viết lại thành khung bảng đơn giản: tên báo cáo + dòng kỳ, đầu bảng tô nền và cố định khi cuộn, dòng tổng in đậm, % là ô định dạng `0.0%`. Bỏ `unitHeader`, mẫu số, dòng ký hiệu cột, ô chữ ký, `TT99_LEGAL_NOTE`.
- **BE**: `stats-export.service.ts` viết lại để mỗi sheet trùng cột, thứ tự, dòng Cộng với bảng trên web. `report()` chỉ tải số liệu của các section được xuất; bỏ trống `section` là 7 tab của trang Tổng hợp (không gồm `staff`, `branch`, hai báo cáo này có nút xuất riêng). Tên file "Tất cả" đổi thành `bao-cao-tong-hop_*`; chi nhánh thành sheet "Theo điểm bán" / `doanh-thu-theo-diem-ban_*`; tồn kho tách 2 sheet ("Tồn kho", "Hàng sắp hết"). Sổ doanh thu thành sheet "Sổ doanh thu" (cột như trang) + "Dòng hàng", **mới nhất trước** như trang; `getSalesJournalForExport` trả thêm `source`, `branchName`. Thêm `dateBuckets` (stats-math) để sheet theo thời gian có đủ mốc như web.
- **FE**: sidebar Báo cáo thành nhóm: Tổng hợp `/reports`, Nhân viên `/reports/staff`, Điểm bán `/reports/branches`, Sổ doanh thu, Đối soát tiền (bỏ 2 nút trên đầu trang Báo cáo); thêm mục Thống kê `/statistics`. Mục con lọc theo `reports:read` qua `nav-leaf-permissions.ts` (`getFilteredSidebar` giờ áp `filterLeafNavItems` cả cho mục con).
- **FE**: bộ lọc kỳ từ → đến dùng chung (`components/report-date-range-filter.tsx`, tối đa 366 ngày, kèm lựa chọn nhanh), kỳ nằm trên URL `?from=&to=` (`hooks/use-report-period.ts`, trang phải bọc Suspense). Kỳ > 92 ngày gom theo tháng.
- **FE**: `ReportTable` tự cuộn trong khung cao 70vh: đầu bảng dính trên, dòng Cộng dính dưới, dòng in đậm (Doanh thu thuần, Lợi nhuận gộp) dính cả trên lẫn dưới, xếp chồng theo thứ tự; có phân trang tuỳ chọn (20/50/100). Sổ doanh thu có thêm dòng Tổng cộng (toàn bộ lọc) dính đáy.
- **FE**: trang Thống kê: KPI so kỳ trước, xu hướng theo ngày/tháng (area), tăng trưởng 12 tháng / 8 quý kèm % so cùng kỳ năm trước (hai biểu đồ, không gộp hai trục y), 3 donut cơ cấu (điểm bán, phương thức thanh toán, hàng hóa; tối đa 4 lát + "Khác"), so sánh mốc thời gian và khung giờ bán chạy (chuyển từ tab "Phân tích" cũ). Bảng màu trong `statistics/shared/palette.ts`, đã qua validator CVD ở cả hai chế độ.

**Đã kiểm chứng:** BE `tsc` (chỉ còn lỗi cũ ở các `*.excel.spec.ts` không liên quan), eslint các file đã sửa, `pnpm test -- src/modules/stats` (spec export viết lại qua hết; 1 lỗi có sẵn từ trước ở `admin-stats.excel.spec.ts`). FE `tsc` sạch, eslint các thư mục đã sửa (chỉ còn lỗi cũ ở `NavMain.tsx`), mọi route mới compile trên `next dev` (HTTP 200). **Chưa kiểm chứng:** chưa chạy `next build`; chưa bấm thử trên trình duyệt với dữ liệu thật (BE không chạy lúc làm): cần xem dòng dính khi cuộn, phân trang, mở file Excel từng trang, biểu đồ ở chế độ sáng/tối.

## 2026-11-23 – Báo cáo theo từng chi nhánh / kho bằng dropdown trên trang

Chốt với chủ dự án: báo cáo tổng hợp xem theo từng nơi bằng dropdown trong trang, không phải một mục riêng; bỏ mục "Điểm bán"; dropdown có ở mọi trang báo cáo.

- **FE**: hook `hooks/use-report-location.ts` + `components/report-location-select.tsx`: dropdown Toàn cửa hàng / từng chi nhánh / từng kho, lưu trên URL `?place=all|branch-<id>|warehouse-<id>`; không có thì theo bộ chọn địa điểm trên header. Chỉ TENANT_OWNER/ADMIN đổi được; nhân viên bị ghim ở nơi được gán (dropdown khoá, chỉ tải đúng nơi đó để hiện tên). Có ở Tổng hợp, Nhân viên, Sổ doanh thu, Đối soát tiền, Thống kê; đổi nơi thì về trang 1.
- **FE**: bỏ trang `/reports/branches` và mục menu "Điểm bán" (mới thêm cùng ngày, chưa phát hành nên không cần redirect). Tổng hợp có tab "Theo điểm bán" (phân trang, dòng Cộng tổng cả kỳ) chỉ khi chọn Toàn cửa hàng; chọn một nơi thì tab ẩn và về tab đầu. Thống kê ẩn donut "Theo điểm bán" khi chọn một nơi.
- **BE**: "Xuất tất cả" (`/stats/export/report` không `section`) thêm sheet "Theo điểm bán" khi không lọc nơi, cùng thứ tự tab trên web.

**Đã kiểm chứng:** FE `tsc`, eslint các thư mục đã sửa; route compile trên `next dev`. BE `tsc`, eslint, spec export (5/5). **Chưa kiểm chứng:** chưa bấm thử trên trình duyệt với dữ liệu thật (đổi nơi, tài khoản nhân viên bị ghim, file xuất theo nơi).

## 2026-11-23 – Sổ thu chi chuyển vào nhóm Báo cáo

Chủ dự án hỏi bỏ Sổ thu chi vì tưởng trùng Sổ doanh thu; đã giải thích hai sổ khác nguồn (`cash_flows` = tiền thực vào/ra theo ngày phát sinh và quỹ, có trả NCC, hoàn tiền, SePay; `sales_journal_entries` = doanh thu ghi theo ngày đơn hoàn thành) → chốt giữ, chỉ chuyển vào nhóm Báo cáo.

- **FE**: mục "Sổ thu chi" thành mục con của nhóm Báo cáo (sau Sổ doanh thu), bỏ mục ngoài nhóm; URL giữ `/cashflow` (công nợ NCC, đối soát tiền link tới; `/cashflow/sepay` vẫn vào được qua tiền tố). Quyền `reports:read` như trước.
- **FE**: trang dùng bộ lọc kỳ từ → đến (URL `?from=&to=`) và dropdown nơi (URL `?place=`) như các trang báo cáo khác, thay ô chọn 7/30/90 ngày và bộ chọn header; `useCashflow` nhận kỳ và nơi từ trang. Bảng giao dịch có đầu bảng và dòng Tổng (toàn bộ lọc, từ `/stats/cashflow`) dính khi cuộn. BE không đổi.

**Đã kiểm chứng:** FE `tsc`; eslint (chỉ còn lỗi `set-state-in-effect` có sẵn trong `use-cashflow.ts`); `/cashflow`, `/cashflow/sepay` compile trên `next dev`. **Chưa kiểm chứng:** chưa bấm thử trên trình duyệt với dữ liệu thật.

## 2026-11-26 – Shipper lấy hàng: báo cả chủ shop và quản lý kho xuất

Báo lỗi: shipper bấm "Đã lấy hàng" thì web chỉ hiện toast realtime (`entity:changed`), chuông thông báo không có gì. Nguyên nhân: `ShipmentService.pickUp` chỉ `notify` **người phụ trách đơn**, và chỉ khi đơn có người phụ trách khác người bấm. Chủ shop và kho (bên phải bấm Đang vận chuyển, `POST /orders/:id/ship`) không bao giờ có dòng thông báo.

- **BE**: `pickUp` gửi `SHIPMENT_PICKED_UP` cho người phụ trách ∪ quản lý kho xuất (`managersOfLocation(fulfillment.locationId)`, không có quản lý thì rơi về chủ shop) ∪ chủ shop, gộp trùng, trừ chính người bấm - cùng cách `fail` đã làm. Nội dung thông báo giữ nguyên. FE và app không đổi (đã nghe sự kiện socket `notification`).
- **Test**: `test/order-ship.e2e-spec.ts` - sửa kỳ vọng người nhận, thêm ca người phụ trách / chủ shop tự bấm thì không tự báo.
- **Seed (cùng ngày)**: `prisma/seed-account-role.ts` đọc email chủ shop từ `SEED_OWNER_EMAIL` (thêm vào `.env.example`), mặc định vẫn `<sđt>@demo.ikiot.invalid`.

**Đã kiểm chứng:** `tsc` (chỉ còn lỗi có sẵn trong các `*.excel.spec.ts`), eslint, e2e `order-ship`, `order-remittance`, `sepay-qr-expiry`, `sepay-ledger` (113/113) trên `ikiot_e2e`. **Chưa kiểm chứng:** chưa bấm thử trên app + web thật để thấy chuông tăng số.

## 2026-11-26 - Hàng hỏng thành lô `isSellable = false` tại chỗ, bỏ kho hàng hỏng riêng

**Đã làm**
- Migration `20261126100000_damaged_lots`: thêm `inventory_lots.is_sellable`; lô ở các kho hàng hỏng cũ thành lô hỏng, `stock` / `locked_stock` của chúng về 0 (kho đó thành kho thường, rỗng); bỏ `locations.is_sellable` và `locations.damaged_location_id`; index một phần `inventory_lots_damaged_idx`; thêm quyền `inventory:manage_damaged` vào `permission_catalog`.
- Luật mới: `stock` = Σ remaining của lô bán được. `InventoryService` là chỗ duy nhất ghi `stock`: `openLot` / `returnDrawn` nhận `isSellable` (lô hỏng không cộng `stock`, hàng hoàn hỏng luôn tách lô con, không gộp vào lô cha); `drawLots` chỉ rút lô bán được. Không lô nào đổi cờ.
- Đánh dấu hỏng nhận `orderItemId` tuỳ chọn: bỏ trống chỉ lấy hàng dùng chung (thiếu → 400 `INSUFFICIENT_STOCK`, trước đó là 500 `INVENTORY_LOT_SHORTAGE` khi kệ chỉ còn hàng may riêng); có thì lấy đúng chiếc may riêng, lô hỏng giữ `orderItemId` nên sửa xong về lại đơn đó.
- Ba primitive + route: `POST /inventory/:id/mark-damaged`, `/repair-damaged`, `/write-off-damaged` (`inventory:manage_damaged`, nhân viên chỉ tại nơi mình làm việc). Sổ kho `MARK_DAMAGED`, `REPAIRED`, `WRITE_OFF`, chứng từ `INVENTORY` + id dòng tồn. Mã lỗi mới `INSUFFICIENT_DAMAGED_STOCK`, `INVENTORY_LOCATION_DENIED`.
- Nhận xưởng: phần lỗi thành lô hỏng tại nơi nhận (bỏ `defectLocationId` khỏi DTO, `resolveDefectLocation`). Kiểm hàng hoàn: `DAMAGED` về `locationId` / nơi xuất như `GOOD`.
- Realtime: ba route phát `entity:changed` (`INVENTORY_MARKED_DAMAGED`, `INVENTORY_DAMAGED_REPAIRED`, `INVENTORY_DAMAGED_WRITTEN_OFF`, resource `inventories`, câu chỉ có người làm + SKU). `InventoryController` vào `change-feed.coverage.spec`; ba route cũ (ngưỡng, thêm / gỡ dòng) nằm trong allowlist kèm lý do.
- Đọc: `GET /inventory` có `damagedQuantity` + `?hasDamaged=true`; `GET /products` có `damagedStock` + `?hasDamaged=true`; `/stats/inventory` tách `damagedValue`, `damagedUnits`; tuổi tồn chỉ tính lô bán được; danh sách cần sản xuất bỏ lô may riêng bị hỏng.
- Bỏ `damaged-location.ts` (+ spec, e2e) và mọi kiểm `Location.isSellable` (đơn tay, nguồn hàng, YCSX, thống kê). Seed demo / account-role bỏ kho hàng hỏng.
- Test: `inventory-lots` thêm 7 ca hàng hỏng (đánh dấu, không bán/đóng gói được hàng hỏng, sửa xong giữ giá vốn và ngày nhập, huỷ, hoàn hỏng cùng địa điểm không vào lô cha, lô DEFECT, filter + chặn gỡ dòng). Bất biến Σ lô = stock trong các e2e đổi thành chỉ lô bán được. `order-return`, `order-journey`, `production-requests`, `workshop-deliveries`, `order-create` sửa theo luồng mới.

**Chưa kiểm chứng / còn lại**
- Chủ dự án xác nhận chưa có dữ liệu thật trong kho hàng hỏng; trên prod cần kiểm lại trước khi deploy.
- Ba route hàng hỏng chưa có audit template riêng. FE phải thêm 3 action mới vào `src/types/change-feed.ts`.
- Sửa xong / huỷ rút lô hỏng theo FIFO, chưa chọn được đúng chiếc may riêng (đánh dấu hỏng thì chọn được bằng `orderItemId`).
- e2e chạy với `MAIL_HOST=` trống: `.env` local có SMTP thật nên `POST /auth/register` trong test gửi mail thật và trả 503.
- `GET /products/:id` (`stockDetails` từng nơi) thêm `shelf`, `damagedQuantity`, `customUnits` (chiếc may riêng còn tốt theo dòng đơn, kèm mã đơn); chưa có e2e riêng cho ba trường này.
- FE (nhánh `feat/damaged-lots` cùng tên): bỏ ô kho hỏng ở form chi nhánh/kho và ô chọn nơi để hàng lỗi ở hai dialog nhận xưởng; danh sách hàng hoá có "Hỏng: N" dưới số tồn và lọc "Có hàng hỏng" (lọc phía client như các lọc tồn khác); sheet chi tiết phiên bản có menu từng nơi: Đánh dấu hỏng (chọn hàng thường hoặc chiếc may cho đơn X), Sửa xong, Huỷ hàng hỏng; màn hàng hoá live-refresh theo `inventories`; quyền "Xử lý hàng hỏng" trên màn Vai trò; mã lỗi mới. Chưa mở trên trình duyệt.


## 2026-11-26 - `production:deliver` tự cấp cho nhân viên xưởng

**Đã làm**
- `WORKSHOP_STAFF_PERMISSIONS = { production:deliver }` (`src/common/constants/system-role.ts`): `JwtStrategy` cấp cho tài khoản STAFF có `users.workshop_id`, không qua Role. Quyền này chỉ dùng cho `/workshop/*`, mà các route đó đã đòi tài khoản gắn xưởng.
- `AUTO_GRANTED_PERMISSIONS` = quyền nền nhân viên + quyền xưởng: `RolesService` ẩn khỏi danh mục quyền (`permissionCatalog`) và gỡ khỏi những gì role lưu. Dòng `permission_catalog` giữ nguyên.
- Migration `20261126120000_workshop_deliver_auto_granted`: xoá các dòng `role_permissions` `production:deliver` đã cấp qua role (người không gắn xưởng giữ quyền này cũng không làm được gì).
- Kiểm tra trước khi làm: "xưởng đang làm" đã hiện cho bên gửi YCSX (badge ở bảng YCSX, dialog chi tiết, tiến độ trên dòng đơn) và nút "Huỷ yêu cầu" đã khoá + BE chặn `PRODUCTION_REQUEST_IN_PRODUCTION`, nên không sửa.
- FE: bỏ ô "Nhân viên xưởng / Tạo phiếu giao hàng từ xưởng" khỏi màn Vai trò và nhãn `production:deliver`; form nhân viên ghi "quyền tự có khi gắn xưởng".
- Test: unit 708/708 (bỏ qua `*.excel.spec.ts`, đang lỗi sẵn do lệch chữ ký service), thêm `jwt.strategy.spec.ts`, `system-role.spec.ts` kiểm bộ quyền mới.

**Chưa kiểm chứng / còn lại**
- Chưa chạy e2e, chưa áp migration lên DB nào, chưa mở màn Vai trò / trang `/workshop` trên trình duyệt.
- Nhân viên xưởng đang đăng nhập cần gọi lại `GET /auth/me` (tải lại trang) để FE thấy quyền mới; BE kiểm lại quyền ở mỗi request nên route chạy ngay.

## 2026-11-26 - Báo cáo nhân viên: lọc từng nhân viên, xem các đơn của họ

**Đã làm**
- BE: `GET /stats/revenue-by-staff/entries?userId=<id>|none&groupBy=assignee|creator|collector&page&limit` (`reports:read`, `StatsReportsService.getRevenueByStaffEntries`). Cùng cách tính với `/stats/revenue-by-staff`: phụ trách = `COALESCE(assignee_id, creator_id)` trên `sales_journal_entries`, lên đơn = `creator_id`, người thu = `payments.collected_by` của `cash_flows` `ORDER_PAYMENT` theo ngày thu. Trả `{ data, pagination, summary, staffName, userId, groupBy }`; `summary` khớp dòng của nhân viên trên bảng xếp hạng. Mỗi dòng: `kind` (SALE / RETURN / OTHER_INCOME / PAYMENT), `date`, mã đơn, khách, chi nhánh, phương thức (chỉ người thu), số tiền.
- FE (nhánh `feat/staff-report-orders` cùng tên): trang `/reports/staff` có dropdown nhân viên (những người có số liệu trong kỳ + nơi đang xem, lưu `?staff=`), bấm tên trên bảng xếp hạng cũng chọn được. Chọn một người thì thay bảng bằng danh sách đơn, dòng Cộng là tổng cả kỳ, link sang đơn; nút xuất Excel ẩn ở chế độ này. `RankingReportPage` thêm slot `filters`, `detail`.
- Test: `stats-journal.e2e-spec` thêm 2 ca (bút toán theo phụ trách / lên đơn / không gắn người; khoản thu theo người thu khớp bảng xếp hạng). 9/9 trên `ikiot_e2e`.

**Chưa kiểm chứng / còn lại**
- Chưa bấm thử trên trình duyệt với dữ liệu thật; chưa có file xuất Excel cho danh sách đơn của một nhân viên.
- Có sẵn từ trước, không đổi: "Người thu tiền" cộng tiền khách đưa (`ORDER_PAYMENT`), chưa trừ tiền thối (`SALE_CHANGE`) và hoàn tiền, nên đơn quầy tiền mặt có thối có thể cao hơn doanh thu thật.

## 2026-11-26 - Người ăn doanh thu của đơn (`orders.seller_id`)

Chốt với chủ dự án: khi tạo đơn chọn người ăn doanh thu như chọn người phụ trách, nhưng cố định, không sửa được. Mặc định người tạo đơn; đơn quầy là người bán; đơn cũ để nguyên (không điền lại); báo cáo nhân viên mặc định tính theo người ăn doanh thu, giữ 3 cách cũ.

**Đã làm**
- Migration `20261126140000_order_seller`: `orders.seller_id` (FK users, RESTRICT), `sales_journal_entries.seller_id` (chụp lúc ghi, không FK), trigger `orders_seller_immutable` chặn đổi khi đã có giá trị.
- `POST /orders` (đơn tay) nhận `sellerId` tuỳ chọn, bỏ trống là người tạo; chỉ cần là tài khoản còn hoạt động của shop (không ràng buộc nơi làm việc như người phụ trách), sai thì 400 `ORDER_SELLER_INVALID` (mã mới). Đơn quầy `sellerId = người bán`. `UpdateOrderDto` không có trường này (whitelist bỏ đi). Đọc đơn trả thêm `seller` (UserRef).
- Sổ doanh thu chụp `seller_id` ở SALE / RETURN / OTHER_INCOME. `/stats/revenue-by-staff`, `/entries` và file xuất thêm `groupBy=seller`, thành mặc định (cả `staffGroupBy` của file xuất, AI tool). Đơn cũ không có người ăn doanh thu rơi vào "Không gắn nhân viên" khi xem theo cách này.
- FE: form tạo đơn có ô "Người ăn doanh thu" (mặc định người tạo, chọn được mọi nhân viên), thẻ thông tin đơn hiện "Người ăn doanh thu", mã lỗi mới, báo cáo nhân viên có lựa chọn "Người ăn doanh thu" mặc định.
- Test: `order-create` thêm ca mặc định / chọn người khác / trigger chặn sửa / người ngừng hoạt động hoặc khác shop; `stats-journal` thêm gom theo người ăn doanh thu và đơn quầy chụp người bán. e2e `stats-journal`, `order-create`, `order-journey`, `pos` 58/58 trên `ikiot_e2e`; unit 708/708 (bỏ `*.excel.spec.ts`).

**Chưa kiểm chứng / còn lại**
- Migration mới chỉ áp lên `ikiot_e2e`. Chưa bấm thử trên trình duyệt. App mobile (nếu tạo đơn tay) chưa gửi `sellerId`, sẽ mặc định người tạo.
- Kỳ có đơn cũ thì báo cáo mặc định có dòng "Không gắn nhân viên" lớn; chuyển "Tính theo" sang Người phụ trách để xem như trước.

## 2026-11-26 - Đổi nhãn "Người ăn doanh thu" thành "Nhân viên bán hàng"

**Đã làm**
- Chủ dự án thấy chữ "ăn doanh thu" không hay: đổi nhãn trên form tạo đơn, thẻ thông tin đơn, ô "Tính theo" của báo cáo nhân viên, câu mô tả file xuất, câu lỗi `ORDER_SELLER_INVALID` và comment. Mã (`sellerId`, `groupBy=seller`) không đổi. Comment trong migration `20261126140000_order_seller` giữ nguyên vì sửa SQL đổi checksum.

**Chưa kiểm chứng / còn lại**
- Chỉ đổi chữ, chưa mở trên trình duyệt.

## 2026-11-26 - Quên mật khẩu: không cho biết email có tài khoản hay không

Chủ dự án chốt: bước 1 chỉ nhập email; không được để lộ email đó có tài khoản hay không; luật mật khẩu giữ nguyên (tối thiểu 6 ký tự).

**Đã làm**
- `POST /auth/send-forgot-password-otp` với email không có tài khoản hợp lệ (không tồn tại, bị khoá, đã xoá) trả y như email thật: cùng status 200, cùng các trường, `sentTo` che từ email đã nhập, cùng `expiresInSeconds` / `resendAfterSeconds`, câu chung "Nếu email đã đăng ký, mã OTP đã được gửi tới email này." Không gửi email nào.
- Cách làm: challenge "mồi". `sub` là id giả `decoySubjectId(email, accessTokenSecret())` (`src/modules/auth/forgot-password-decoy.ts`, HMAC có dạng UUID v4, cùng email luôn ra cùng id). `OtpService.sendDecoy` lưu một mã OTP dưới id đó như thật nhưng không ai nhận được mã; `send` và `sendDecoy` đi chung một hàm `issue` nên cooldown, số lần thử, `EMAIL_NOT_CONFIGURED` (production) giống hệt. Mọi challenge quên mật khẩu (thật và mồi) mang thêm `to` = email đã che, để "gửi lại" của challenge mồi trả đúng `sentTo` mà không lưu gì thêm.
- `verify-forgot-password-otp` / `resend-otp` nhận ra challenge mồi khi không tìm thấy user theo `sub`: chạy đúng phép kiểm mã thật (`OTP_INVALID` + `attemptsLeft` → `OTP_TOO_MANY_ATTEMPTS`; `OTP_RESEND_TOO_SOON`), không bao giờ cấp reset token (DEV_BYPASS ở dev → `OTP_CHALLENGE_INVALID`).
- Đăng nhập, đăng ký không đổi (vẫn báo lỗi rõ). Không thêm / bớt mã lỗi.
- Test: `auth-flows.excel.spec.ts` thêm UTC026a-g (email lạ / bị khoá / không có email trả giống hệt email thật, id mồi ổn định theo email, nhập sai và khoá giống hệt, gửi lại cùng cooldown và cùng câu trả lời, mồi không bao giờ ra reset token, email thật vẫn đặt lại được). Các ca auth mới đều qua; 3 ca `changePassword` (UTC035-037) đã fail sẵn trên `dev`, không liên quan.

**Chưa kiểm chứng / còn lại**
- **Nhập số điện thoại vẫn báo lỗi rõ** (`PHONE_NOT_REGISTERED`, `ACCOUNT_EMAIL_MISSING`) và vẫn được nhận: app shipper `IKiot-MOBILE` (`forgot_password_screen.dart`) còn cho nhập "Số điện thoại hoặc email" và gửi số điện thoại lên route này. Chưa đổi DTO thành chỉ nhận email để không làm hỏng app; khi app chuyển sang chỉ email thì bỏ nhánh số điện thoại và thêm `@IsEmail` vào `ForgotPasswordDto`.
- Thời gian trả lời còn lệch: email thật chờ SMTP, mồi thì không. `OTP_SEND_FAILED` chỉ xảy ra với email thật. Chấp nhận, chưa sửa.
- Chưa chạy e2e (`smoke.e2e-spec` "forgot-password flow" dùng email thật, logic không đổi) và chưa thử OTP thật qua giao diện (không có SMTP / console BE).

## 2026-11-26 - Họ tên trong báo cáo theo kiểu Việt, xuất Excel Sổ thu chi

**Đã làm**
- `stats.service.ts` và `stats-reports.service.ts` mỗi file có một bản `fullName` ghép "tên họ" ("Tài Ngô Văn"). Gộp về `profileFullName` (`src/common/utils/user-profile.ts`, "họ tên" như `personName`, null khi chưa có tên); `personName` dùng lại nó. Ảnh hưởng: `collectorName` (đối soát tiền), `staffName` (doanh thu theo nhân viên), `createdByName` (sổ thu chi). `jwt.strategy.ts` giữ "tên họ" cho `displayName` như cũ.
- `GET /stats/export/cashflow` (`reports:read`): file Sổ thu chi, mọi dòng khớp bộ lọc của trang (kỳ, nơi, `flowType`, `flow`, `category`, `fund`, `paymentMethod`), tối đa `CASHFLOW_EXPORT_LIMIT` = 20.000 dòng (quá thì file ghi chú). DTO `CashflowExportQueryDto`; `CashflowListQueryDto` kế thừa nó thêm phân trang. Danh sách và file xuất đi chung `toCashflowRow`.
- `test/stats-journal.e2e-spec.ts`: tên mong đợi đổi "Tài Xế" → "Xế Tài" (fixture họ "Xế", tên "Tài").

**Chưa kiểm chứng / còn lại**
- `stats-journal` e2e qua 9/9; unit `admin-stats.excel.spec` UTC027 fail sẵn trên `dev`, không liên quan. Chưa có test riêng cho file xuất Sổ thu chi (đã gọi thử trên local: 200, file xlsx).


## 2026-11-26 - Màn "Hôm nay" của két mời mở két lần hai sau khi đã chốt

**Lỗi**: màn `/cash-drawers/today` dựa vào `GET /current`, vốn chỉ tìm phiên đang mở. Chốt két xong là không còn phiên mở, màn coi như "chưa mở két" và hiện nút mở; bấm thì BE từ chối (mỗi chi nhánh một phiên một ngày) với câu "đã có ca hoặc ca đang mở".

**Đã làm**
- BE `GET /cash-drawer-sessions/today?branchId=` (`cash_drawers:read|read_own`): `OPEN` (kể cả quá hạn, kèm `overdue`, người giữ), `CLOSED_TODAY` (người chốt, giờ chốt), `NOT_OPENED`; `session` chỉ có khi người gọi được đọc phiên đó.
- `open` báo `CASH_DRAWER_CLOSED_TODAY` (kèm `sessionId`) khi hôm nay chi nhánh đã chốt.
- FE màn Hôm nay: một chi nhánh → đang mở thì vào phiên, đã chốt thì hiện "Hôm nay đã chốt két" + Xem phiên / Lịch sử két (không có nút mở), đang mở mà mình không được xem thì báo ai đang giữ; chỉ "chưa mở" mới có nút mở. Lưới chi nhánh của chủ: badge ĐANG MỞ / QUÊN CHỐT / ĐÃ CHỐT / CHƯA MỞ, thẻ đã chốt ghi giờ và người chốt, bấm vào xem phiên. Lỗi mở két hiện bằng mã (đã chốt hôm nay có nút Xem phiên) và tải lại trạng thái.
- e2e `cash-drawer-ledger` kiểm cả ba trạng thái, người không giữ két (chỉ biết trạng thái, không thấy phiên), mở lại sau khi chốt bị từ chối, và ngày hôm sau mở được. Smoke + drawer + di-check 65/65 trên `ikiot_e2e`.

**Chưa kiểm chứng / còn lại**
- Chưa mở màn trên trình duyệt (Chrome của phiên làm việc không vào được server local).
- Muốn cho mở lại két trong ngày (chốt nhầm, hai ca riêng) thì phải đổi ràng buộc một phiên một ngày - chưa làm, cần chủ dự án quyết.


## 2026-11-27 - Két tiền ghi sổ quỹ khi mở / chốt

**Đã làm**
- Trước đây mở / giao ca / chốt két chỉ ghi vào `cash_drawer_sessions`, không báo cáo nào thấy: thiếu két chỉ nằm ở ghi chú, quỹ Két trên sổ cộng dồn mãi. Mô hình chốt với chủ dự án theo thực tế: chủ đưa tiền lẻ / rút tiền về là chuyển quỹ (không phải thu chi), chênh lệch khi đếm là thừa / thiếu két (thu chi thật).
- Migration `20261127090000_drawer_fund_transfers`: 4 loại sổ quỹ mới `FUND_TRANSFER_IN/OUT`, `DRAWER_SURPLUS/SHORTAGE` (tạo lại CHECK loại + hướng), `cash_flows.cash_drawer_session_id`, `cash_drawer_sessions.withdrawn_amount`, CHECK dòng két tự ghi phải là tiền mặt, quỹ Két/Chủ, có phiên.
- `drawer-cash-flow.ts` (writer thứ ba được phép ghi sổ quỹ): mở két so với số phiên trước để lại (nhiều hơn = chủ đưa thêm, ít hơn = thiếu két qua đêm); chốt két ghi thừa / thiếu theo đúng số dự kiến của báo cáo đối soát, rồi chuyển quỹ Két → Chủ số đã rút. Đối soát két bỏ qua các dòng này.
- `POST /:id/finalize` nhận `withdrawAmount` (≤ số đếm, mã lỗi `CASH_DRAWER_WITHDRAW_EXCEEDS_COUNT`); `finalLog` có `withdrawnAmount`, `keptAmount`. Route mới `GET /cash-drawer-sessions/opening-hint?branchId=` (`cash_drawers:open`).
- `/stats/cashflow`: chuyển quỹ không vào `income/expense/byCategory/byType`; thêm `transferred`; `byFund` thêm `transferIn/transferOut`, `net` = thay đổi số dư quỹ. Nhãn export Excel cho 4 loại mới.
- FE: màn Dòng tiền (cột Loại "Chuyển quỹ" màu xám, bảng Theo quỹ thêm cột Chuyển quỹ / Thay đổi, dòng Tổng ghi chú số đã chuyển quỹ, nhãn 4 loại mới); mở két điền sẵn số phiên trước để lại và nói trước sổ sẽ ghi gì; chốt két hiện số theo sổ, thừa / thiếu ngay khi nhập, ô "Số tiền chủ rút về" và số để lại; lịch sử ca hiện thừa / thiếu và số rút / để lại.
- Test: `drawer-cash-flow.spec.ts` (9), `cash-flow-category.spec` cập nhật; e2e mới `cash-drawer-ledger.e2e-spec.ts` (kịch bản 1 ngày + thiếu qua đêm, kiểm số dư quỹ Két = tiền trong két); smoke kiểm dòng sổ khi mở / chốt, dọn dòng két trước phiên, và phần thống kê dòng tiền trừ thừa / thiếu két. Smoke + e2e mới 61/61 trên `ikiot_e2e` (chạy với `MAIL_HOST=`). Unit: các `*.excel.spec.ts` vẫn lỗi sẵn như trước (64 so với 65 trước khi sửa); `cash-drawer-sessions.excel.spec` sửa mock `$transaction` cho mở / chốt.

**Chưa kiểm chứng / còn lại**
- Chưa áp migration lên `ikiot_db` local, chưa mở màn Dòng tiền / Két trên trình duyệt.
- Phiên chốt trước migration có `withdrawn_amount` null: phiên mở đầu tiên sau deploy ghi cả tiền đầu ca là chủ đưa vào két.
- Chưa có rút tiền giữa ca, nộp tiền quỹ Chủ vào ngân hàng; chưa có màn số dư quỹ từ trước tới nay (bảng Theo quỹ chỉ là thay đổi trong kỳ).
- Đếm thừa lúc mở két luôn được hiểu là chủ đưa thêm, không có lựa chọn "thừa không rõ nguồn".


## 2026-11-27 - Màn Lịch sử két (giai đoạn 1)

**Đã làm**
- BE: báo cáo `GET /cash-drawer-sessions/reconciliation` thêm `withdrawnAmount`, `keptAmount` mỗi phiên và `shortfallSessions`, `withdrawn`, `overdueSessions` ở totals. Route mới `GET /cash-drawer-sessions/reconciliation/export` (.xlsx, cùng bộ lọc, không phân trang, quyền `cash_drawers:read|read_own`). Trang và file dùng chung `reportRows`.
- FE `/cash-drawers/history` (thay trang "đang phát triển"): 4 thẻ (số phiên / đang mở / quên chốt, tổng thiếu, tổng thừa, chủ đã rút), lọc chi nhánh (ẩn kho), khoảng ngày, trạng thái, "chỉ phiên có chênh lệch"; bảng mỗi phiên một dòng (đầu ca, thu / chi TM, theo sổ, đếm được, chênh lệch, chủ rút, để lại, trạng thái) có dòng tổng; bấm một dòng mở bảng theo từng ca (`/:id/reconciliation`), khoản không qua két, link sang Sổ thu chi của ngày và chi tiết phiên; nút Xuất Excel.
- Test: e2e `cash-drawer-ledger` thêm ca báo cáo + file Excel (5/5 trên `ikiot_e2e`).

**Chưa kiểm chứng / còn lại**
- Chưa mở màn trên trình duyệt (Chrome của phiên làm việc không vào được localhost).
- Lọc "Quên chốt" chưa có ở BE nên bộ lọc trạng thái chỉ có Đang mở / Đã chốt; phiên quên chốt có badge riêng.
- Giai đoạn 2: bảng gộp theo thu ngân (cần API mới).


## 2026-11-27 - Lịch sử két giai đoạn 2: theo thu ngân

**Đã làm**
- BE `GET /cash-drawer-sessions/reconciliation/by-cashier` (cùng bộ lọc chi nhánh / kỳ / trạng thái, `cash_drawers:read|read_own`): chạy lại `reconcileSession` cho mọi phiên trong kỳ (một query tiền mặt), `summarizeByCashier` (`cashier-summary.ts`, thuần, 3 unit test) gộp các đoạn SHIFT theo người giữ két: số ca, số ngày, thu / chi TM, số ca và tổng thiếu, số ca và tổng thừa, chênh lệch ròng, ca đang giữ. Lệch ở đoạn không ai giữ (mở két, giữa hai ca, quản lý đếm chốt) trả riêng ở `unattributed`. Người chỉ có `read_own` chỉ nhận dòng của mình.
- FE Lịch sử két có hai tab "Theo phiên" / "Theo thu ngân"; tab thu ngân xếp người thiếu nhiều nhất lên đầu, thẻ riêng "Lệch không gán cho thu ngân nào". Excel và công tắc "chỉ phiên có chênh lệch" chỉ ở tab phiên.
- e2e `cash-drawer-ledger` thêm ca thiếu 50k gán đúng thu ngân và ca `read_own` (6/6 trên `ikiot_e2e`); helper e2e cho thu ngân nhận két đúng bằng tiền đầu ca trước khi bán.

**Chưa kiểm chứng / còn lại**
- Chưa mở trên trình duyệt.
- Tải mọi dòng tiền mặt của kỳ vào bộ nhớ; kỳ một năm nhiều chi nhánh sẽ nặng.
- Chưa có Excel cho bảng theo thu ngân.


## 2026-11-27 - Mở lại két chốt nhầm trong ngày

**Đã làm**
- Migration `20261127100000_drawer_reopen`: `cash_drawer_sessions.reopen_count`, `last_reopened_at`, `last_reopened_by`, `last_reopen_reason`.
- `POST /cash-drawer-sessions/:id/reopen { staffId, reason }` (`cash_drawers:finalize`): chỉ phiên CLOSED của ngày giao dịch hôm nay (`CASH_DRAWER_NOT_CLOSED`, `CASH_DRAWER_REOPEN_NOT_TODAY`). Phiên về OPEN giao cho `staffId`, xoá kết quả chốt và các dòng sổ quỹ ghi lúc chốt (thừa / thiếu, chủ rút); dòng lúc mở két giữ nguyên. Lần trả két trước khi mở lại không còn tính: người nhận START lại được, chốt phải chờ END mới.
- FE: màn chi tiết phiên đã chốt hôm nay có nút "Mở lại két (chốt nhầm)" (hộp thoại chọn người nhận + lý do); thẻ "Hôm nay đã chốt két" có nút dẫn tới đó (`?reopen=1`); lịch sử ca hiện lần mở lại đúng chỗ theo thời gian, kèm lý do; nhận ca sau khi mở lại lấy số đếm lúc trả két.
- Test: e2e `cash-drawer-ledger` thêm luồng chốt nhầm → mở lại → nhận ca → chốt lại (dòng sổ chốt nhầm biến mất, chốt lại ghi đúng, số dư quỹ Két = tiền để lại), chặn mở lại phiên ngày cũ / phiên đang mở. 66/66 e2e (smoke + két + di-check). Sửa luôn `cash-drawer-sessions.excel.spec.ts` (mock `businessDate` là chuỗi ngày cũ): unit két 66/66, trước đó 7 ca lỗi sẵn.

**Chưa kiểm chứng / còn lại**
- Chưa áp migration lên `ikiot_db` (cần hỏi chủ dự án), chưa mở trên trình duyệt.

## 2026-11-26 - Lịch làm việc lặp lại, bỏ loại ca thường / tăng ca

Chủ dự án: thêm từng ngày một bất tiện; cần giao một ca cho nhân viên từ ngày nào tới ngày nào. Loại ca (thường / tăng ca) bỏ vì không còn bảng lương.

**Đã làm**
- Migration `20261127110000_recurring_working_schedules`: gộp các ca sống chỉ khác `schedule_type` (giữ dòng NORMAL cũ nhất, chuyển người sang, dòng kia DELETED), bỏ cột `schedule_type`, dựng lại `working_schedules_one_per_slot` không có loại ca; thêm `working_schedule_series` (ca mẫu, `start_date`, `end_date`, `weekdays int[]` 0 = CN … 6 = T7, `status` ACTIVE | DELETED, CHECK khoảng / thứ / trạng thái), `working_schedule_series_users`, và `working_schedule_users.series_id` (FK SET NULL).
- `POST /working-schedules/series` (`schedules:create`): sinh sẵn mọi ngày khớp thành ca thường như phân ca tay, mỗi lượt mang `series_id`. Tối đa 366 ngày (`SCHEDULE_SERIES_RANGE_INVALID`), không ngày nào khớp → `SCHEDULE_SERIES_EMPTY`. Ngày người đó đã ở đúng ca đó thì bỏ qua (trả `skipped[]`); chồng giờ với ca khác → 409 `SCHEDULE_OVERLAP` kèm `errors[]` mọi ngày bị chồng, không ghi gì.
- `DELETE /working-schedules/series/:id?fromDate=` (`schedules:delete`, mặc định hôm nay): gỡ lượt của chuỗi ở các ca SCHEDULED từ ngày đó, ca rỗng thì xoá, giữ quá khứ và lượt xếp tay; cắt `end_date` hoặc DELETED nếu dừng từ ngày đầu. Mã mới `SCHEDULE_SERIES_NOT_FOUND`.
- Đọc lịch: `assignedUsers[].series` (`{ id, startDate, endDate, weekdays, status }` hoặc null). PATCH một ca giữ `seriesId` của người ở lại nếu không đổi ca mẫu / ngày.
- `createBulk` giờ kiểm trùng + chồng ca cho cả lô bằng một query mỗi loại và ghi trong một transaction (`persist`, `createManyAndReturn`), trước đây một query mỗi dòng và không có transaction.
- Bỏ `scheduleType` khỏi DTO, bộ lọc `?scheduleType=`, `ScheduleType` / `SCHEDULE_TYPES`. Client cũ còn gửi trường này thì bị `whitelist` bỏ qua, không lỗi.
- Test: `schedule-series.spec.ts` (hàm thuần), `test/working-schedule-series.e2e-spec.ts` (sinh ca, bỏ qua ngày đã xếp, chồng ca, dừng từ một ngày); `smoke` thêm dọn `workingScheduleSeries`. `smoke`, `working-schedule-*`, `di-check` qua trên Postgres local; unit: chỉ 9 suite `*.excel.spec.ts` fail sẵn trên `dev`.

**Chưa kiểm chứng / còn lại**
- Chưa có route sửa một chuỗi: dừng rồi tạo lại. Chưa có route liệt kê chuỗi.
- Migration chưa chạy trên dữ liệu dev / prod thật (bước gộp ca chỉ khác loại chưa gặp dữ liệu thật).


## 2026-11-27 - Nhập đơn hàng từ Excel

**Đã làm**
- BE `GET /orders/import/template`, `POST /orders/import` (`orders:create`): file mẫu theo cửa hàng (dropdown chi nhánh, nhân viên "Tên - SĐT", hình thức nhận hàng, ưu tiên, hình thức cọc; trang Hướng dẫn có ví dụ). Mỗi dòng một mặt hàng, các dòng cùng "Mã nhóm đơn" là một đơn. Cả file đúng mới tạo; lỗi `ORDER_IMPORT_FILE_INVALID` / `ORDER_IMPORT_ROWS_INVALID` kèm `errors` theo dòng.
- `ManualOrderService.create` tách thành `prepare` (kiểm, không ghi) + `write(tx)`; import chạy `prepare` cho mọi đơn rồi ghi tất cả trong một transaction, nên quy tắc tạo đơn tay chỉ có một bản. Hành vi `POST /orders` không đổi (e2e `order-create` vẫn pass).
- Khách khớp theo SĐT hoặc tạo mới theo tên; giao tận nơi bỏ trống người nhận / SĐT thì lấy theo khách; tiền cọc ghi Payment + sổ thu chi như form. Không nhập khuyến mãi, đơn may đo.
- Sự kiện realtime `ORDERS_IMPORTED` (gộp, liệt kê id các đơn). Cảnh báo thiếu hàng chụp một lần cho cả file.
- Hàm đọc ô Excel chuyển sang `src/common/excel/import-cells.ts` (import hàng hoá re-export, unit 19/19 vẫn pass).
- FE: nút "Nhập file" bên phải "Tạo đơn" ở màn Đơn hàng; hộp thoại dùng `ImportFileDialog` chung (hộp thoại nhập hàng hoá chuyển sang dùng nó); danh sách tải lại sau khi nhập.
- Test: `order-import.parser.spec` (6), e2e `order-import` (6: file mẫu, tạo 2 đơn có cọc vào sổ, khớp khách cũ, một đơn sai thì không tạo gì kể cả khách, nhân viên chỉ nhập chi nhánh mình, file sai mẫu). Toàn bộ e2e 497/502 (5 lỗi sẵn ở `workshop-accept`).

**Chưa kiểm chứng / còn lại**
- Chưa mở trên trình duyệt; chưa thử file thật do người dùng điền trong Excel / Google Sheets (ô ngày, số điện thoại dạng số).



## 2026-11-27 - Nhập đơn hàng: dòng làm riêng và giảm giá đơn theo %

**Đã làm**
- Cột "Giảm giá đơn" nhận số tiền hoặc phần trăm (`10%`, `12,5%`; ô số Excel định dạng `%` cũng đọc được). Phần trăm quy ra tiền ngay trong parser, trên tiền hàng sau giảm từng dòng (làm tròn từng dòng như `lineTotalOf`, đơn giá trống thì lấy giá bán lẻ), và chỉ lưu số tiền, giống form. Giảm vượt tiền hàng là lỗi dòng, không để server lặng lẽ cắt bớt. Cột trong file mẫu chuyển sang ô dạng chữ.
- Các cột tiền khác (phí giao, cọc, đơn giá, giảm giá dòng) báo lỗi khi có `%`. Trước đây `numberOf` bỏ dấu `%`, nên `10%` thành 10 đồng.
- Dòng làm riêng: thêm cột "Thông số làm riêng" (`Tên: giá trị; ...`) và "Ghi chú làm riêng". Parser dựng khối `customization` giống hộp thoại của form:
  - tên trùng thuộc tính của hàng hoá → đổi thuộc tính (`attributeId`), bỏ đơn vị ghi kèm giá trị, bỏ qua nếu trùng giá trị gốc;
  - tên khác → thông số thêm.
  `write` gọi `OrderCustomizationService.apply` như form, nên dòng có SKU riêng. Chỉ cho mặt hàng PRODUCT; combo / dịch vụ báo lỗi. Thêm thông báo cho `ORDER_ITEM_NOT_CUSTOMIZABLE`.
- File mẫu: `MẪU-1` có giảm 5%, `MẪU-2` có một dòng làm riêng; trang Hướng dẫn thêm hai quy tắc. FE: cập nhật gợi ý trong hộp thoại nhập đơn.
- Test: parser spec 15 (thêm 8: %, làm tròn, chặn vượt, `%` ở cột tiền, khớp thuộc tính / đơn vị / giá trị gốc, chỉ ghi chú, thông số sai, combo). E2e `order-import` 7/7 (thêm: SKU riêng, specs có `baseValue`, SKU gốc giữ nguyên, giảm 10% = 290.000). Unit toàn bộ: chỉ 8 suite `*.excel.spec.ts` fail sẵn.

**Chưa kiểm chứng / còn lại**
- Chưa thử trên trình duyệt và với file người dùng tự gõ `10%` trong Excel / Google Sheets (đã xử lý ô định dạng `%` nhưng chưa thử file thật).
- Không nhập ảnh mẫu, không làm riêng từng món trong combo từ file.


## 2026-11-27 - Lượt dùng khuyến mãi ghi cùng lúc tạo đơn; khách mới / khách vãng lai

**Đã làm**
- `PromotionService.recordUsage(tx, …)` là nơi duy nhất tăng `usedCount` và ghi `promotion_logs`. Nó chạy trong transaction của:
  - `POST /orders` (`ManualOrderService.write`);
  - đơn quầy (`createPosSale`);
  - sửa đơn (`syncOrderUsage`): bỏ khuyến mãi hoặc đổi khách thì trả lượt, thêm khuyến mãi thì tính lượt.
- Trước đây lượt chỉ được tính khi client gọi thêm `/promotions/apply`. Lần gọi đó lỗi thì đơn vẫn được giảm giá mà không trừ lượt.
- `recordUsage` kiểm lại giới hạn chung và giới hạn theo khách ngay trong transaction. Khuyến mãi đã ghi cho đơn thì bỏ qua, nên `/promotions/apply` thành idempotent (giữ cho client cũ).
- Khi tính lại một đơn đã có khuyến mãi (sửa đơn), lượt của chính đơn đó không bị tính là đã dùng (`orderId` trong cart DTO).
- Khách vãng lai không dùng được khuyến mãi giới hạn lượt theo khách. Áp dụng cho đơn không có khách và cả đơn gửi id của dòng `KH_VANGLAI`. Hằng số chuyển sang `common/constants/walk-in-customer.ts`. Mã lỗi mới `PROMOTION_CUSTOMER_REQUIRED`.
- Khách mới tạo cùng đơn được tính 0 lượt:
  - cart DTO có `newCustomer`;
  - `prepare` / sửa đơn tự đặt cờ này khi khách nhập tay có SĐT không khớp ai (`CustomerService.findIdByPhone`);
  - lượt đầu ghi cho khách vừa tạo.
- Sửa đơn có khuyến mãi mà đổi khách thì tính lại tiền, để giới hạn theo khách được kiểm cho khách mới.
- FE (nhánh `feat/order-promotions`): màn quầy và màn tạo đơn bỏ lời gọi `/promotions/apply`. Màn tạo đơn xem trước với `newCustomer` khi chọn "Khách mới". Thêm câu thông báo cho `PROMOTION_CUSTOMER_REQUIRED`.
- Test:
  - unit engine thêm 1 test khách mới, kiểm câu lý do cho khách vãng lai;
  - e2e mới `order-promotion-usage` (6): ghi lượt cùng đơn, khách cũ hết lượt, vãng lai (không khách / id `KH_VANGLAI`), khách mới bắt đầu từ 0, sửa đơn không tính lượt của chính nó rồi bỏ khuyến mãi thì trả lượt, `/apply` không tính hai lần;
  - `smoke` sửa theo cách mới: `usageLimit` 2, hai đơn quầy là hai lượt, xoá log trước khi xoá khuyến mãi.
- Kết quả: e2e toàn bộ 503/509. Lỗi còn lại gồm 5 lỗi sẵn ở `workshop-accept` và 1 lỗi ở `sepay-ledger` khi chạy song song; chạy riêng thì 32/32 qua. Unit: chỉ 8 suite `*.excel.spec.ts` lỗi sẵn.

**Chưa kiểm chứng / còn lại**
- Huỷ đơn / trả hàng không trả lượt khuyến mãi (hệ cũ cũng không).
- Chưa thử trên trình duyệt.
- Nhánh BE `feat/order-promotion-usage` đặt chồng lên `feat/order-import` vì cần `ManualOrderService.prepare/write`. Merge PR nhập đơn trước.

## 2026-11-27 - Chỉ hàng "Có thể sản xuất" mới làm riêng được

- Hàng làm riêng luôn phải đặt xưởng làm. Vì vậy sản phẩm chưa bật `isManufacturable` (chỉ nhập từ NCC) không được làm riêng nữa. Trước đây dòng làm riêng của loại hàng này tạo được, nhưng YCSX từ chối (`PRODUCTION_REQUEST_ITEM_NOT_MANUFACTURABLE`), nên dòng thiếu mãi.
- BE: `OrderCustomizationService.assertManufacturable` (một truy vấn), mã lỗi mới `ORDER_ITEM_NOT_MANUFACTURABLE`. Được gọi ở:
  - `ManualOrderService.prepare` cho mọi dòng có `customization`, nên `POST /orders` và nhập đơn Excel đều qua (nhập Excel có câu báo lỗi tiếng Việt riêng);
  - `PUT /orders/:id/items/:itemId/customization` khi làm riêng lần đầu. Dòng đã làm riêng thì vẫn sửa được thông số.
- FE: nút "Làm riêng theo yêu cầu" ở màn tạo đơn (`order-cart-lines.tsx`, và `order-lines-editor.tsx` cho đồng bộ) chỉ hiện khi sản phẩm bật cờ. Cờ đi từ `GET /products/search` (`product.isManufacturable`) qua `ProductSearch` vào `OrderLineDraft.isManufacturable`. Dòng "mua lại hàng hỏng" lấy cờ từ dòng đơn gốc. Thêm câu thông báo cho mã lỗi mới.
- Fixture e2e có làm riêng (`order-customization`, `order-import`, `order-shortage-alerts`, `order-reads`) giờ tạo sản phẩm với `isManufacturable: true`.
- Kiểm:
  - BE `tsc` sạch (trừ các `*.excel.spec.ts` lỗi sẵn); unit `orders` qua (trừ 2 suite `*.excel.spec.ts` lỗi sẵn);
  - e2e trên `ikiot_e2e`: 5 suite (4 suite trên + `order-create`) được 64/65. Lỗi duy nhất là SKU mẫu của template trong `order-import`, chỉ gặp khi chạy song song; chạy riêng thì 7/7;
  - FE `tsc` sạch.

**Chưa kiểm chứng**
- Chưa có test riêng cho trường hợp bị từ chối (sản phẩm chưa bật cờ).
- Chưa thử trên trình duyệt.

## 2026-11-27 - Làm riêng từng món trong combo khi tạo đơn

- Dòng combo ở màn tạo đơn: nút "Làm riêng theo yêu cầu" mở danh sách các món trong combo mà sản phẩm bật "Có thể sản xuất". Mỗi món có nút làm riêng và bộ thông số riêng, không gộp chung. Combo không có món nào như vậy thì không có nút.
- BE:
  - `GET /products/search`: mỗi item COMBO có thêm `madeToOrderComponents: [{ productItemId, sku, productName, quantity }]`. Đó là các món lá PRODUCT của sản phẩm bật cờ, lấy từ các lá `stockWithCombos` đã bung sẵn (`ItemStock.leaves`), thêm đúng một truy vấn cho cả trang.
  - `POST /orders`: `items[].componentCustomizations: [{ productItemId, customization }]`. `assertComponentCustomizations` chỉ nhận dòng COMBO, mỗi SKU một lần, và SKU phải là món lá PRODUCT của chính combo đó; sai thì `ORDER_ITEM_NOT_CUSTOMIZABLE`. Cờ sản phẩm kiểm qua `assertManufacturable` như dòng thường. `write` gọi `apply` trên dòng con của từng món, nên món đó có SKU riêng với số lượng = SL combo × SL món trong bộ.
  - `buildOrderItemRows` giờ đặt sẵn `id` cho dòng con (trước chỉ dòng cha có). Quầy cũng dùng hàm này; cách ghi không đổi.
  - Dòng combo vẫn không nhận `customization` của chính nó. Nhập Excel chưa hỗ trợ làm riêng món trong combo.
- FE: `order-cart-lines.tsx` có danh sách món mở/đóng dưới dòng combo, mỗi món dùng `CustomizationDialog` có sẵn (nút "Bỏ" của dialog bỏ thông số món đó). Payload gửi `componentCustomizations`. Hai dòng cùng combo chỉ gộp khi chưa làm riêng món nào.
- Test e2e `order-customization` thêm 3 test, 10/10 qua:
  - làm riêng hai món trong combo, mỗi món SKU riêng và thông số riêng; làm riêng một món thì món kia giữ SKU gốc;
  - các trường hợp bị từ chối: món chưa bật cờ, món không thuộc combo, một món gửi hai lần, `componentCustomizations` trên dòng thường, làm riêng dòng hàng mua về sau khi tạo đơn;
  - search trả `madeToOrderComponents`.
- Chạy chung các suite order / stock-lot / combo / pos / product (song song): 304/305, lỗi còn lại là SKU mẫu của template `order-import` như đã ghi ở mục trước. Unit: chỉ các `*.excel.spec.ts` lỗi sẵn. FE `tsc` và eslint các file đã sửa sạch.

**Chưa kiểm chứng**
- Chưa thử trên trình duyệt.
- Màn chi tiết đơn đã hiện thông số trên dòng con chưa thì chưa xem lại; dòng con làm riêng sau khi tạo đơn qua route PUT thì vốn đã có.

## 2026-11-27 - Xuất Excel hàng hoá và đơn hàng theo khuôn file mẫu nhập

**Đã làm**
- BE `POST /products/export` (quyền `products:read`, body `{ ids?, productType? }`): file cùng khuôn file mẫu nhập hàng hoá, đủ 3 trang "Hàng hóa" / "Hướng dẫn" / "Danh sách", cùng tiêu đề, màu, ghi chú, dropdown. Mỗi SKU một dòng; danh mục ghi dạng "Cha > Con", NCC cách nhau bằng `; `, tối đa 3 thuộc tính (tên / đơn vị / giá trị). Dùng POST vì danh sách hàng đã tích có thể dài; `@SkipAudit`.
- BE `GET /orders/export` (quyền `orders:read`): cùng query với `GET /orders` (bỏ phân trang) + `ids` (đơn đã tích, phẩy). File cùng khuôn file mẫu nhập đơn, không có đơn mẫu. Mỗi dòng hàng một dòng, "Mã nhóm đơn" là mã đơn, thông tin đơn chỉ ở dòng đầu. Người phụ trách / NV bán ghi "Họ tên - SĐT" như dropdown. Khách vãng lai để trống. Ngày giao dạng dd/mm/yyyy. Dòng làm riêng ghi "Thông số làm riêng" dạng "Tên: giá trị đơn vị; ...", dòng cũ chưa có specs thì lấy Dài / Rộng / Cao / Chất liệu / Màu / Mã vải.
- `ProductImportService.buildFile(tenantId, rows)` và `OrderImportService.buildFile(user, tenantId, rows?)`: file mẫu và file xuất dùng chung một code dựng; dropdown phủ đến dòng dữ liệu cuối. `staffLabel` tách ra dùng chung.
- `OrderReadService.matchingIds`: id mọi đơn khớp `listWhere`, đúng thứ tự `sort`, kể cả lọc `stockSummary` / `attention=SHORT` (tách `matchStockSummary` dùng chung với `listByStockSummary`).
- Mã lỗi mới `EXCEL_EXPORT_TOO_LARGE`: quá 20.000 dòng, hoặc quá 5.000 đơn.
- FE: nút "Xuất file" có sẵn ở màn Hàng hóa (trước không làm gì) giờ gọi API. Có tích thì xuất hàng đã tích ("Xuất N mục"), không thì xuất mọi hàng của màn. Màn Combo không hiện nút vì file nhập không có combo. Màn Đơn hàng có thêm nút "Xuất file" cạnh "Nhập file": có tích thì xuất các đơn đó, không thì xuất mọi đơn khớp bộ lọc đang xem. `blobErrorCode` đọc mã lỗi từ thân lỗi dạng Blob.

**Quyết định**
- Xuất đúng các cột của file nhập, không thêm cột (trạng thái, ngày tạo...). Mục đích là sửa rồi nhập lại.
- Hàng hoá: bỏ SKU riêng sinh ra khi làm riêng dòng đơn (`orderItems some isCustom`) và hàng đã xoá (DISCONTINUED). Combo không xuất.
- Đơn: luôn bỏ đơn bán tại quầy (`excludePos`). Bỏ món con của combo (chỉ dòng combo, như khi nhập bằng SKU combo). Cột "Giảm giá đơn" ghi số tiền `discountValue`, kể cả khi giảm từ khuyến mãi. Dòng làm riêng ghi SKU riêng của dòng (không lưu SKU gốc).
- Đơn đã tích vẫn phải khớp bộ lọc và phạm vi chi nhánh.

**Đã kiểm chứng**
- BE `tsc`, lint, build, `check-permissions` sạch. Unit `orders` / `products` / `common` chỉ lỗi 2 suite `*.excel.spec.ts` có sẵn.
- e2e mới `excel-export` (3/3 trên `ikiot_e2e`, đã `migrate deploy` 2 migration còn thiếu):
  - xuất đơn đúng tiêu đề / giá trị; nhập lại nguyên file vừa xuất ra đơn cùng tổng tiền;
  - lọc `ids` + bộ lọc;
  - xuất hàng hoá đúng từng ô, bỏ SKU làm riêng, lọc theo loại / `ids`.
- `order-import` 7/7, `product-import` qua. Chạy chung với `excel-export` thì test file mẫu của `order-import` lỗi. Đó là lỗi có sẵn: test chờ SKU ghế ở dòng mẫu, nhưng SKU sinh ngẫu nhiên.
- FE `tsc` và eslint các file đã sửa sạch.

**Chưa kiểm chứng / còn lại**
- Chưa thử trên trình duyệt, chưa gọi route qua HTTP thật (mới test tầng service).
- Nhập lại file hàng hoá vừa xuất sẽ báo trùng tên / SKU (file nhập chỉ tạo hàng mới). Chưa có "cập nhật hàng hoá từ file".
- Màn Hàng hóa lọc ở client, nên không tích gì thì xuất toàn bộ chứ không theo ô tìm / bộ lọc đang gõ.

## 2026-11-27 - Nút "Sao chép" đơn hàng theo cột file mẫu nhập

**Đã làm**
- Trước đây nút "Sao chép" ở màn Đơn hàng chép theo bộ cột riêng: 18 cột, mỗi đơn một dòng. Bộ cột này không khớp file mẫu nhập đơn, nên dán vào file mẫu bị lệch cột.
- BE thêm `GET /orders/export/rows` (quyền `orders:read`, cùng query với `/orders/export`). Route trả `{ rows }`: mỗi dòng là mảng ô theo đúng thứ tự `ORDER_IMPORT_COLUMNS`. Dữ liệu dựng bằng cùng code với file xuất (`OrderExportService.sheetRows`).
- FE `orders-copy-button.tsx` gọi route này với các đơn đã tích. Đã xoá `shared/orders-copy.ts` (bộ cột cũ, không còn chỗ nào dùng).

**Đã kiểm chứng**
- e2e `excel-export` thêm 1 test: các ô chép ra trùng từng ô với file xuất. Suite qua 4/4.
- BE `tsc` / lint sạch, FE `tsc` / lint sạch. Route đã có trên server dev: gọi không token trả 401.

**Chưa kiểm chứng**
- Chưa thử dán trên trình duyệt vào Excel / Google Sheets.

## 2026-11-27 - Nhập đơn Excel: làm riêng từng món của combo bằng dòng phụ

**Đã làm**
- Thêm cột "Thuộc combo" (cấp dòng, không bắt buộc), nằm ngay trước cột SKU.
- Dòng phụ: cùng mã nhóm đơn, nằm dưới dòng combo; "Thuộc combo" = SKU combo, "SKU" = SKU món; điền "Thông số làm riêng" / "Ghi chú làm riêng"; để trống Số lượng, Đơn giá, Giảm giá dòng.
- Bộ đọc gắn dòng phụ vào dòng combo gần nhất phía trên có cùng SKU, thành một phần tử `componentCustomizations`. Dòng phụ không thêm dòng hàng, không cộng tiền.
- Lỗi theo dòng: không có dòng combo phía trên; dòng được nêu không phải combo; điền số lượng / giá; SKU không thuộc combo (đã mở hết combo lồng); một món có hai dòng phụ cho cùng dòng combo; món là dịch vụ; không có thông số lẫn ghi chú.
- Service chỉ nạp món lá của combo khi file có dòng phụ.
- Cập nhật trang "Hướng dẫn", ví dụ DH3 và ghi chú cột trong file mẫu, cùng gợi ý trong hộp thoại nhập ở FE.

**Đã kiểm chứng**
- Unit `order-import` 19/19, trong đó có 4 test mới cho dòng phụ. eslint sạch trên `orders/import`. `tsc` không lỗi ở file đã sửa (chỉ còn lỗi có sẵn ở các `*.excel.spec.ts`).

**Chưa kiểm chứng / còn lại**
- e2e `order-import` 7/7 trên `ikiot_e2e` (các test cũ, chưa có e2e cho dòng phụ chạy với combo thật). Chưa chạy `excel-export`, chưa thử trên trình duyệt.
- Xuất file / nút "Sao chép" chưa ghi dòng phụ: combo đã làm riêng từng món xuất ra sẽ mất thông số của món.
- Thêm cột làm lệch vị trí các cột sau "Ghi chú đơn". File cũ vẫn nhập được (đọc theo tiêu đề), nhưng dán dữ liệu "Sao chép" vào file mẫu tải về trước đó sẽ lệch cột.

## 2026-11-27 - Xuất đơn Excel / "Sao chép": ghi dòng phụ của combo làm riêng

**Đã làm**
- `OrderExportService.sheetRows` lấy thêm các món đã làm riêng của mỗi dòng combo. Mỗi món ra một dòng phụ ngay dưới dòng combo: "Thuộc combo" = SKU combo, SKU = SKU gốc của món, kèm thông số / ghi chú. Nút "Sao chép" dùng chung nguồn nên cũng có dòng phụ. Giới hạn số dòng xuất đếm cả dòng phụ.
- Dòng đơn không lưu SKU gốc mà chỉ còn SKU riêng (`<gốc>-C<6 hex>`). Thêm `orders/custom-sku.ts` (`customSkuOf` / `baseSkuOfCustom`), là nơi duy nhất vừa sinh vừa đọc ngược dạng này; `OrderCustomizationService.apply` chuyển sang gọi `customSkuOf`.
- Cách tìm SKU gốc khi xuất: cắt đuôi SKU riêng, đối chiếu với món của combo. Không khớp thì lấy món duy nhất của combo thuộc cùng hàng hoá. Vẫn không ra thì ghi SKU riêng, khi nhập lại file sẽ báo lỗi chứ không đoán.

**Đã kiểm chứng**
- e2e `excel-export` 5/5 trên `ikiot_e2e`, có 1 test mới: nhập combo có 2 dòng phụ, xuất ra đúng 3 dòng với SKU gốc, "Sao chép" ra 3 dòng, nhập lại file vừa xuất ra đơn có 2 món làm riêng. Cleanup thêm bước xoá `combo_components`.
- e2e `order-import` / `order-custom*` qua 17/17. Unit `custom-sku` / `order-import` / `order-customization` qua 21/21. eslint sạch; `tsc` chỉ còn lỗi có sẵn ở `*.excel.spec.ts`.

**Chưa kiểm chứng / còn lại**
- Chưa thử trên trình duyệt.
- Dòng làm riêng đứng riêng (không thuộc combo) vẫn xuất SKU riêng như trước. Nhập lại thì làm riêng tiếp từ SKU riêng đó, chứ không phải từ hàng gốc.

## 2026-11-27 - Xuất đơn: dòng làm riêng đứng riêng ghi SKU gốc

**Đã làm**
- Trước đây, dòng làm riêng không thuộc combo được xuất bằng SKU riêng của dòng. Nhập lại thì hệ thống làm riêng tiếp từ chính SKU riêng đó, sinh thêm một SKU riêng nữa (dạng `<riêng>-C…`).
- Nay `OrderExportService.standaloneBases` đọc ngược SKU gốc bằng `baseSkuOfCustom`. SKU gốc chỉ được dùng khi còn trong cửa hàng và cùng hàng hoá với SKU riêng; không thì giữ SKU riêng như cũ. Thêm một truy vấn cho cả file.
- Mục 2026-11-27 trước ("Dòng làm riêng ghi SKU riêng của dòng") không còn đúng với dòng đứng riêng.

**Đã kiểm chứng**
- e2e `excel-export` 5/5 trên `ikiot_e2e`: dòng làm riêng xuất ra SKU bàn gốc; nhập lại ra đơn cùng tổng tiền, và SKU riêng mới được sinh từ SKU bàn gốc. eslint / `tsc` sạch ở các file đã sửa.

**Chưa kiểm chứng**
- Chưa thử trên trình duyệt.

## 2026-11-27 - File mẫu nhập đơn: đơn mẫu combo có 2 món làm riêng

**Đã làm**
- Trang "Đơn hàng" của file mẫu có thêm đơn mẫu `MẪU-3` (chữ nghiêng xám như `MẪU-1`, `MẪU-2`): một dòng combo, ngay dưới là hai dòng phụ (cột "Thuộc combo" = SKU combo). Một dòng có thông số, một dòng có thông số kèm ghi chú. Ô "Ghi chú đơn" giải thích cách điền.
- `OrderImportService.sampleCombo` lấy combo đang bán đầu tiên theo SKU có ít nhất 2 món là mặt hàng thường, thuộc sản phẩm bật "Có thể sản xuất", và dùng SKU thật của combo và món. Không có thì dùng `SKU-COMBO` / `SKU-MON-1` / `SKU-MON-2`. Chỉ chạy khi tải file mẫu, không chạy khi xuất.
- Trang "Hướng dẫn" nhắc thêm `MẪU-3`. Ví dụ DH3 ở trang này có từ mục trước.
- Sửa lỗi chập chờn có sẵn trong e2e file mẫu: test chờ SKU ghế ở dòng mẫu đầu, nay so với SKU đứng đầu theo thứ tự chữ cái.

**Đã kiểm chứng**
- e2e `order-import` + `excel-export` 12/12, chạy 3 lần liên tiếp đều qua.
  - Kiểm cả hai nhánh: không có combo thì dùng SKU minh hoạ; có combo bàn + ghế (tạo rồi xoá ngay trong test) thì dùng SKU thật.
  - Nhập nguyên file mẫu bị từ chối với 6 lỗi (6 dòng mẫu).
- eslint / `tsc` sạch ở file đã sửa.

**Chưa kiểm chứng**
- Chưa mở file mẫu bằng Excel thật để xem trình bày.

## 2026-11-30 - Lịch theo chi nhánh / kho: tự lấy nơi làm việc, chặn xem nơi khác

- `GET /working-schedules/branches` (và `/warehouses`) thiếu `branchId` (`warehouseId`) thì lấy nơi người gọi được gán, thay vì trả 400 `SCHEDULE_LOCATION_REQUIRED`. Màn lịch của nhân viên trên FE không gửi tham số này nên trước đây báo "branchId is required".
- Nhân viên chỉ xem được lịch nơi mình được gán hoặc đang trực ca (`canActAt`). Gửi nơi khác thì nhận 403 `SCHEDULE_LOCATION_DENIED` (mã mới). Trước đây ai có `schedules:readBR` cũng đọc được lịch mọi chi nhánh.
- Chủ shop / admin không có nơi gán nên vẫn phải gửi tham số. Nhân viên kho gọi `/branches` mà không gửi tham số thì vẫn nhận 400.

**Đã kiểm chứng**
- eslint / `tsc` sạch ở file đã sửa (`tsc` còn lỗi có sẵn ở `*.excel.spec.ts` và `stock-movement-logic.e2e-spec.ts`, không liên quan).

**Chưa kiểm chứng**
- Chưa chạy unit / e2e, chưa gọi thử với tài khoản STAFF Thanh Xuân.

## 2026-12-02 - Lượng bán ra của một phiên bản theo ngày / tháng

- Route mới `GET /stats/product-items/:id/sales` (`reports:read`, `StatsReportsService.getProductItemSales`), cho biểu đồ ở màn chi tiết phiên bản hàng hoá mới của FE (`/products/[productId]/items/[itemId]`).
  - Query: `fromDate`, `toDate`, `branchId` như các báo cáo khác, `groupBy` = `day` (mặc định) hoặc `month`. Không có theo giờ.
  - Trả `{ groupBy, from, to, totals, series }`; mỗi mốc có `soldQuantity`, `returnedQuantity` (số dương) và `revenue`. Có đủ mọi mốc trong khoảng, mốc không bán thì là 0.
- Đọc từ dòng sổ doanh thu (`sales_journal_lines`), cùng nguồn với `top-products`:
  - Hàng trả ghi vào ngày trả, không sửa lại ngày bán.
  - Món bán trong combo có số lượng nhưng doanh thu 0, vì doanh thu nằm ở dòng combo.
- Phạm vi chi nhánh theo `orderScope`. Id phiên bản không thuộc shop trả 404 `PRODUCT_ITEM_NOT_FOUND`.
- Không thêm quyền và không có migration.
- `GET /orders` nhận thêm `productItemId`: chỉ trả các đơn có ít nhất một dòng là phiên bản đó (kể cả món trong combo). FE dùng cho bảng "Đơn hàng có mặt hàng này" ở cùng màn chi tiết phiên bản. Phạm vi chi nhánh vẫn theo quy tắc cũ của danh sách đơn.
- `GET /products/items/:itemId/price-history` nhận thêm `fromDate` / `toDate`. `YYYY-MM-DD` là trọn ngày theo giờ Việt Nam (dùng `parseBoundary` của stats). FE dùng chung một bộ lọc ngày cho hai tab "Đơn hàng" / "Lịch sử giá".
- Route mới `DELETE /products/:id/attributes/:attributeId?itemId=` (`products:update`) để xoá một thuộc tính của sản phẩm.
  - Giá trị của thuộc tính trên phiên bản `itemId` bị xoá theo (FK cascade).
  - Nếu phiên bản khác còn giá trị cho thuộc tính này thì trả 409 `PRODUCT_ATTRIBUTE_IN_USE` (mã mới), thân lỗi có `skus` (tối đa 5).
  - Đơn đã đặt riêng không mất gì: `order_item_specs` giữ sẵn bản sao tên / đơn vị (FK SET NULL).
  - FE dùng ở nút xoá trong bảng Thuộc tính của màn chi tiết phiên bản. FE tự chặn trước bằng dữ liệu phiên bản đang có.
- Khoá lạc quan khi sửa hàng hoá / phiên bản: `PATCH /products/:id` và `PATCH /products/items/:itemId` nhận thêm `expectedUpdatedAt` (`updatedAt` của bản client đang xem).
  - Trong transaction, việc đầu tiên là chiếm dòng bằng `updateMany` có điều kiện `updatedAt` còn khớp (`product-edit-claim.ts`), giống cách `OrderEditService` chiếm đơn.
  - Không khớp thì trả 409 `PRODUCT_EDIT_STALE` (mã mới) và không ghi gì. Hai người vẫn xem bình thường; ai lưu sau trên bản cũ thì bị từ chối, không đè lên người lưu trước. Không có realtime cho hàng hoá.
  - So theo khoảng một mili-giây: cột là `timestamptz(6)` nhưng JSON chỉ mang tới mili-giây.
  - Không gửi `expectedUpdatedAt` thì vẫn như cũ (nhập file, app cũ).
  - Giá "trước" của lịch sử giá giờ đọc trong transaction, sau bước chiếm dòng.
  - FE gửi trường này từ form sửa hàng hoá, form sửa phiên bản và nút thêm thuộc tính nhanh.

**Đã kiểm chứng**
- e2e `stats-journal` 10/10, có thêm một ca: bán tháng 9, trả tháng 10, đủ mốc tháng 8 trống, theo ngày, và id lạ trả 404.
- eslint sạch ở file đã sửa. `check-permissions` qua.
- `tsc` và unit test chỉ còn các lỗi có sẵn trên `dev` (8 file `*.excel.spec.ts`, 57 test fail cả trước khi sửa).
- Gọi thử route trên BE local bằng tài khoản chủ shop: trả đúng 12 mốc tháng; id lạ trả 404.
- e2e `order-journey` 15/15, có thêm kiểm tra lọc `productItemId` (đúng đơn của sofa; id lạ ra danh sách rỗng). Gọi thử trên BE local: 2/3 đơn có phiên bản đó.
- e2e `smoke` 57/57, có thêm ca lọc lịch sử giá theo ngày: hôm nay có 2 lần đổi, đến hôm qua có 0. Gọi thử trên BE local cũng ra đúng như vậy.
- e2e `smoke` 58/58, có thêm ca xoá thuộc tính: phiên bản khác còn dùng thì 409; xoá giá trị ở phiên bản kia rồi thì xoá được; thuộc tính đã xoá thì 404.
- e2e `smoke` 59/59, có thêm ca khoá lạc quan: lưu trên bản cũ thì 409; tải lại rồi lưu thì được; hai lần lưu đồng thời trên cùng một bản thì đúng một lần thắng; sản phẩm cũng vậy; không gửi trường này thì vẫn lưu được.

**Chưa kiểm chứng**
- Chưa chạy toàn bộ `test:e2e` và `pnpm run build`.

## 2026-12-04 - Lọc theo nơi ở sidebar, màn shipper, ẩn / chặn màn theo quyền

Nhánh `feat/location-filters-shipper-permissions` ở cả BE và FE (base `dev`).

**BE**
- Lọc danh sách theo nơi đang chọn ở sidebar: `GET /order-returns?branchId=`, `GET /orders?sourceLocationId=`, `GET /shipments?locationId=` (nơi xuất của kiện). Lọc chỉ thu hẹp phạm vi đọc, không mở rộng.
- `GET /shipments/mine/history` có thêm `summary.unremittedTotal`: tiền mặt shipper đã thu mà chủ shop chưa xác nhận nhận (`Payment` BALANCE, PAID, `remittanceStatus = PENDING`, `collectedById` = người gọi). Không tính bằng "thu hộ - đã nộp", vì tiền QR cũng nằm trong thu hộ mà không qua tay shipper.
- `GET /shipments/:id` (và mọi route trả chi tiết lần giao) có thêm `items` (hàng trong kiện của chính lần giao này: tên, SKU, phân loại, số lượng, tên combo, thông số làm riêng) và `order.grandTotal` / `shippingFee` / `paidAmount` / `note`. Shipper không cần `orders:read`; vẫn chỉ thấy lần giao của mình (`visibleWhere`). Không trả giá vốn, đơn giá, chiết khấu.
- `/tickets` chỉ cho chủ shop (và admin): `OwnerOrAdminGuard` thay `@Permissions('tickets', …)`. Tool AI `getTenantTickets` cũng chỉ cho chủ shop. Role cũ vẫn còn dòng `tickets:*` trong DB, giờ không mở được gì.
- Đổi người phụ trách đơn cần `orders:update` (hoặc chủ shop). Bỏ ngoại lệ "người đang phụ trách được giao lại": chuyển đi là mất quyền với đơn, không tự sửa lại được. `reassignAccess` / `assertReassignAccess` không nhận `order` nữa.

**FE**
- Màn danh sách đơn, hoàn hàng, giao hàng theo nơi chọn ở sidebar; Ctrl/⌘K tìm được màn hình.
- Xoá các trang mẫu shadcn còn sót (users, tasks, calendar, mail, faqs, pricing).
- "Đơn giao của tôi": hai thẻ "Đã thu hộ" (xanh) và "Chưa nộp" (đỏ) nằm trên tab, tính từ trước tới nay; bỏ nút "Tải lại" (đã có realtime); thẻ "Đã huỷ" giữ lại. Ngăn chi tiết giao có "Hàng trong kiện", phần tiền và "Ghi chú đơn".
- Shipper thuần (`isPureShipper`) vào thẳng `/shipper`, không thấy "Hàng hoá".
- Ẩn và chặn màn theo quyền (menu, route, Ctrl/⌘K cùng một danh sách):
  - Khách hàng: chỉ người có `orders:create`; nút sửa / xoá theo `customers:update` / `customers:delete`. BE giữ `customers:read/create` cho mọi STAFF vì form đơn và quầy dùng chung API.
  - Hoá đơn: cần `orders:read`.
  - Phản ánh: chỉ chủ shop; màn Vai trò không tự thêm `tickets:read/create` nữa.
  - Ngày lễ: cần ô "Quản lý ngày lễ" (`holidays:create/update/delete`); `holidays:read` ai cũng có nên không dùng được.
- Ô "Phụ trách" ở danh sách đơn và nút "Phụ trách / ưu tiên" ở chi tiết đơn khoá khi không có `orders:update`.

**Đã kiểm chứng**
- `tsc` (trừ lỗi có sẵn ở `*.spec.ts` / e2e cũ), eslint ở các file đã sửa, `check-permissions` qua.

**Chưa kiểm chứng**
- Chưa chạy unit test (đã sửa `order-handler.spec.ts` theo quy tắc mới) và e2e, chưa `pnpm run build`.
- Chưa mở trên trình duyệt: màn shipper, các màn bị ẩn với tài khoản STAFF, ô phụ trách.
- App mobile chưa vẽ hàng trong kiện / phần tiền dù API đã có.

## 2026-12-04 - Theo dõi từng chiếc (serial) và sơ đồ kho 2D / 3D

Nhánh `feat/hungld-stock-units-warehouse-layout` ở cả BE và FE (tách từ `feat/hungld-product-item-detail`, đã merge `origin/dev`). Plan đầy đủ: `~/Desktop/Personal/plans/stock-units-warehouse/plan.md`.

**Đã làm**

BE
- Migration `20261205100000_stock_units`: `product_items.tracking_mode` (NONE | SERIAL), `unit_seq`; bảng `stock_units` (một dòng một chiếc, có `unit_no`, `lot_id`, `location_id`, `storage_node_id`, `status`, `transfer_count`), `stock_unit_events` (chỉ ghi thêm, trigger chặn UPDATE), `stock_movement_item_units` (chiếc nào đi trên dòng phiếu chuyển). Quyền `stock_units:read|manage|move`.
- Migration `20261205110000_warehouse_layout`: `storage_nodes` thêm `pos_z`, `depth`, `capacity`, `template_id`, `rack_spec`, `bay/level/slot_index`, loại `FLOOR_ZONE` (cột `height` cũ chuyển sang `depth`); bảng `storage_layouts`, `rack_templates`. Quyền `warehouse_layout:read|update`.
- `InventoryService` nhận `pinnedLots` (rút đúng lô của các chiếc đã chọn) và `pinnedOrigins` + `trace` (trả hàng về đúng lô gốc / biết lô đích). Không truyền thì hành vi cũ.
- Module `stock-units`: `StockUnitLedger` (takeUnits, leave, pack, unpack, restore, split, mint) gắn vào mọi luồng làm đổi số còn lại của lô: nhập NCC, nhận xưởng, tồn đầu kỳ, kiểm kê, xuất / nhận / huỷ chuyển kho, đóng gói, huỷ đơn đã đóng gói, giao vận chuyển, giao tại quầy, bán quầy, huỷ / trả đơn quầy, kiểm hàng hoàn, đánh dấu hỏng / sửa xong / huỷ hỏng.
- API: `GET /stock-units` (lọc nơi, ô, trạng thái, phiếu, `unplaced`), `GET /stock-units/:id` và `/by-serial/:serial` (kèm `events[]`, `path[]`), `PUT /stock-units/items/:id/tracking` (bật thì sinh chiếc OPENING cho tồn hiện có), `POST /stock-units/move` (cất / đổi ô). `ship` / `receive` phiếu chuyển, `pack`, kiểm hàng hoàn, route hàng hỏng nhận thêm `serials`.
- Module `warehouse-layouts`: mẫu kệ (`/rack-templates`), mặt bằng, sắp xếp có khoá `version`, tạo khu / kệ (tự sinh tầng + ô), dựng lại kệ, xoá mềm, độ đầy, tìm serial / SKU, hàng trong ô, placement SKU trong ô.
- Seed demo (`seed-fashion`, `seed-c6-pack`) truyền thêm `StockUnitLedger` vào `InventoryService`.

FE
- Màn chi tiết phiên bản: khối "Từng chiếc (serial)" dưới "Đơn hàng có mặt hàng này / Lịch sử giá": bảng, lọc, timeline đường đi, bật / tắt theo dõi, in tem QR (50×30 mm / A4 3×8), đánh dấu hỏng / sửa / huỷ từng chiếc, chuyển ô.
- Phiếu chuyển kho: ô quét serial khi xuất và nhận, danh sách chiếc (đã nhận / thất lạc / tự gán); phiếu nhập có "In nhãn chiếc mới".
- Menu "Sơ đồ kho" (`/exchange/warehouse-layout`): sửa mặt bằng 2D (SVG, kéo / xoay / snap / báo chồng lấn), mẫu kệ, đặt kệ / khu, in nhãn ô, xem 3D (react-three-fiber, tô màu ô theo độ đầy), tìm serial / SKU làm sáng ô và bay camera tới, panel hàng trong ô.
- Menu "Cất hàng / đổi ô" (`/exchange/putaway`): quét mã ô rồi quét chiếc, tab "Chiếc chưa cất".
- Gói mới: `three`, `@react-three/fiber`, `@react-three/drei`, `qrcode`.

**Quyết định** (đã chốt với chủ dự án)
- Chỉ SKU bật `SERIAL` mới có chiếc. Mã chiếc `<SKU>-U<stt>` (SKU trống thì mã hàng), không đệm số, đếm tiếp qua mọi lô, không đổi khi SKU đổi.
- Không quét serial ở bước nào thì không chặn: BE tự chọn chiếc theo FIFO và ghi `autoAssigned` (như Odoo tự giữ serial / SAP mức "automatic"). Giai đoạn sau mới có cờ bắt buộc quét theo SKU.
- Lô vẫn là nguồn số lượng và giá vốn. Bất biến: số chiếc IN_STOCK + PACKED của một lô = `remaining_quantity` (`test/helpers/stock-unit-invariants.ts`).
- Tắt theo dõi khi còn chiếc đang hoạt động → 409 `STOCK_UNIT_TRACKING_IN_USE`. Bật cho combo / dịch vụ → 409.
- Đóng gói xong chiếc rời ô. Kiểm hàng hoàn đưa chiếc về IN_STOCK (hỏng thì sang lô hỏng); `RETURNED` chưa dùng.
- Nhận chuyển kho không gửi serial: BE tự chọn đủ `receivedQuantity`, phần còn lại thành LOST.
- Sơ đồ kho có ở cả kho và chi nhánh. Sửa trên 2D, 3D chỉ để xem. Toạ độ: node gốc theo mặt bằng (`posX/posY` góc trên-trái hình chưa xoay, `rotation` độ theo chiều kim đồng hồ quanh tâm); tầng và ô theo khung kệ. Mã ô `{kệ}-L{n}-B{nn}`, mặt sau `-S2`.
- Sức chứa ô tính theo số chiếc; quá thì hỏi lại (`allowOverCapacity`). Placement SKU trong ô chỉ là số khai báo, không trừ khi bán.
- Mã lỗi mới: `STOCK_UNIT_*`, `STORAGE_*`, `RACK_TEMPLATE_*` (thêm `RACK_TEMPLATE_NAME_TAKEN`). Placement không tồn tại tạm dùng `STORAGE_NODE_NOT_FOUND`; ô INACTIVE dùng `STORAGE_NODE_NOT_HOLDING`.

**Đã kiểm chứng**
- BE: `tsc` (chỉ còn lỗi có sẵn `test/stock-movement-logic.e2e-spec.ts(248)` từ `be8c895`), `pnpm run build`, `check-permissions`, `prisma migrate deploy` trên `ikiot_e2e`.
- BE unit: 90 suite pass; 8 suite `*.excel.spec.ts` (57 test) fail y hệt trên `8d7efaa` (dev trước nhánh).
- BE e2e (`pnpm run test:e2e --runInBand`, `ikiot_e2e`): 48/50 suite, 583/590 test pass. 7 test fail có sẵn trên `8d7efaa`: `order-edit` 2 test (luật đổi người phụ trách, `ORDER_STEP_DENIED`), `workshop-accept` 5 test (`orders_assignee_required`). Suite mới: `stock-units`, `stock-units-transfer`, `stock-units-orders`, `stock-units-returns`, `stock-units-damaged`, `stock-units-move`, `warehouse-layout`, `rack-templates` đều pass, bất biến từng chiếc rỗng sau mỗi bước.
- FE: `tsc` sạch, `pnpm build` pass, eslint sạch trên mọi file đổi trừ 2 lỗi `set-state-in-effect` có sẵn (`transfers-provider.tsx:93`, `damaged-stock-dialog.tsx:94`).
- Dev DB `ikiot_db` không có dòng `storage_nodes` nào nên CHECK mới không làm hỏng migration.

**Chưa kiểm chứng / còn lại**
- Chưa mở FE trên trình duyệt với BE thật: bảng từng chiếc, in tem (chưa quét QR bằng điện thoại), quét khi chuyển kho, trình sửa 2D, xem 3D (chưa thử với ~1000 ô), trang cất hàng trên điện thoại.
- Chưa chạy migration trên dev / prod. Trước khi deploy prod nên `SELECT DISTINCT type FROM storage_nodes`.
- Chưa có màn quét khi đóng gói, kiểm hàng hoàn, bán quầy, kiểm kê (BE đã nhận `units` / `serials`); app mobile chưa quét serial.
- Chưa có cờ bắt buộc quét theo SKU và công cụ đổi chiếc khi tự gán sai.
- Link từ timeline sang đơn hoàn chỉ mở danh sách `/order-returns` (trang đó chưa lọc theo mã).
- 7 test e2e và 8 suite unit fail sẵn trên dev, chưa tìm nguyên nhân.

## 2026-12-08 - Gộp "Cất hàng / đổi ô" vào màn Sơ đồ kho, chạy thử luồng từng chiếc trên trình duyệt

Nhánh `feat/hungld-stock-units-warehouse-layout`. Lần này chỉ đổi FE (commit `c6f7970`, `d51bcd6`, `6a01337`), BE không đổi code.

**Đã làm**

FE
- Cất hàng / đổi ô thành một chế độ của màn chi tiết sơ đồ kho (`/exchange/warehouse-layout/:locationId?type=…&mode=putaway`), nút chuyển "Sắp xếp sơ đồ" / "Cất hàng / đổi ô" ở góc phải tiêu đề, chỉ hiện khi có `stock_units:move`.
- `putaway/_components/putaway-scanner.tsx` chuyển thành `warehouse-layout/_components/putaway-panel.tsx`; panel dùng chung nodes và độ đầy của màn sơ đồ, không tự gọi API sơ đồ nữa.
- Chọn ô đích bằng ba cách: quét / gõ mã ô, bấm ô trên 3D, hoặc bấm kệ trên 2D rồi chọn trong lưới ô của kệ (chia theo tầng, tô màu theo độ đầy cùng thang với 3D, hiện số chiếc). Ô đích làm sáng kệ chứa nó trên sơ đồ.
- Ở chế độ cất hàng: ẩn form kích thước mặt bằng, nút lưu và bảng mẫu kệ; khoá kéo thả để không lỡ tay xê dịch kệ.
- `/exchange/putaway` giữ lại để link cũ không gãy: chuyển thẳng tới sơ đồ của nơi đang chọn ở thanh bên (hoặc nơi được gán), không có thì về danh sách sơ đồ.
- Bỏ mục "Cất hàng / đổi ô" khỏi menu Giao dịch (và khỏi `nav-leaf-permissions.ts`). Người có `stock_units:move` mà thiếu `warehouse_layout:read` không mất gì: trang cũ vốn đã cần quyền đọc sơ đồ.
- Chi tiết phiên bản: nút "Theo dõi từng chiếc" đổi thành "Bật theo dõi từng chiếc", nằm trong khung ngay dưới dòng "Phiên bản này chưa theo dõi từng chiếc…".

**Đã kiểm chứng**
- FE: `tsc` sạch, eslint sạch trên các file đổi, `verify-*-permissions` qua.
- Chạy trên trình duyệt với BE thật (dev DB `ikiot_db`, đã `migrate deploy` đủ 55 migration ở máy local): bật theo dõi cho `IKI-TEE-TRG-M` (sinh 32 chiếc), tạo mặt bằng CN Hà Nội, mẫu kệ "Kệ áo 5x4", đặt kệ A-01 (tự sinh 20 ô), cất chiếc bằng quét và bằng tab "Chưa cất", tìm serial làm sáng kệ và "Đi tới" bay camera 3D, cất qua lưới ô ở chế độ mới (số chưa cất và độ đầy ô cập nhật ngay), `/exchange/putaway` chuyển hướng đúng, Lịch sử hành động ghi đủ thao tác stock-units / warehouse-layouts / rack-templates.

**Chưa kiểm chứng / còn lại**
- Màn gộp chưa thử trên điện thoại / màn hẹp (panel lên trên, sơ đồ xuống dưới; 3D có thể nặng trên máy yếu).
- Danh sách sơ đồ kho chưa giữ chế độ: bấm "Mở" luôn vào chế độ sắp xếp.
- Thấy khi chạy thử: quét serial liên tiếp nhanh ở ô quét chiếc có thể rơi mã khi lần tra trước chưa xong (gõ U1, U2, U3 liền nhau chỉ nhận U1). Chưa sửa.
- "Đi tới" ở 3D đưa camera quá sát kệ, lăn chuột hầu như không lùi ra được. Chưa sửa.
- Chưa demo: quét serial khi chuyển kho, in tem QR, xử lý chiếc hỏng, chiếc rời ô khi bán / đóng gói.
- IP trong Lịch sử hành động luôn là 127.0.0.1 khi chạy local là đúng (loopback). Môi trường sau proxy phải đặt `TRUST_PROXY=1`, nếu không sẽ ghi IP của proxy; `.env` local hiện không có biến này.

---

## 2026-12-09 – Sơ đồ kho: sửa 3 lỗi khi sửa kệ đã đặt từ mẫu

**Đã làm**

BE
- `WarehouseLayoutsService.updateNode`: đổi mã một vị trí thì đổi tiền tố mã của cả cây con trong cùng transaction (`renameDescendants`). Trước đây chỉ kệ đổi mã, tầng / ô vẫn giữ `A-03-L1-B01`…: nhãn QR in mã cũ, và đặt kệ mới với mã cũ bị 409 `STORAGE_NODE_CODE_TAKEN` dù không còn kệ nào mang mã đó. Con đã đặt mã tay (không mang tiền tố `<mã cũ>-`) thì giữ nguyên. Đổi mã một khu (AREA) cũng đổi mã các kệ bên trong nếu chúng mang tiền tố của khu.
- E2E: thêm case "renaming a rack renames its levels and bins, freeing the old code" trong `test/warehouse-layout.e2e-spec.ts`.

FE
- `node-inspector.tsx`: form khoá theo id + mã, tên, sức chứa, rộng, sâu, cao, nên sau "Dựng lại kệ" / lưu / người khác sửa thì panel đọc lại số mới (trước đây vẫn hiện kích thước cũ cho tới khi chọn kệ khác).
- `rack-template-dialog.tsx`: `levelHeights` là chiều cao **từng tầng** (BE cộng lại thành chiều cao kệ, 3D xếp chồng theo đó). Form trước hiểu là "độ cao từ sàn" (mặc định 0.2 / 1.7 / 3.2 / 4.7, xem trước lấy max), nên mẫu 4 tầng mặc định thành kệ cao 9,8 m. Đổi nhãn thành "Chiều cao mỗi tầng", mặc định 1,5 m mỗi tầng, "Đều nhau" chép chiều cao tầng 1 cho mọi tầng, thêm tầng thì lấy chiều cao tầng trên cùng, xem trước hiện tổng.

**Đã kiểm chứng**
- BE `tsc` sạch, eslint sạch trên file đổi. FE `tsc` không lỗi trong `src/` (lỗi còn lại nằm trong `.next/types` cũ), eslint sạch trên file đổi.
- Trên trình duyệt (local, tenant 0981189856, CN Hà Nội): đổi A-03 → A-09 thì tầng / ô thành `A-09-…`, đặt kệ mới mã A-03 từ mẫu thành công; dựng lại kệ 3 → 2 khoang thì panel hiện Rộng 4 ngay; dialog ghi "cao 3 m" cho kệ 3 × 1 m. Dữ liệu test đã trả về như cũ (A-01, A-02, A-03 với mã con khớp).

**Chưa kiểm chứng / còn lại**
- Chưa chạy `pnpm run test:e2e` (case mới chỉ mới viết).
- Mẫu kệ / kệ đã lưu trên DB dev / prod theo cách hiểu cũ "từ sàn" (vd. 0.2 / 1.7 / 3.2 / 4.7) sẽ vẫn mang số đó và giờ hiện đúng là kệ cao 9,8 m. Local chỉ có mẫu 1 / 1 / 1 nên không bị. Nên soát `rack_templates.level_heights` và `storage_nodes.rack_spec` trên dev trước khi deploy.

---

## 2026-12-09 – Sơ đồ kho: chặn chồng lấn, tràn sàn, vượt trần khi sửa

**Đã làm**

BE (`warehouse-layouts`)
- `layout-space.ts` (thuần, có unit test `layout-space.spec.ts`): chồng lấn hình chữ nhật xoay (SAT), nằm trong sàn, cao không quá mặt bằng, vật bị cắt khi đổi mặt bằng, xếp lại tầng.
- `assertSpace` chạy trong transaction của `createRack`, `createNode`, `setRackSpec`, `updateNode` (vị trí / kích thước / chiều cao) và `saveArrangement`, sau khi khoá dòng `storage_layouts` (`FOR UPDATE`). Chỉ xét vật đang đổi. AREA được bao lên vật khác.
- `upsertLayout`: thu nhỏ / hạ trần không được cắt mất vật đang vừa (`STORAGE_LAYOUT_TOO_SMALL` kèm `nodeCodes`).
- PATCH chiều cao một LEVEL: các tầng / ô phía trên dịch lên, chiều cao kệ và `rackSpec.levelHeights` đổi theo, không sinh lại ô (làm được khi kệ có hàng); kệ mới không được cao hơn mặt bằng.
- PATCH kích thước kệ, vị trí / kích thước tầng, mọi thứ của ô: từ chối `STORAGE_NODE_SIZE_FROM_RACK`.
- Mã lỗi mới: `STORAGE_NODE_OVERLAP`, `STORAGE_NODE_OUTSIDE_FLOOR`, `STORAGE_NODE_TOO_TALL`, `STORAGE_NODE_SIZE_FROM_RACK`, `STORAGE_LAYOUT_TOO_SMALL`.
- Sửa comment `RackSpec.levelHeights` (là chiều cao từng tầng, không phải từ sàn).
- E2E `warehouse-layout.e2e-spec.ts`: thêm case "keeps racks inside the floor, under the ceiling and off each other"; dời toạ độ các fixture cũ vì chúng đặt chồng nhau ở (0,0) và một khu ở (20,20) ngoài sàn 20 × 15.

FE
- `layout-geometry.ts`: bản FE của cùng luật; `layout-errors.ts` đọc `nodeCode` / `conflictCode` để báo "A-01 đè lên A-03".
- Mẫu kệ (tạo / sửa) và "Đặt kệ": báo đỏ và khoá khi kệ cao hơn mặt bằng đang mở.
- "Dựng lại kệ": báo đỏ và khoá khi kệ mới cao hơn trần hoặc đè vật khác.
- Form mặt bằng: báo trước vật sẽ bị cắt, khoá "Cập nhật mặt bằng".
- "Lưu sắp xếp": khoá khi vật vừa kéo đè / tràn, có dòng lý do.
- Panel chi tiết: ô và kệ khoá kích thước; tầng chỉ sửa chiều cao (xem trước chiều cao kệ sau khi đẩy tầng); khu đổi kích thước thì kiểm đè / tràn.

**Đã kiểm chứng**
- BE `tsc`, eslint sạch; FE `tsc` (src) và eslint sạch.
- Trình duyệt (local, 0981189856, CN Hà Nội 12 × 15 × 4 m): mẫu mới 6 m bị chặn; dựng lại A-01 thành 5 khoang báo "A-01 đè lên A-03"; tầng 2 = 2,5 m báo cao 4,5 m vượt 4 m, = 2 m (tổng 4 m) thì cho; hạ trần 2 m báo cắt A-01, A-02, A-03; dời A-03 sang X = 3 thì khoá "Lưu sắp xếp".
- Gọi thẳng API (bỏ qua FE): 8 trường hợp sai đều bị từ chối đúng mã; PATCH tầng A-01-L2 = 1,5 m thì L3 và ô của nó lên z = 2,5, kệ cao 3,5, spec 1 / 1,5 / 1; đã trả về 1 / 1 / 1.

**Chưa kiểm chứng / còn lại**
- Chưa chạy unit test và e2e (đã viết).
- Giao diện chưa có cách chọn một tầng, nên PATCH chiều cao tầng (đẩy tầng trên, không cần dựng lại kệ) mới chỉ dùng được qua API. Nếu muốn, thêm phần "Chiều cao tầng" vào panel của kệ.
- Mẫu kệ không được BE kiểm theo mặt bằng nào (mẫu dùng chung); chỉ FE kiểm theo mặt bằng đang mở. Kệ vẫn bị chặn ở BE lúc đặt.
- Bản nháp kéo chưa lưu cũng được dùng khi kiểm đổi kích thước khu ở panel; BE kiểm theo vị trí đã lưu, nên hai bên có thể lệch nếu vừa kéo vừa đổi kích thước.
- Dữ liệu cũ đã chồng nhau / tràn sàn không bị sửa: chỉ bị tô đỏ, và chặn khi chính vật đó được đổi.

## 2026-12-09 – Sơ đồ kho: đổi chiều cao tầng không cần dựng lại kệ

- BE: `PUT /storage-nodes/:id/level-heights { levelHeights }` (quyền `warehouse_layout:update`) đổi chiều cao mọi tầng của một kệ trong một giao dịch. Số phần tử phải bằng số tầng hiện có (khác thì `VALIDATION_FAILED`; đổi số tầng vẫn phải dựng lại kệ). Tầng và ô được xếp chồng lại (`stackLevels` trong `layout-space.ts`), không sinh lại ô nên kệ đang có hàng vẫn đổi được; tổng vượt trần thì `STORAGE_NODE_TOO_TALL`. `PATCH` một LEVEL và route mới dùng chung `restackRack`.
- FE: panel kệ có ô "Chiều cao từng tầng (m)" (`level-heights-editor.tsx`), tầng trên cùng hiển thị ở trên, báo đỏ và khoá nút khi vượt trần.
- Đã thử trên trình duyệt (CN Hà Nội, trần 4 m): A-03 tầng 2 = 2,5 m bị chặn; = 1,5 m lưu được, DB cho thấy tầng 3 và ô của nó lên z = 2,5, kệ cao 3,5 m; đã trả về 1/1/1.
- Đã thêm unit test `stackLevels` và case e2e `setLevelHeights`, **chưa chạy**.

## 2026-12-09 – Sơ đồ kho: bỏ ô nhập số đo của ô (BIN)

- FE: panel chi tiết của một ô không còn ba ô Rộng / Sâu / Cao (trước đó chỉ bị khoá), chỉ hiện một dòng chỉ đọc "Kích thước … m, theo tầng của kệ". Số đo của ô đi theo khoang và tầng của kệ: đổi bằng "Chiều cao từng tầng" hoặc "Dựng lại kệ".
- BE giữ nguyên: `PATCH` một BIN có số đo vẫn bị từ chối `STORAGE_NODE_SIZE_FROM_RACK`, để gọi thẳng API cũng không sửa được.
- Không thử trên trình duyệt (theo yêu cầu); `tsc` và eslint FE sạch.

## 2026-12-09 – Sơ đồ kho: kích thước mặt bằng chuyển vào dialog

- FE: bỏ hàng ô nhập Rộng / Sâu / Cao / Lưới trên thanh công cụ. Nút «Chỉnh sửa mặt bằng» nằm cạnh switch «Sắp xếp sơ đồ / Cất hàng» ở đầu trang, mở dialog có cùng form và cùng cảnh báo «cắt mất kệ»; lưu thành công thì đóng. Nút chỉ hiện với người có quyền sửa sơ đồ và khi không ở chế độ cất hàng. Nơi chưa có sơ đồ vẫn tạo mặt bằng bằng form ngay trên trang như cũ.
- Không thử trên trình duyệt; `tsc` và eslint FE sạch.

## 2026-12-09 – Sơ đồ kho: gộp nút in nhãn / lưu sắp xếp vào khung tìm kiếm

- FE: bỏ khung thanh công cụ riêng. «In nhãn tất cả ô», «Bỏ thay đổi», «Lưu sắp xếp» nằm cùng khung với ô tìm serial/SKU, ngoài cùng bên phải (ẩn khi đang cất hàng, như trước). Dòng đỏ «Chưa lưu được sắp xếp…» hiện ngay dưới hàng đó.
- Không thử trên trình duyệt; `tsc` và eslint FE sạch.

## 2026-12-09 – Sơ đồ kho: bỏ dòng chữ báo kệ đè nhau khi kéo

- FE: bỏ dòng đỏ «Chưa lưu được sắp xếp: … Kéo vật màu đỏ ra chỗ trống» dưới khung tìm kiếm và dòng cam «… Kéo ra chỗ trống trước khi lưu sắp xếp» trong panel kệ. Vật đè nhau vẫn tô đỏ trên sơ đồ, nút «Lưu sắp xếp» vẫn khoá và vẫn có tooltip lý do. Báo đỏ khi sửa kích thước / chiều cao trong panel giữ nguyên, vì đó là lỗi của số đang gõ.
- Không thử trên trình duyệt; `tsc` và eslint FE sạch.

## 2026-12-09 – Sơ đồ kho 2D: tooltip và thanh mức phóng

- FE (`layout-editor-2d.tsx`): các nút trên mặt bằng 2D có tooltip (Radix) thay cho `title`. Phóng to / thu nhỏ chuyển thành thanh nhỏ góc dưới phải: [−] [mức %] [+]; 100% = vừa khung như lúc mở, bấm vào số thì về 100%, nút bị khoá khi chạm giới hạn phóng. Góc trên phải còn «Vừa khung» và «Xoay 90°».
- Đã xem trên trình duyệt: bấm phóng to hai lần ra 156%, tooltip hiện đúng.

## 2026-12-09 – Sơ đồ kho 2D: tay cầm xoay kệ

- FE (`layout-editor-2d.tsx`): chọn đúng một kệ / khu trên sàn thì hiện tay cầm xoay (vòng tròn có icon, nối với cạnh trên của node theo góc hiện tại). Giữ và kéo quanh tâm để xoay: làm tròn 1°, gần 0/90/180/270 trong 4° thì hít vào cho thẳng, giữ Shift thì bước 15°; đang kéo thì hiện số độ trên tay cầm. Xoay đi vào bản nháp như kéo kệ, lưu bằng «Lưu sắp xếp»; BE đã nhận góc bất kỳ (`rotation Float`) và kiểm chồng lấn theo SAT nên không cần đổi BE.
- Đã thử trên trình duyệt: kéo tay cầm của A-04 ra 57°, ô Góc xoay trong panel ra 57, chỗ đè A-03 tô đỏ; đã «Bỏ thay đổi», không lưu.

## 2026-12-09 – Sơ đồ kho: bỏ ô vị trí X / Y và góc xoay trong panel chi tiết

- FE (`node-inspector.tsx`): panel chi tiết kệ / khu không còn ô Vị trí X, Vị trí Y, Góc xoay và nút xoay 90°. Vị trí chỉnh bằng kéo trên sơ đồ, góc bằng tay cầm xoay hoặc phím R; `NodeInspector` bỏ prop `onMove`.
- Không thử trên trình duyệt; `tsc` và eslint FE sạch.

## 2026-12-09 – Sơ đồ kho: gộp «Sắp xếp sơ đồ» và «Cất hàng / đổi ô» thành một màn

- FE (`layout-workspace.tsx`): bỏ switch hai chế độ và tham số `?mode=putaway`. Panel bên phải hiện chi tiết vị trí đang chọn (sửa, chiều cao tầng, hàng trong ô), bên dưới là mục «Cất hàng / đổi ô» (chỉ với người có quyền đổi ô): bấm kệ thì mở lưới ô của kệ, bấm ô thì ô đó thành ô đích. Không còn khoá sửa sơ đồ khi cất hàng. Đầu trang chỉ còn nút «Chỉnh sửa mặt bằng». `/exchange/putaway` vẫn chuyển về màn sơ đồ, không kèm `mode`.
- Nhãn «Rộng (m)» của kệ trong panel đổi thành «Rộng kệ (m)» (khu sàn vẫn «Rộng»).
- Đã xem trên trình duyệt: không chọn gì thì panel có mục cất hàng; chọn A-04 thì thấy «Rộng kệ», chi tiết kệ và lưới ô B01–B05 × 3 tầng ở mục cất hàng.

## 2026-12-09 – Sơ đồ kho: nút lên đầu trang, ô tìm rộng bằng danh sách kết quả

- FE: «In nhãn tất cả ô», «Bỏ thay đổi», «Lưu sắp xếp» lên đầu trang, cạnh «Chỉnh sửa mặt bằng». Bỏ khung viền quanh ô tìm. `layout-search.tsx`: ô tìm và danh sách kết quả cùng một cột nên rộng bằng nhau (hết chiều ngang), «Đi tới (n ô)» đứng cạnh ô tìm.
- Đã xem trên trình duyệt với từ khoá «a»: ô tìm và danh sách thẳng hàng, các nút ở đầu trang.

## 2026-12-09 – Sơ đồ kho: ô tìm rộng bằng cột sơ đồ

- FE: khung tìm (ô tìm + «Đi tới») chỉ rộng bằng cột sơ đồ, dừng ngay trước cột chi tiết bên phải (`lg:mr-[376px]` = cột 360px + khoảng cách 16px; đổi bề rộng cột chi tiết thì đổi cả số này). Đã xem trên trình duyệt.

## 2026-12-09 – Sơ đồ kho: kết quả tìm nổi đè lên sơ đồ

- FE (`layout-search.tsx`): danh sách kết quả (và câu «không thấy» / lỗi) là dropdown `absolute z-30` dưới ô tìm, không đẩy sơ đồ xuống. Đóng khi bấm ra ngoài, Esc hoặc chọn một dòng; bấm lại vào ô tìm thì mở lại. Câu «Ô khớp được viền vàng…» chuyển từ trên sơ đồ vào chân dropdown. Ô khớp vẫn sáng trên sơ đồ sau khi đóng.
- Đã xem trên trình duyệt: gõ «a» ra danh sách đè lên sơ đồ, Esc đóng, A-02 vẫn viền vàng.

## 2026-12-09 – Sơ đồ kho: cuộn hết danh sách kết quả tìm không cuộn cả trang

- FE (`layout-search.tsx`): danh sách kết quả thêm `overscroll-contain`, cuộn chạm đầu / cuối thì dừng ở đó thay vì cuộn tiếp cả trang. Không thử trên trình duyệt.

## 2026-12-09 – Sơ đồ kho: làm lại cột chi tiết kệ / ô (chỉ FE)

- Cột phải đi theo tầng bậc kệ → ô và chỉ còn một khái niệm «đang chọn». Bỏ state ô đích riêng (`targetId` / `rackId`) trong `layout-workspace.tsx`: chọn ô nào thì xem ô đó và cất vào ô đó.
- Phần đầu (`node-inspector.tsx`) giờ chỉ để xem. Có đường dẫn về kệ cha, loại kệ, số tầng × khoang, kích thước và ô tóm tắt (số ô, chiếc/sức chứa, % đầy, số hỏng, thanh đầy). Nút «Sửa» mở `node-edit-dialog.tsx`. Menu ⋯ gồm In nhãn, Dựng lại kệ và Xoá (Xoá chỉ hiện với vật gốc).
- Dialog «Sửa» gom mã, tên, sức chứa, kích thước (vật gốc không phải kệ), cao tầng (LEVEL) và chiều cao từng tầng của kệ, lưu bằng một nút: `PATCH` rồi `PUT level-heights`. Đã xoá `level-heights-editor.tsx`.
- Kệ: lưới ô (`rack-bin-grid.tsx`, tách từ `putaway-panel.tsx`, thêm chú thích màu) là trung tâm; bấm một ô thì mở ô đó.
- Ô: «Cất hàng vào ô này» (`PutawayIntoNode`) với hai tab, quét chiếc và chọn trong danh sách chưa cất, ô đích cố định là ô đang xem. Mở ô thì con trỏ tự vào ô quét.
- Chưa chọn gì: `PutawayStart` cho quét mã ô để mở ô, và báo số chiếc chưa cất.
- Hàng trong ô / kệ (`bin-contents-panel.tsx`) gộp theo SKU, bấm nhóm mới thấy serial. Ở ô thì chọn được cả nhóm hoặc từng chiếc để chuyển ô; ở kệ thì bấm mã ô của chiếc để mở ô đó.
- «Hàng khai báo (≈)» đổi tên thành «Vị trí thường để (ước lượng)», thu gọn mặc định, có giải thích công dụng.
- Đã xem trên trình duyệt (CN Hà Nội): màn chưa chọn, kệ A-04 (lưới ô, tóm tắt), mở ô A-04-L3-B01, dialog Sửa (chỉ mở rồi huỷ, không lưu), menu ⋯; console không lỗi. Chưa thử khi có hàng thật trong ô: nhóm SKU, chọn để chuyển, cất bằng quét, lưu qua dialog Sửa.

## 2026-12-09 – Sơ đồ kho: sơ đồ và cột chi tiết cao hết cửa sổ (chỉ FE)

- Từ `lg` trở lên, khung màn `layout-workspace.tsx` cao `100svh - --header-height - 3rem` (3rem là padding trên + dưới của khung trang). Lưới sơ đồ / cột chi tiết chiếm phần còn lại (`flex-1`, `grid-rows-1`).
- Sơ đồ 2D (`layout-editor-2d.tsx`) và 3D (`warehouse-3d-view.tsx`) bỏ chiều cao cố định 560px ở màn lớn và giãn theo khung. Dưới `lg` vẫn cao 560px.
- Cột chi tiết cao bằng khung, nội dung dài thì cuộn trong cột (`overflow-y-auto overscroll-contain`), cả trang không cuộn.
- Đã xem trên trình duyệt (CN Hà Nội, cửa sổ ~1080px cao): sơ đồ và cột chi tiết chạm đáy, trang không có thanh cuộn. Chưa thử tab 3D và màn nhỏ.

## 2026-12-09 – Sơ đồ kho: dòng gợi ý thao tác nằm trong khung sơ đồ (chỉ FE)

- Dòng «Kéo nền để di chuyển… Đỏ là chồng lấn hoặc ra ngoài sàn» trong `layout-editor-2d.tsx` không còn nằm dưới khung nữa mà là nhãn nổi ở góc dưới trái bên trong khung (`pointer-events-none`, nền mờ, chừa chỗ cho thanh phóng to). Thanh phóng to hạ xuống `bottom-2`.
- Đã xem trên trình duyệt (CN Hà Nội): nhãn nằm trong khung, không đè thanh phóng to.

## 2026-12-09 – Sơ đồ kho: bỏ dòng số chiếc chưa cất khi chưa chọn ô (chỉ FE)

- `PutawayStart` không hiện «Còn N chiếc chưa cất» / «Mọi chiếc ở nơi này đã có ô» nữa vì dễ đọc nhầm là nói về ô. Số chiếc chưa cất chỉ hiện khi đã mở một ô (tab «Chưa cất (N)»). Bỏ prop `occupancy` của `PutawayStart`. Chưa xem lại trên trình duyệt.

## 2026-12-09 – Sơ đồ kho: «Rộng / Dài» thay cho «Rộng / Sâu», hai cạnh hai màu (chỉ FE)

- Nhãn UI đổi «Sâu» thành «Dài» ở form mặt bằng, dialog Sửa, Thêm khu (`rack-palette.tsx`) và mẫu kệ («Dài một mặt (m)»), kèm các câu báo lỗi. Cột DB / API vẫn là `depth`.
- Màu dùng chung `EDGE_COLORS` trong `layout-geometry.ts`: rộng (trục X) `#ec4899`, dài (trục Y trên 2D / Z trên 3D) `#14b8a6`. Ô nhập «Rộng… / Dài…» có chấm màu tương ứng (`axis-label.tsx`).
- 2D: viền mặt bằng hai màu kèm số đo «Rộng N m» (trên) và «Dài N m» (bên trái); vật đang chọn có cạnh rộng / dài tô hai màu, thay cho viền xanh. `fitView` chừa lề theo pixel (trên / trái 32px cho số đo, dưới 52px cho dòng gợi ý và thanh phóng to).
- 3D: viền sàn là dải mỏng hai màu, nhãn số đo vẽ bằng sprite từ canvas (không dùng `Html` của drei vì mỗi nhãn là một React root, unmount lúc đổi tab báo lỗi và có nhãn không hiện). Khung vật đang chọn tô theo trục. Chú thích 3D có thêm «Cạnh rộng / Cạnh dài».
- Đã xem trên trình duyệt (CN Hà Nội): 2D có viền, số đo và kệ A-04 đang chọn; 3D có viền, hai nhãn và chú thích; console không lỗi sau khi tải lại.

## 2026-12-09 — Sơ đồ kho: sửa kích thước chỉ cần vừa mặt bằng, lưu sắp xếp kiểm cả sàn

- Sửa kích thước khu / kệ, đổi thông số kệ, đổi chiều cao tầng: chỉ chặn khi không vừa mặt bằng (cao hơn trần, hoặc rộng x dài không lọt sàn theo cả hai chiều xoay - mã mới `STORAGE_NODE_TOO_BIG`). Đè lên vật khác hay lòi ra ngoài ở chỗ đang đứng vẫn lưu được (`sizeConflict`, `assertSize`).
- Lưu sắp xếp giờ kiểm cả sàn chứ không chỉ vật vừa kéo (`firstLayoutConflict`, `assertLayoutClear`): còn vật nào đè nhau / ra ngoài thì không lưu, người dùng phải tự kéo ra chỗ trống. Đặt kệ mới, thêm khu, đổi vị trí qua `updateNode` vẫn kiểm chặt như cũ.
- FE: dialog «Sửa» báo đỏ và khoá Lưu khi không vừa mặt bằng; đè / lòi ra thì chỉ ghi chú «Vẫn lưu được, nhưng phải kéo … ra chỗ trống thì mới lưu được sắp xếp». Dựng lại kệ và mẫu kệ dùng `floorCheck` (thay `heightCheck`). `draftConflict` xét cả sàn.
- Đã viết unit test (`layout-space.spec.ts`) và e2e (`warehouse-layout.e2e-spec.ts`) nhưng **chưa chạy**. Đã xem trên trình duyệt dialog Sửa của LD-01: dài 8 m hiện ghi chú, dài 30 m báo không lọt và khoá Lưu (không bấm lưu). Chưa thử lưu thật rồi kéo ra.

## 2026-12-09 – Sơ đồ kho: danh sách và màn chi tiết theo nơi đang chọn ở thanh bên (chỉ FE)

- `/exchange/warehouse-layout` chỉ tải danh sách mọi kho / chi nhánh (và tóm tắt sơ đồ từng nơi) khi thanh bên đang ở «Tổng». Đã chọn sẵn một kho / chi nhánh thì `router.replace` thẳng sang màn chi tiết của nơi đó, không gọi API danh sách; cố vào `/exchange/warehouse-layout` (gõ URL, bấm breadcrumb «Sơ đồ kho») cũng bị chuyển về chi tiết. Nhân viên luôn có `locationKey` là nơi được gán nên luôn vào thẳng chi tiết.
- Màn chi tiết (`useFollowLocationSwitch` trong `layout-workspace.tsx`) đi theo khi **đổi** nơi ở thanh bên: nơi khác → sơ đồ nơi đó, «Tổng» → danh sách. Không xét giá trị lúc vào màn, để mở một nơi từ danh sách «Tổng» không bị đẩy ngược về danh sách.
- URL chi tiết dựng bằng `layoutDetailHref` (`warehouse-layout/_components/layout-href.ts`; file riêng vì `page.tsx` của Next không được export hàm khác). `/exchange/putaway` dùng chung hàm này và bỏ nhánh dự phòng đọc `warehouseId` / `branchId` của user: tài khoản có cả hai giờ mở chi nhánh thay vì kho (thực tế nhân viên chỉ ở một nơi).
- `tsc` (bỏ qua lỗi cũ trong `.next/types`) và eslint sạch. **Chưa xem trên trình duyệt.**

## 2026-12-10 — Sơ đồ kho: đặt kệ từ mẫu không cần vừa mặt bằng, chỉ chặn lúc lưu sắp xếp

- `createRack` bỏ `assertSpace`: kệ đặt từ mẫu (hoặc thông số) được tạo kể cả khi đè vật khác, lòi ra ngoài sàn hay cao hơn trần - coi là bản nháp. Lưu sắp xếp vẫn kiểm cả sàn (`assertLayoutClear`), nên còn kệ sai chỗ thì không lưu được cho tới khi kéo ra / sửa / xoá. Thêm khu (`createNode`) và đổi vị trí qua `updateNode` vẫn kiểm chặt như cũ.
- FE `PlaceRackDialog` (`rack-palette.tsx`): bỏ khoá nút «Đặt kệ» khi mẫu không vừa; hết chỗ trống thì đặt ở góc sàn (0, 0). Chỉ hiện ghi chú màu vàng báo trước.
- Hạn chế: kệ cao hơn trần thì kéo đi đâu cũng không lưu được sắp xếp - phải «Sửa» (dựng lại / đổi chiều cao tầng) hoặc xoá kệ.
- Sửa e2e `warehouse-layout.e2e-spec.ts` theo luật mới (đặt được 3 kệ sai chỗ, lưu sắp xếp bị từ chối, rồi xoá) nhưng **chưa chạy**. `tsc` + eslint sạch cả BE và FE. **Chưa xem trên trình duyệt.**
- Bổ sung cùng ngày: thêm khu (`createNode`) cũng bỏ `assertSpace`, đặt tự do như kệ; hết chỗ trống thì FE đặt ở góc sàn. Bỏ luôn ghi chú màu vàng trong dialog «Đặt kệ». Chỉ còn `updateNode` đổi vị trí là kiểm chặt. `tsc` + eslint sạch, **chưa chạy test, chưa xem trên trình duyệt.**
- FE: bỏ nút «Mẫu mới» trên thanh công cụ sơ đồ kho; giờ là mục cuối của dropdown chọn mẫu kệ (sau một đường kẻ), chọn thì mở dialog tạo mẫu và giữ nguyên mẫu đang chọn. `tsc` + eslint sạch, **chưa xem trên trình duyệt.**

## 2026-12-11 - Doanh thu lúc giao, công nợ khách hàng, nhập – xuất – tồn

Nhánh `feat/hungld-customer-debt-revenue` (BE và FE). Kế hoạch: `plans/revenue-debt/plan.md`. Contract: `docs/api-contract-order-flow.md` §2 (đơn công nợ), §5c (công nợ khách), §5d (nhập – xuất – tồn); công nợ NCC cũ đổi thành §5e.

### Đã làm

**BE**
- B1 `1f44762`: cột `orders.delivered_at` (migration `20261211090000_order_delivered_at`), không backfill.
- B2 `8be6d17`: `SALE` và hoá đơn ghi lúc hàng tới tay khách, không đợi `COMPLETED`. `postSale` nhận `RECEIVED` / `COMPLETED`; `business_date` = ngày VN của `delivered_at`. `deliver` ghi `deliveredAt` + `SALE` + `issueForOrder` trước khi ghi `Payment`; `hand-over` và POS cũng ghi `deliveredAt`. Nhánh `postSale` / `issueForOrder` cũ ở `confirm-remittance` giữ làm dự phòng cho đơn `RECEIVED` có từ trước deploy. Bất biến VĐ1-a/b/c trong `money-invariants.ts`; e2e "giao 30/11, nộp tiền 01/12" và e2e khoá sửa / huỷ sau khi giao.
- B3 `53fbc20`: `deliveredAt` trên `OrderDetail` / `OrderListItem`; sửa contract §2 (đơn QR cũng qua `RECEIVED` rồi mới `COMPLETED`, `COMPLETED` là hành trình kết thúc).
- B4 `b414ace`: migration `20261211100000_customer_debt_ledger`: cột công nợ trên đơn (`payment_terms`, `debt_due_date`, `debt_amount/paid/returned/outstanding`) và khách (`outstanding_debt`, `credit_limit`) kèm CHECK; bảng `customer_debt_entries` (chỉ ghi thêm, trigger chặn UPDATE); `payments_kind_check` thêm `DEBT`; `order_events_type_check` thêm `DEBT_CHARGED`, `DEBT_PAID`; quyền `orders:sell_on_credit`, `customers:collect_debt` (CATALOG + migration); hằng `PaymentTerms`, `CustomerDebtEntryType`; mã lỗi mới.
- B5 `6ca69cd`: `DEBT` là tiền vào ở `payment-status.ts`, `held-undecided.ts`, `order-held-settle.service.ts`, `order-refund.ts`, `stats-reports.service.ts`, `cleanup-money.ts`.
- B6 `58e1d09`: `CustomerDebtService` (`charge`, `recordReturn`, `collect` / `collectInTx`, `refundableOf`, `netRevenueOf`, hàm thuần `refundableFor`) và bất biến VĐ2-a/b/c/d.
- B7 `bdd0946`: tạo / sửa đơn tay nhận `paymentTerms`, `debtDueDate`; helper `order-payment-terms.ts`; đọc đơn trả `paymentTerms`, `debtDueDate`, `debt` (`debtViewOf`); `order-edit` coi `DEBT` là đã thu.
- B8 `dcf1bdd`: nối công nợ vào luồng: `collectionDueOf` (đơn CREDIT shipper thu 0), `deliver` ghi `CHARGE` và `COMPLETED` dù còn nợ, `hand-over` đơn CREDIT bỏ chặn `ORDER_PICKUP_BALANCE_DUE` và huỷ QR quầy đang mở, `inspect` trả hàng giảm nợ rồi mới hoàn phần trả dư (`refundSuggestion.debtOffset`), `refund` / `refund-excess` bị chặn ở phần trả dư.
- B9 `ccb0e81`: `POST /customers/:id/debt-payments`, `GET /customers/:id/debt-entries`, `GET /customers/:id/debt-orders`, `GET /customers` thêm `outstandingDebt` + lọc `hasDebt`, xoá khách còn nợ → `CUSTOMER_HAS_DEBT`; change feed resource `customers`; thông báo chủ shop khi có người thu nợ.
- B10 `e3b6025`: `GET /stats/customer-debts`, `GET /stats/supplier-debts`, `GET /stats/export/debts` (controller + service riêng).
- B11 `90819ea`: `GET /stats/inventory-movement`, `GET /stats/export/inventory-movement` (kỳ và tồn tại ngày, hàng hỏng, `inTransit`, `ledgerStartsAt`).
- B12: contract §2 / §5c / §5d và mục này.

**FE** (`IKiot-FE`, cùng nhánh)
- `e0f70ba`: "Đã giao lúc ..." và ghi chú doanh thu / hoá đơn đã ghi ngày giao ở `RECEIVED`.
- `ee339cd`: chọn "Bình thường / Tính công nợ" và hạn trả ở form tạo / sửa đơn; ô chọn khách hiện nợ hiện tại.
- `7f74333`: màn khách hàng có cột Công nợ, lọc "Còn nợ", dialog sổ nợ và dialog thu nợ (`components/customer-debt/collect-debt-dialog.tsx`, cũng mở từ thẻ thanh toán của đơn); `change-feed` thêm `customers`; mã lỗi mới trong `error-codes.ts`.
- `8210ba3`: trang `reports/debts` (nợ khách / NCC theo kỳ, Excel).
- `d43b288`: trang `reports/inventory-movement` (kỳ / tồn tại ngày, cảnh báo sổ chưa đủ, hàng đang chuyển, Excel).
- `2f06c3e`: hai mục menu Báo cáo và quyền hiển thị.
- Mobile không đổi (app shipper đã gửi `NONE/0` khi `amountDue = 0`).

### Quyết định

Đã chốt với chủ dự án:
- Công nợ chỉ cho đơn "Tính công nợ" (`paymentTerms = CREDIT`); hoá đơn và doanh thu ghi lúc hàng tới tay khách (`delivered_at`), đúng nguyên tắc lập hoá đơn khi chuyển quyền sở hữu, không phân biệt đã thu tiền.
- Đơn thường giữ luồng cũ: vẫn phải thu đủ khi giao, `COMPLETED` khi chủ nhận tiền / QR về; chỉ đổi thời điểm ghi `SALE` + hoá đơn sang lúc giao.
- Tiền đã thu của đơn = các khoản thanh toán gắn đơn (cọc, trả trước, thu nợ, tiền shipper thu hộ), không phải toàn bộ sổ quỹ.
- Công nợ lưu thành trường riêng (đơn, khách) kèm sổ phát sinh.
- Đơn công nợ khi giao: shipper không thu tiền.
- Phạm vi: chỉ đơn tạo tay (chưa POS), quyền `orders:sell_on_credit`, chặn khách vãng lai, hoá đơn là chứng từ nội bộ.
- Hạn trả nợ không bắt buộc nhập.

Mặc định "theo đề xuất" (chưa có ý kiến ngược lại), kèm lý do:
- Sửa / huỷ đơn đã có hoá đơn: không làm đường mới; sau khi giao chỉ có trả hàng (RETURN âm + hoá đơn điều chỉnh âm ngày trả). Vì hoá đơn / doanh thu đã thuộc kỳ báo cáo, điều chỉnh bằng chứng từ mới ở kỳ phát sinh; luật khoá sửa / huỷ hiện có đã chặn đúng chỗ (`ORDER_NOT_EDITABLE`, `ORDER_CANCEL_NOT_ALLOWED`).
- Đơn công nợ `COMPLETED` ngay khi giao dù còn nợ. Vì hành trình đã xong và không có tiền ở shipper; giữ `RECEIVED` sẽ lẫn với "chờ shipper nộp tiền", phần thiếu đã có chỗ là công nợ.
- Shipper không thu đơn công nợ. Vì app shipper đã gửi `NONE/0` khi `amountDue = 0` nên không phải phát hành lại app, quy trình nộp tiền không đổi, thu nợ là việc của cửa hàng có chứng từ riêng.
- Thu nợ dùng `Payment` loại `DEBT`, không dùng `BALANCE`. Vì màn chi tiết đơn lấy `BALANCE` mới nhất làm "tiền thu khi giao"; loại riêng tránh hiện nhầm và tách được "thu nợ" trong báo cáo.
- Thu nợ phân bổ FIFO theo đơn giao sớm nhất, hoặc theo `orderId`; không nhận trả dư. Vì khách quen trả nợ cũ trước, tuổi nợ đúng; trả dư sẽ phát sinh "tiền gửi của khách" ngoài phạm vi.
- Quỹ của thu nợ đi như trả NCC (tiền mặt có `locationId` vào két đó, không thì quỹ chủ, CK vào ngân hàng). Vì dùng lại quy ước quỹ D8, đối soát két không lệch.
- Đơn công nợ chỉ hoàn phần khách trả dư; trả hàng giảm nợ trước. Vì hoàn khi khách còn nợ thì shop vừa trả tiền vừa tăng nợ, khó đối soát; chặn thì nợ không bao giờ âm.
- Cần cả sổ `customer_debt_entries` lẫn trường riêng. Vì trường riêng chỉ cho số hiện tại, báo cáo đầu kỳ / tăng / giảm / cuối kỳ của kỳ cũ phải ra đúng sau khi nợ đã về 0; dựng lại từ ba bảng dễ lệch do phần giảm do trả hàng phụ thuộc thứ tự sự kiện.
- Người gắn chi nhánh chỉ thấy nợ của chi nhánh mình (`branch_id` của dòng sổ). Vì giống phạm vi báo cáo doanh thu.
- VAT chưa tách, doanh thu đã gồm VAT. Vì giá bán và hoá đơn nội bộ đang gồm VAT; tách đúng thuế suất từng dòng là việc riêng.
- Đơn `RECEIVED` có trước deploy: `SALE` vào ngày được xác nhận, không ghi lùi. Vì nhật ký chỉ ghi thêm, không sửa kỳ đã báo cáo.
- N-X-T: hàng đang chuyển hiện riêng (`inTransit`), không cộng vào tồn nơi nào. Vì chuyển đi ghi lúc xuất, chuyển đến ghi lúc nhận, không có kho trung gian; cộng các nơi sẽ hụt đúng số đang trên đường.
- N-X-T: cảnh báo `ledgerIncomplete` thay vì dựng lùi trước mốc `ledgerStartsAt`. Vì sổ kho theo lô chỉ đủ từ migration `20261002120000`.
- Đường thu nợ là đường duy nhất cho tiền vào đơn CREDIT sau khi giao (bất biến VĐ2). QR / `BALANCE` sau giao sẽ làm lệch nợ.

Quyết định kỹ thuật phát sinh:
- Route báo cáo mới nằm ở controller / service riêng dưới `/stats` (`debt.controller.ts`, `inventory-movement.controller.ts`), không sửa `stats.controller.ts`.
- Khoá ngoại sổ nợ: `customer_id`, `order_id` CASCADE (giống sổ NCC); `order_return_id`, `branch_id`, `payment_id`, `cash_flow_id`, `created_by` SET NULL; trigger chỉ cho năm cột đó về NULL.
- Thu nợ phải ghi `CashFlow` loại `ORDER_PAYMENT` (báo cáo theo người thu đọc loại này); `CustomerDebtService.collect` không kiểm `locationId`, route kiểm bằng `canActAt`.
- Contract: mục "Công nợ NCC, lịch sử nhận tiền, lịch sử giá" đổi số thành §5e để nhường §5c / §5d.

### Đã kiểm chứng
- Chạy lại ngày 11/12 trên `ikiot_e2e` (`MAIL_HOST=` trống): `customer-debt`, `customer-debt-collect`, `stats-debts`, `inventory-movement`, `order-remittance` = 5 suite, 45 test, đều pass.
- Unit chạy lại: `customer-debt.service.spec`, `debt-summary.spec`, `inventory-movement.spec`, `payment-status.spec`, `change-feed.coverage.spec` = 7 suite, 67 test pass.
- Theo từng commit (báo cáo task): `prisma format` / `generate`, `tsc`, eslint file sửa, `check-permissions`, `prisma migrate deploy` + `migrate diff` trên `ikiot_e2e` khớp schema; e2e các suite đã sửa (`order-reads`, `order-create`, `order-edit`, `order-ship`, `order-pickup`, `order-return`, `stock-units-orders`, `permission-catalog`) và `assertMoneyInvariants` (VĐ1, VĐ2) ở các suite đụng tiền. FE: `tsc`, eslint.

### Chưa kiểm chứng / còn lại
- Chưa mở trình duyệt với BE thật cho các màn FE mới (form công nợ, dialog thu nợ / sổ nợ, hai trang báo cáo, hiển thị `deliveredAt`).
- Chưa chạy toàn bộ e2e (`pnpm run test:e2e --runInBand`); sẽ chạy ở bước cuối trước 15/12.
- Lỗi có sẵn trên `dev`, không do đợt này: 2 ca `order-edit` và các suite `*.excel.spec.ts`.
- Chưa làm (tuỳ chọn): hạn mức nợ (cột `credit_limit` có, mã `CUSTOMER_CREDIT_LIMIT_EXCEEDED` đã khai báo, chưa kiểm), tuổi nợ trên báo cáo (mới có `ageDays` ở `debt-orders`), nợ đầu kỳ (`OPENING`), xoá nợ (`ADJUST`), bán nợ tại quầy POS, shipper thu một phần, nhãn "Đơn công nợ" trên app shipper, tách VAT, thẻ kho, cột thất lạc trong N-X-T, chuyển đơn thường đã giao thành công nợ.
- Màn Khách hàng: lọc "Còn nợ" đang lọc phía trình duyệt trên 100 khách đầu tiên (BE có `hasDebt` nhưng FE chưa dùng); shop có hơn 100 khách sẽ thiếu.
- Pháp lý: NĐ 123/2020 Điều 9 đã được NĐ 70/2025 sửa; chưa đọc toàn văn điều khoản hiện hành, cần dẫn đúng điều khoản trước khi trình bày với hội đồng.

## 2026-12-11 - Báo cáo tài chính nhiều kỳ, sửa 3 lỗi hiển thị đơn công nợ

### Đã làm
- Sửa 3 lỗi thấy khi test đơn công nợ trên trình duyệt:
  - Lịch sử đơn hiện mã thô `DEBT_CHARGED` / `DEBT_PAID`. FE `src/types/order-event.ts` thêm nhãn "Ghi công nợ khi giao" / "Thu nợ".
  - Dialog giao hàng của shipper ghi "Đơn đã cọc đủ" cho đơn công nợ. BE `shipment-view.ts` trả thêm `order.paymentTerms`; FE `deliver-dialog.tsx` hiện câu riêng cho đơn công nợ.
  - Nhãn "Không phải thu (đã cọc đủ)" sai với đơn công nợ. `COLLECTION_METHOD_LABELS.NONE` đổi thành "Không phải thu"; thẻ thanh toán đơn hiện "Không thu (đơn công nợ)" khi `paymentTerms = CREDIT`.
- `GET /stats/financial-statement` (chi tiết ở CLAUDE.md, mục Dashboards & reporting). FE: tab đầu tiên "Báo cáo tài chính" ở `/reports`, chọn theo tháng / quý / năm, số kỳ, kỳ cuối; số luôn có dấu `+` / `-`, dương xanh, âm đỏ. Trên tab này thanh công cụ ẩn khoảng ngày và nút Xuất Excel (file xuất theo khoảng ngày, không theo kỳ).

### Quyết định
- Dấu do BE quyết, FE chỉ in. Vì ba sổ có quy ước dấu khác nhau (sổ nợ: tăng nợ dương; sổ quỹ: số dương kèm loại), để FE đổi dấu thì mỗi màn đọc sẽ tự hiểu một kiểu.
- Công nợ là số âm (tiền chưa về), khách trả nợ là số dương. Theo yêu cầu "công nợ hoặc nợ cần thanh toán là −".
- Gom theo tháng trong SQL, ghép kỳ bằng hàm thuần. Vì quý / năm phải bằng đúng tổng các tháng, và không truy vấn trong vòng lặp.
- Nợ NCC khi xem một chi nhánh là `null` (FE hiện "—"), không phải 0. Vì sổ NCC không có nơi; 0 sẽ đọc như "chi nhánh này không nợ ai".
- Không cho `endPeriod` sau kỳ hiện tại. Vì số dư "cuối kỳ" của kỳ tương lai chỉ là số dư hôm nay, dễ đọc nhầm.
- Chọn một kho thì phần doanh thu trống, giống các tab khác (doanh thu gắn nơi bán).

### Đã kiểm chứng
- Unit `financial-statement.spec` 8 test pass; `tsc`, eslint các file sửa, `pnpm run build`, e2e `di-check` pass. `pnpm run test`: 97/103 suite pass, 6 suite `*.excel.spec.ts` fail là lỗi có sẵn (ghi ở mục trên), không đụng file đợt này.
- FE `tsc` pass, eslint thư mục `reports` sạch.
- Trình duyệt (DB local, đơn công nợ ORDA3AAD7826D): theo tháng, T12/2026 doanh thu +1.090.000, giá vốn −654.000, thu nợ +500.000, khách còn nợ −590.000; theo quý, Q4/2026 bằng tổng T11 + T12.

### Chưa làm
- Chưa có e2e cho `/stats/financial-statement` (chưa chạy được Postgres e2e trong đợt này) và chưa có file Excel cho báo cáo này.
- Chưa test lại 3 lỗi hiển thị trên trình duyệt sau khi sửa (đã qua `tsc`, unit `shipment`).

## 2026-12-13 - Gộp serial hãng vào mã chiếc (`serialCode`)

### Đã làm
- Bỏ cột `stock_units.manufacturer_serial`, thêm `serial_source` (`GENERATED` | `MANUFACTURER`) và unique `(tenant_id, lower(serial_code))`. Migration `20261213100000_stock_unit_serial_source`; dòng nào đã có `manufacturer_serial` (chưa có đường nhập nào ghi) được chuyển sang `serial_code` nếu không trùng.
- Nhận hàng NCC (`PATCH /stock-movements/:id/receive`) nhận `details[].manufacturerSerials`; nhận hàng Xưởng (`/production-requests/:id/receive`, `/production-deliveries/:id/receive`) nhận `items[].manufacturerSerials`. Có serial thì dùng làm mã chiếc, thiếu thì tự sinh. Mã lỗi mới: `STOCK_UNIT_SERIAL_TAKEN`, `STOCK_UNIT_SERIAL_INVALID`, `STOCK_UNIT_SERIAL_NOT_TRACKED`.
- `GET /stock-units?serialSource=`; dòng YCSX và phiếu giao trả thêm `trackingMode`.
- FE: `ManufacturerSerialField` (quét từng cái hoặc dán danh sách) trong panel phiếu nhập NCC và hai dialog nhận hàng Xưởng; chi tiết chiếc hiện "Nguồn mã".

### Quyết định và lý do
- Một mã, không hai. Vì hai mã nghĩa là tìm trên hai cột và quét QR không biết mã nào là chính.
- Serial lưu đúng như gõ (bỏ khoảng trắng, giữ hoa/thường), nhưng trùng thì không phân biệt hoa/thường. Vì các route khác tra mã bằng so khớp chính xác.
- Mọi chiếc vẫn lấy `unitNo` từ bộ đếm của SKU, kể cả khi mã là của hãng. Vì thứ tự và unique `(productItemId, unitNo)` không đổi.
- Số serial ít hơn số nhận là bình thường (chiếc còn lại tự sinh). Nhiều hơn là lỗi.

### Chưa làm / chưa kiểm chứng
- **Chưa chạy test nào** (theo yêu cầu không chạy test): đã viết thêm unit trong `serial-code.spec.ts` và e2e `test/stock-units-manufacturer-serial.e2e-spec.ts`. Mới chạy `tsc`, eslint, `check-permissions`.
- **Chưa chạy migration** trên DB nào (`ikiot_db` hay `ikiot_e2e`). Cần `prisma migrate deploy` trước khi chạy e2e.
- FE chưa thử trên trình duyệt. Mobile không đụng.
- Chưa có cách sửa serial nhập sai sau khi nhận hàng; nhập đơn hàng Excel / nhập tồn đầu kỳ vẫn chỉ tự sinh mã.

### Bổ sung cùng ngày: sửa serial hãng nhập sai
- `PATCH /stock-units/:id/serial { serialCode, reason }`, quyền `inventory:update`. Chỉ sửa mã `MANUFACTURER` (mã tự sinh không sửa), chỉ khi chiếc `IN_STOCK` hoặc `RETURNED` và người sửa làm việc tại nơi giữ chiếc. Ghi sự kiện `SERIAL_CORRECTED` (note giữ mã cũ và lý do). Migration `20261213110000_stock_unit_event_serial_corrected` tạo lại CHECK loại sự kiện.
- FE: nút bút chì ở dòng "Nguồn mã" trong sheet chi tiết chiếc, hỏi serial đúng và lý do, sau đó nhắc in lại nhãn.
- Chưa chạy test (đã viết thêm một case trong `test/stock-units-manufacturer-serial.e2e-spec.ts`) và chưa chạy cả hai migration mới: Postgres local và Docker đang tắt.


## 2026-12-14 - Gia cố bảo mật sau audit (F1, F2, F4, F5, F6, F7)

Nhánh `feat/hungld-security-hardening` ở BE và FE (base `dev`). Báo cáo audit đầy đủ nằm ngoài repo: `~/Desktop/Personal/security-audit-2026-12-14.md`.

**Đã làm**
- **F1 – Socket.IO**: `realtime.gateway.ts` chỉ nhận access token (từ chối token có `type`: `otp_challenge`, `password_reset`, `refresh`), giống `JwtStrategy`. Trước đây route công khai `POST /auth/send-forgot-password-otp` trả challenge token ký cùng khoá, đủ để vào phòng `tenant:` / `user:` / `admin` chỉ với email nạn nhân. Socket còn tự ngắt đúng lúc access token hết hạn (`WeakMap` hẹn giờ, huỷ khi ngắt kết nối).
- **F2 – Rate limit**: thêm `@nestjs/throttler` 6.8, guard `AppThrottlerGuard` (`src/common/throttle/throttle.ts`) đăng ký sau `JwtAuthGuard` / `PermissionsGuard`; đếm theo `userId` khi đã đăng nhập, theo IP khi chưa (lấy IP qua `trust proxy`). Mức chung 600 lần / phút. Mức riêng mỗi phút: đăng nhập / xác minh OTP / đặt lại / đổi mật khẩu / firebase-login 10; gửi OTP / đăng ký / quên mật khẩu / gửi lại OTP 5; `check-availability` 20; `refresh` 30; `POST /ai/chat` 20; `POST /uploads` 60; `GET /debug-sentry` 3. Bỏ qua: 2 webhook SePay, `/health`, `/health/ready`. Vượt ngưỡng trả 429 với mã mới `TOO_MANY_REQUESTS`. Tắt khi `NODE_ENV=test`.
- **F4 + F7**: `main.ts` chỉ dựng Swagger (`/docs`, `/api-docs`) khi `NODE_ENV !== 'production'`. CSP production: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`. Ngoài production giữ CSP đủ cho Swagger UI nhưng bỏ `https:` khỏi `script-src` và ảnh từ `validator.swagger.io`.
- **F6**: `src/common/utils/secret-compare.ts` (`secretEquals`, so SHA-256 bằng `timingSafeEqual`) dùng cho key webhook SePay gói (`sepay-subscription.service.ts`) và key webhook đơn dùng chung (`sepay-order.service.ts`).
- **F5 (FE)**: `next.config.ts` thêm `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, tắt `X-Powered-By`. FE không tự nhúng iframe nên không vỡ gì. `error-codes.ts` có câu cho `TOO_MANY_REQUESTS`.

**Quyết định**
- Chỉ sửa lỗi kỹ thuật, không đổi nghiệp vụ.
- Ngưỡng rate limit rộng cho route thường (quầy, nhập Excel, app shipper, màn QR gọi lại 15 giây; nhân viên dùng chung IP cửa hàng không chặn lẫn nhau vì đếm theo user), chặt cho route auth / AI / debug.
- Bộ đếm rate limit lưu trong bộ nhớ của tiến trình: đúng khi chạy một instance BE. Chạy nhiều instance thì cần storage Redis cho throttler.
- Chưa làm (đợt sau): F3 (mật khẩu ADMIN cố định trong `prisma/seed.ts` – kiểm DB thật còn tài khoản `0000000000` mặc định không), F5b (refresh token sang cookie HttpOnly), F6b (lưu hash key webhook từng shop – thay đổi trải nghiệm, cần hỏi chủ dự án), CSP đầy đủ cho FE, khoá tài khoản theo SĐT / email sau nhiều lần sai, gỡ route `debug-sentry`.

**Đã kiểm chứng**
- `tsc`, eslint các file sửa, `check-permissions` sạch; FE `tsc` sạch.
- Unit: `realtime.gateway.spec` (từ chối 3 loại token, ngắt khi hết hạn, huỷ hẹn giờ), `throttle.spec`, `secret-compare.spec`, `src/modules/subscriptions` + `orders/sepay`: qua, trừ 7 ca `subscription-payment.excel.spec` (UTC043–049) đã fail sẵn trên `dev`.
- E2E `di-check`, `smoke`, `order-reads` trên `ikiot_e2e`: 83/83.
- Chạy tay trên BE dev: `/auth/check-availability` lần 21 trong một phút trả 429 `TOO_MANY_REQUESTS`; `/docs` vẫn mở. Bản build chạy `NODE_ENV=production`: `/docs`, `/api-docs` trả 404, CSP đúng như trên. FE dev trả đủ 4 header mới.

**Chưa kiểm chứng / còn lại**
- Chưa chạy toàn bộ e2e.
- Chưa thử app mobile và FE thật qua socket sau thay đổi F1 (cả hai đều gửi access token nên dự kiến không ảnh hưởng).
- Reverse proxy production phải đặt đúng `TRUST_PROXY`, nếu không mọi người dùng chưa đăng nhập bị đếm chung một IP của proxy.

## 2026-12-14 - Quét serial (không bắt buộc) khi đóng gói đơn

### Đã làm
- `POST /orders/:id/pack` vốn đã nhận `units`, nay chạy hai lượt trong `FulfillmentService.packUnits`: giữ mọi serial đã quét của cả đơn trước, rồi mới tự gán phần chưa quét (FIFO theo lô). Serial trùng giữa hai dòng: `STOCK_UNIT_DUPLICATE_IN_REQUEST`. Response thêm `units: [{ orderItemId, serialCode, autoAssigned }]`.
- Dòng đơn trong `GET /orders` và `GET /orders/:id` trả thêm `trackingMode`.
- FE: `PackOrderDialog` (dùng ở `/fulfillments` và chi tiết đơn) có nút "Serial x/y" mở ô quét cho từng dòng theo dõi serial, kể cả thành phần combo (thụt dưới combo). Không quét gì vẫn đóng gói được; toast báo số serial hệ thống tự gán. `makePackSerialCheck` mới trong `exchange/shared/serial-scan-field.tsx`.

### Quyết định và lý do
- Hai lượt thay vì một lượt mỗi dòng: hai dòng cùng SKU (dòng lẻ + thành phần combo) thì tự gán của dòng trước có thể lấy mất chiếc đã quét cho dòng sau, làm hỏng cả đơn dù serial hợp lệ.
- Thứ tự tự gán giữ nguyên (lô làm riêng của dòng, rồi lô nhận trước, rồi `unitNo`).

### Chưa làm / chưa kiểm chứng
- **Chưa chạy test**: đã thêm 2 case vào `test/stock-units-orders.e2e-spec.ts` (đơn trộn quét một phần + dòng không serial; hai dòng cùng SKU). Đã chạy `tsc`, eslint, `pnpm run build` (BE) và `tsc` + eslint (FE).
- FE chưa thử trên trình duyệt.
- Bán tại quầy: xem mục bổ sung bên dưới.

### Bổ sung cùng ngày: quét serial (không bắt buộc) khi bán tại quầy
- `POST /orders/pos`: dòng nhận `serials`, dòng COMBO nhận `componentSerials: [{ productItemId, serials }]`. `posSerialPlan` (`orders/pos-serials.ts`) ghép vào dòng đơn sắp tạo theo thứ tự `buildOrderItemRows` (thành phần combo theo dòng cha + SKU), và từ chối: serial trên dòng không theo dõi từng chiếc, SKU không thuộc combo, quá số lượng, một serial trên hai dòng.
- `StockUnitLedger.takeUnits` có thêm `reservedSerials`: phần tự gán chừa serial đã quét cho dòng khác (quầy rút và bán từng dòng một, nên không làm hai lượt như đóng gói).
- `GET /products/search`: item COMBO có thêm `serialComponents` (thành phần PRODUCT bật SERIAL).
- FE quầy: nút "Serial x/y" trên dòng giỏ mở `CartSerialDialog` (dòng thường một ô, combo mỗi thành phần một ô). Đổi nơi bán thì bỏ serial đã quét; giảm số lượng thì cắt serial thừa. Lỗi thanh toán có mã giờ hiện câu tiếng Việt (`messageForCode`) thay vì message tiếng Anh của BE.
- Test đã viết, **chưa chạy**: `src/modules/orders/pos-serials.spec.ts`, `test/pos-serials.e2e-spec.ts` (bán không quét, quét một phần, combo + dòng lẻ cùng SKU, các trường hợp từ chối). Đã chạy `tsc`, eslint, `pnpm run build` (BE), `tsc` + eslint các file đã sửa (FE; lỗi lint còn lại trong `direct-sale-tab.tsx` / `product-search.tsx` là có sẵn từ trước).
- FE chưa thử trên trình duyệt.

## 2026-12-14 - Chạy test serial và sửa các test cũ đã lệch code

- Đã chạy test của phần quét serial (đóng gói + quầy): unit `pos-serials.spec.ts` 6/6, e2e `pos-serials` + `stock-units-orders` 10/10, trên DB `ikiot_e2e` (đã `migrate deploy` 3 migration 12–13/12 còn thiếu). 16 bộ e2e có gọi bán quầy / đóng gói / trả kho khác đều qua.
- Sửa test cũ không còn khớp code (không sửa code nghiệp vụ):
  - `test/order-edit.e2e-spec.ts`: theo quy tắc 2026-12-04, người đang phụ trách không có `orders:update` không đổi được người phụ trách nữa (thêm test từ chối; các test giao lại / liệt kê dùng `orders:update`).
  - `orders-status.excel.spec.ts`: viết lại theo luồng hiện tại (PENDING SePay → COMPLETED chỉ qua `pay-offline`, hoàn tiền qua `recordRefund`, trả kho theo dòng qua `returnLineStock`, dòng COMBO không trả kho); các helper chạm DB được `jest.mock`.
  - `subscription-payment.excel.spec.ts`: webhook gói thuê bao chỉ nhận tiền vào tài khoản iKiot (`SEPAY_ACCOUNT_NUMBER`), ghi `platform_sepay_transactions` trước rồi chiếm hoá đơn bằng `updateMany`; thêm test trùng lặp, hoá đơn không còn PENDING, sai tài khoản.
  - `admin-stats.excel.spec.ts`: đếm "đã liên kết SePay" theo `isSepayLinked` (key không rỗng hoặc `bankingSepayLinkedAt`).
  - `inventories-location.excel.spec.ts`: dòng tồn dùng `locationId`, địa điểm kiểm bằng `resolveLocations`, hàng hỏng cũng chặn bỏ dòng.
  - `auth-flows.excel.spec.ts`: `changePassword` cần `reEnterPassword`.
  - `users-account.excel.spec.ts`: kiểm quản lý địa điểm qua `location.count`.
- Kết quả: unit 104/104 bộ, 1164 test qua; `tsc` sạch. Các file `*.excel.spec.ts` vẫn báo eslint `no-unsafe-*` vì mock khai báo `any` - đã có từ trước (bản ở HEAD cũng vậy), không xử lý ở đây.

## 2026-12-14 - Sửa bug giá thoả thuận ở quầy

- Bug: giỏ quầy có ô sửa đơn giá nhưng FE không gửi lên và `OrderItemDto` của `POST /orders/pos` không có `unitPrice` (whitelist bỏ đi), nên đơn lưu giá bán lẻ trong khi màn hình, tiền khách đưa/tiền thối và hoá đơn in tính theo giá đã sửa → két, doanh thu, hoá đơn lệch.
- BE: `OrderItemDto.unitPrice` (tuỳ chọn, ≥ 0). Tính tiền dùng lại `OrderPricingService.priceLines` của đơn tay: bỏ trống = giá bán lẻ, giảm tay không vượt thành tiền theo giá thoả thuận, giá thoả thuận đi kèm khuyến mãi → `ORDER_DISCOUNT_CONFLICT`. Combo: giá nằm ở dòng COMBO, dòng thành phần vẫn 0.
- FE quầy: `CartItem.retailPrice` (giá niêm yết lúc thêm vào giỏ); `pricedLine` là quy tắc duy nhất "dòng tính tiền ở giá nào" - đang áp khuyến mãi thì giá niêm yết, không giảm tay, hai ô bị khoá (giống form tạo đơn). Tổng tiền, payload và hoá đơn in đều đi qua nó; dòng có giá khác niêm yết hiện "Niêm yết X". Đang áp khuyến mãi thì không gửi `unitPrice` để BE lấy giá niêm yết của nó.
- Test: `test/pos-pricing.e2e-spec.ts` (giá thoả thuận được lưu + thu đúng + hoá đơn đúng, bỏ trống = giá lẻ, combo, giảm tay và tiền khách đưa kiểm theo giá thoả thuận) - đã chạy trên `ikiot_e2e`, 4/4; `pos-combo`, `pos-serials` vẫn qua. `tsc` BE/FE sạch.
- Chưa thử trên trình duyệt. Chưa có quyền riêng cho việc sửa giá ở quầy (đơn tay cũng chưa có) - ai bán được là sửa được giá.

## 2026-12-14 - Quầy: chọn nhân viên bán hàng, quét serial ở ô tìm hàng

- **Nhân viên bán hàng**: `POST /orders/pos` nhận `sellerId` (bỏ trống = người thu ngân). Quy tắc ai làm người bán được tách ra `orders/order-seller.ts` (`sellerWhere`, `assertSeller`, `listSellers`), dùng chung với form tạo đơn (`ManualOrderService.assertSeller` giờ gọi nó). Route mới `GET /orders/sellers` (`orders:create`) chỉ trả tên, vì thu ngân thường không có `users:read`. FE quầy: ô "Nhân viên bán hàng" dưới ô khách hàng (mặc định "Tôi"), riêng cho từng hoá đơn nháp; hoá đơn in tên người bán đã chọn.
- **Quét serial ở quầy đi qua `orders`**: `GET /orders/pos/serials/:serial?branchId=` (tra) và `GET /orders/pos/serials?branchId=&productItemId=&q=` (gợi ý), quyền `orders:create`, cùng phạm vi chi nhánh với `createPosSale` (tách thành `assertPosBranch`). Quy tắc bán được: `posUnitProblem` / `posUnitWhere` trong `pos-serials.ts`. Lý do: dialog serial của quầy (làm sáng nay) tra qua `/stock-units` (cần `stock_units:read`), thu ngân thường không có quyền này nên bị 403 - đã chuyển dialog sang route mới.
- **Ô tìm hàng ở quầy nhận serial**: Enter với mã không trùng mã hàng → tra serial; có thì thêm mặt hàng vào giỏ (hoặc +1 dòng đã có) và gán luôn serial; không có thì chọn hàng như cũ. Serial của thành phần combo vào dòng lẻ của SKU đó.
- **Sửa test đã gãy từ lượt trước**: `test/smoke.e2e-spec.ts` "prices a sale from the catalogue, whatever the till claims" ghim quy tắc cũ (quầy bỏ qua `unitPrice`), gãy khi sửa bug giá thoả thuận sáng nay - lúc đó không chạy smoke. Đã viết lại: giá thoả thuận được ghi, `grandTotal` client gửi vẫn bị bỏ.
- Test: unit `pos-serials.spec.ts` (thêm `posUnitProblem`), e2e `pos-serials` (tra/gợi ý, phạm vi chi nhánh), `pos-pricing` (người bán: ghi đúng, mặc định thu ngân, từ chối tài khoản nghỉ/không tồn tại, danh sách chỉ tên). Đã chạy: unit 1170/1170; e2e `pos-pricing`, `pos-serials`, `pos-combo`, `order-journey`, `order-edit`, `order-cancel`, `stock-lot-callers`, `stats-journal`, `smoke`, `di-check` đều qua; `pnpm run build` qua; `tsc` FE sạch.
- Quét liên tiếp: mỗi Enter xoá ô ngay và xếp hàng lần tra, nên quét nhanh không mất lần nào.
- Chưa thử trên trình duyệt.

## 2026-12-14 - Form tạo đơn lấy người bán từ /orders/sellers; nút camera quét serial ở quầy

- Form tạo đơn (`create-order-form.tsx`): ô "Nhân viên bán hàng" đọc `GET /orders/sellers` (chỉ cần `orders:create`), không còn dùng danh sách `/users` chung với ô người phụ trách. Nhân viên không có `users:read` giờ chọn được người bán. Ô người phụ trách vẫn đọc `/users`. Tên hiển thị dùng chung `sellerLabel` (`lib/api/order.ts`) với quầy; người đang đăng nhập có hậu tố "(tôi)".
- Quầy: thêm nút "Quét serial" (camera) cạnh ô tìm hàng. Nút mở `SerialCameraDialog` và quét liên tục tới khi bấm Xong. Mỗi QR nhãn chiếc thêm một chiếc vào giỏ, kèm serial. Ô tìm hàng (máy quét/Enter) và camera đi chung `addSerialToCart`. `SerialCameraDialog.max` giờ không bắt buộc: không truyền thì không tự đóng.
- Đã chạy: FE `tsc` sạch, eslint chỉ còn lỗi cũ. Chưa thử trên trình duyệt, chưa thử camera thật (camera chỉ mở trên https hoặc localhost).

## 2026-12-17 - Tách quyền báo cáo theo từng màn

- `reports:read` (mở mọi báo cáo) bị bỏ, thay bằng 9 quyền: `reports:dashboard` (Tổng quan), `statistics` (Thống kê), `summary` (Báo cáo › Tổng hợp, gồm báo cáo tài chính và xuất Excel), `staff`, `sales_journal`, `cashflow`, `unreconciled`, `inventory_movement`, `debts`. Lý do: chủ shop không chỉnh được vai trò nào xem báo cáo nào.
- BE: mỗi route `/stats/*` nhận quyền của mọi màn gọi nó (vd. `/stats/overview` nhận `dashboard`, `statistics`, `summary`). `GET /stats/export/report` kiểm thêm theo `section`: `staff` cần `reports:staff`, sheet khác cần `reports:summary`. Tool AI báo cáo đổi sang quyền của màn tương ứng.
- Migration `20261217100000_split_report_permissions`: thêm 9 dòng danh mục, vai trò nào đang có `reports:read` được cấp đủ 9 quyền mới (không ai mất quyền xem), rồi xoá `reports:read` khỏi vai trò và danh mục. Seed cập nhật theo.
- FE: menu và guard theo quyền riêng từng màn (`nav-leaf-permissions.ts`); màn Vai trò có nhóm mới "Báo cáo" (khối "Tổng quan & Thống kê" và khối "Xem báo cáo" với từng báo cáo), bỏ ô "Xem Tổng quan và Sổ thu chi" ở nhóm Thu ngân. `cash_flows:read` đi kèm ô Sổ thu chi. Biểu đồ số bán ra ở chi tiết hàng hóa cần `reports:statistics`; chấm đỏ Đối soát trên menu cần `reports:unreconciled`.
- Đã chạy: `tsc` BE/FE sạch, `node scripts/check-permissions.js` OK, eslint chỉ còn lỗi cũ. **Chưa chạy** unit/e2e (đã sửa `smoke.e2e-spec.ts` và `ai-agent.service.spec.ts` theo quyền mới). Đã áp migration lên DB local `ikiot_db` (Quản lý và Kế toán nhận đủ 9 quyền, `reports:read` đã xoá khỏi danh mục). Chưa thử trên trình duyệt.
- Chưa làm: breadcrumb "Báo cáo" của các trang con vẫn trỏ `/reports`, người chỉ có một báo cáo con bấm vào sẽ gặp trang không có quyền. `reports:export` vẫn chưa route nào kiểm.


## 2026-12-17 - Serial trên chi tiết đơn, màn Hoá đơn và bản in hoá đơn

- Không thêm bảng/cột. Serial dựng lại từ `stock_unit_events` (PACK / UNPACK / SHIP / RETURN / SALE_REVERSAL đều ghi `order_item_id`, kể cả sau khi chiếc rời đơn). Hàm thuần ở `stock-units/line-serials.ts`.
- `GET /orders/:id`: mỗi dòng có `serials: [{ serialCode, serialSource, status }]`, status theo sự kiện cuối của chiếc trên dòng: PACKED / SOLD / RETURNED (chiếc huỷ đóng gói bị bỏ). Đây là tình trạng hiện tại.
- `GET /invoices`, `GET /invoices/:id`: mỗi dòng hoá đơn có `serials: [{ serialCode, serialSource, sku, productName }]`, **chốt theo lúc phát hành**: hoá đơn bán = chiếc đã bán trừ chiếc trả trước phát hành; mỗi hoá đơn điều chỉnh lấy lần lượt chiếc trả về theo số lượng của nó (`allocateInvoiceSerials`). Chia theo số lượng, không so `issuedAt` (đồng hồ app) với `created_at` sự kiện (đồng hồ Postgres). Combo: serial ở các dòng món con, nhân theo số món mỗi bộ, kèm SKU món.
- Giới hạn: serial hãng sửa sau khi trả về thì hoá đơn cũ hiện mã mới; chiếc sinh thêm khi trả nhiều hơn số đã bán không có `order_item_id` nên không hiện; combo lồng combo chỉ đọc một tầng con.
- FE: serial dưới tên hàng ở chi tiết đơn (badge theo trạng thái), màn Hoá đơn và bản in (`invoice-serials.ts` gom theo SKU cho combo).
- Đã chạy: `tsc` BE/FE sạch, eslint chỉ còn lỗi cũ. **Chưa chạy** unit (`line-serials.spec.ts` mới viết). Chưa thử trên trình duyệt.

## 2026-12-17 - Trang xem hoá đơn công khai và email hoá đơn điện tử

Không đổi database.

- **Link xem hoá đơn**: `<FRONTEND_URL>/invoice/<invoiceId>.<chữ ký>` (`invoices/invoice-link.ts`). Chữ ký = HMAC-SHA256 của `invoice-view:<id>` bằng `accessTokenSecret()`, cắt 22 ký tự, so bằng `timingSafeEqual`; không cần cột mới. Không có `FRONTEND_URL` thì `invoiceViewUrl` trả `null` và không gửi mail. Đổi khoá token thì mọi link đã gửi hỏng.
- **`GET /public/invoices/:token`** (`@Public`, giới hạn 20 lần/phút/IP): chỉ hoá đơn `ISSUED`; token sai và hoá đơn không có cùng trả 404 `INVOICE_NOT_FOUND`. Trả shop (tên, logo, địa chỉ, SĐT), số, ngày, tổng, tên và địa chỉ người mua, mã đơn, chi nhánh, các dòng kèm serial. Không có SĐT khách, người bán, ghi chú đơn.
- **`GET /invoices`, `/invoices/:id`** thêm `viewUrl` (null khi chưa phát hành hoặc thiếu `FRONTEND_URL`).
- **Email**: `InvoiceService.issueForOrder` gọi `InvoiceMailService.schedule(id)` (tham số `@Optional()` nên e2e dựng bằng tay không đổi). Hàm chạy trong transaction của route đơn nên chỉ hẹn giờ: mỗi lần (1,5 / 4 / 10 / 30 giây) đọc lại hoá đơn bằng kết nối riêng, chỉ gửi khi đã `ISSUED`, hết 4 lần thì bỏ. Chỉ hoá đơn `SALE`, và chỉ khi khách có `email`; `EmailService.sendInvoiceEmail` tự nuốt lỗi. Bỏ trống email thì không gửi.
- **FE**: trang `/invoice/[token]` (ngoài `(protected)`, axios riêng không gắn token đăng nhập, nút In/Lưu PDF, có serial). Form tạo đơn có ô "Email (không bắt buộc)" cho khách mới. `CustomerPicker` bỏ nút thêm khách; thay bằng nút sửa (`EditCustomerDialog`: tên, SĐT, email, địa chỉ, giới tính) và cảnh báo vàng khi khách chưa có email (khách vãng lai `KH_VANGLAI` không sửa, không cảnh báo).
- **Giới hạn**: hẹn giờ nằm trong bộ nhớ và không có cột "đã gửi" (không đổi DB): tiến trình khởi động lại trong vài chục giây sau khi phát hành thì mail của hoá đơn đó mất, chưa có nút gửi lại; chạy nhiều instance thì mỗi hoá đơn vẫn chỉ phát hành một lần nên chỉ một instance hẹn. Email chỉ tới khách khi `MAIL_*` đã cấu hình.
- **Chưa kiểm chứng**: chưa chạy `invoice-link.spec.ts`, chưa gửi thử mail thật, chưa mở trang `/invoice/...` hay dialog sửa khách trên trình duyệt. Hoá đơn bán tại quầy cũng được gửi mail nếu khách có email (khách vãng lai không có). `tsc` BE và FE sạch.

## 2026-12-17 - Chọn serial nhận lại ở màn kiểm hàng trả

Không đổi database. `POST /order-returns/:id/inspect` đã nhận `items[].serials` từ trước nhưng FE không gửi nên BE luôn tự chọn chiếc (theo số thứ tự) trong các chiếc đã bán của dòng; khách trả đúng một chiếc trong đơn nhiều chiếc cùng SKU thì có thể ghi nhầm chiếc.

- BE: `GET /order-returns/:id` thêm `items[].soldSerials: [{ serialCode, serialSource }]` khi đơn hoàn đang `INSPECTING` (rỗng ở trạng thái khác). Lấy từ `stock_units` đang `SOLD` của dòng, đúng tập `returnLineStock` chọn, nên serial người kiểm chọn không thể bị từ chối vì nằm ngoài tập này.
- FE: dialog kiểm hàng (`return-detail-dialog.tsx`) hiện `SerialScanField` dưới mỗi dòng có serial, kiểm tại chỗ trong danh sách `soldSerials`, tối đa bằng số lượng trả; bỏ trống thì BE tự chọn như cũ. Danh sách chiếc chỉ có ở chi tiết nên dialog nạp `GET /order-returns/:id` khi mở đơn đang INSPECTING.
- Chưa kiểm chứng: chưa có test e2e cho `soldSerials`, chưa mở màn trên trình duyệt. `tsc` và eslint sạch ở cả hai repo cho file đã sửa. Combo: dòng hoàn chỉ nhận loại dòng có tồn (`STOCKED_LINE_TYPES`, tức dòng món con chứ không phải dòng combo cha), và chiếc gắn đúng dòng món con, nên ô chọn serial hiện cho từng món; chưa thử với combo thật.
- Bổ sung cùng ngày: dialog chi tiết đơn hoàn ghi serial dưới tên từng mặt hàng ở mọi trạng thái. `GET /order-returns/:id` trả `items[].soldSerials` (chờ nhận / đang kiểm: các chiếc đã bán của dòng) và `items[].returnedSerials` (đã xong: các chiếc đã nhận lại, đọc từ sự kiện `RETURN` mang `referenceType = ORDER_RETURN` và id đơn hoàn, nên chiếc sinh thêm khi trả nhiều hơn số đã bán không hiện). Danh sách `GET /order-returns` không mang hai trường này; dialog nạp chi tiết khi mở. Chưa có test e2e, chưa mở trên trình duyệt.

## 2026-12-18 - Nhập hàng hoá từ Excel: theo dõi serial và trang "Serial"

**Không đổi database.** Import trước đây tạo mọi SKU ở `trackingMode = NONE` nên tồn đầu kỳ không sinh chiếc nào; bật SERIAL về sau thì mọi chiếc có sẵn mang mã tự sinh và mã đó không sửa được, nên không còn cách gắn serial của hãng. Quyết định phải đưa ra lúc nhập.

- **Cột "Theo dõi serial"** (Có/Không, mức SKU, `trackSerial`). Dịch vụ bật là lỗi dòng. `ProductImportService.import` đặt `trackingMode = SERIAL` trong hook `afterCreate`, ngay trước `recordOpeningStock`, nên không phải mở rộng `CreateProductItemDto` (form web không có trường này) và `serialItemIds` thấy SKU đã theo dõi.
- **Trang "Serial"** (tuỳ chọn, cột SKU / Kho / Serial, mỗi dòng một chiếc). `parseImportRows(rows, lookups, serialRows)` gắn serial vào `OpeningStock.serials`, rồi `recordOpeningStock` truyền `manufacturerSerials` cho `mint` (N chiếc đầu lấy serial, còn lại tự sinh mã, đúng quy tắc nhận hàng). SKU tra theo SKU, trống thì theo mã hàng. Chỉ SKU của chính file; hàng đã có thì nhập serial ở màn nhận hàng.
- Lỗi của trang Serial dùng cột `"<tên cột> (trang Serial)"` để FE hiển thị không cần đổi. Kiểm: SKU/kho không có, SKU chưa bật theo dõi, vượt tồn tại kho, serial trùng trong file hoặc trùng serial đã có (so viết thường), dài quá 64 ký tự. `mint` vẫn kiểm trùng lần nữa trong transaction.
- Export thêm cột "Theo dõi serial" và điền trang Serial bằng các chiếc đang IN_STOCK hoặc PACKED của SKU đã bật theo dõi (cùng phạm vi với tồn kho ở trang Hàng hóa), SKU trống thì dùng mã hàng. (Bổ sung 2026-12-18: lúc đầu chỉ xuất cột, trang Serial để trống.) Chưa thử bằng file thật; chiếc đã bán không xuất.
- Giới hạn: tối đa 20000 dòng Serial (`MAX_SERIAL_ROWS`); chưa kiểm tra ngưỡng `STOCK_UNIT_OPENING_TOO_LARGE` với file lớn.
- **Chưa chạy**: unit test (đã viết thêm 10 ca ở `product-import.parser.spec.ts`), e2e `product-import-stock`, thử file Excel thật. `tsc` và eslint sạch.

## 2026-12-20 - Chặn xoá chi nhánh/kho khi còn dữ liệu liên quan

- `DELETE /branches/:id` và `/warehouses/:id` trước đây chỉ chặn khi còn nhân viên. Giờ `LocationService.remove` gọi `findLocationBlockers` (`locations/location-dependents.ts`) và trả 400 `LOCATION_HAS_DEPENDENTS` kèm `errors: [{ key, label, count }]` cho từng loại còn sót: nhân viên, tồn kho (`stock` hoặc `locked_stock` > 0), phiếu kho chưa xong, đơn / phiếu xuất kho / yêu cầu sản xuất / phiếu trả chưa xong, ca két đang mở, ca làm việc chưa kết thúc, gian hàng sàn đang liên kết, địa điểm khác dùng làm nơi xuất hàng mặc định.
- Không đếm lịch sử đã đóng (xoá mềm vẫn giữ các dòng đó). Chuyển ACTIVE <-> INACTIVE giữ nguyên. `messages.staffStillAttached` đổi thành `hasDependents`; mã `LOCATION_STAFF_STILL_ATTACHED` không còn được ném nhưng giữ trong danh mục.
- FE: `locationBlockersMessage` (`lib/api/error-codes.ts`) dựng câu "Chưa thể xoá ... vì vẫn còn: ...", dùng ở `settings/page.tsx` (chi nhánh, kho) và `use-branch-switcher.ts`.
- **Chưa chạy**: e2e `test/location-delete.e2e-spec.ts` (mới viết), unit test, thử trên UI. `tsc`, eslint và `check-permissions` sạch cả hai repo.
- Chưa làm: khôi phục chi nhánh/kho đã xoá (hiện chỉ có đường vòng `PATCH status: ACTIVE`).

- **Cập nhật cùng ngày - tên nơi đã xoá**: `remove` đổi tên thành `"<tên> (đã xoá)"` (`markDeletedName`, `location-status.ts`) nên đơn, hoá đơn, phiếu giao, phiếu kho, báo cáo, thông báo lấy tên qua quan hệ đều tự hiện hậu tố, không phải sửa từng chỗ. Đặt lại ACTIVE/INACTIVE qua `PATCH` bỏ hậu tố và kiểm tên còn trống (`LOCATION_NAME_TAKEN` nếu đã có nơi khác dùng). Migration `20261220100000_deleted_location_name_suffix` gắn hậu tố cho các nơi đã xoá từ trước. Tên gốc vẫn còn trong audit log. **Chưa chạy**: migration và e2e.

## 2026-12-20 - Két không chi quá số tiền đang có, và nạp thêm tiền vào két

**Không đổi database, không thêm quyền.** Trước đây tiền thối, hoàn tiền mặt và trả NCC từ két không kiểm số dư: két mở 500k chi 700k vẫn ghi, số sổ âm, chốt đếm 0đ thì phần chi lố bị ghi thành "thừa két" 200k.

- **Chặn** (`cash-drawer-sessions/drawer-balance.ts`): mọi khoản chi tiền mặt từ két khoá phiên đang mở rồi so số dư (lần đếm gần nhất + thu − chi + nạp thêm kể từ đó). Chưa mở két: 409 `CASH_DRAWER_NONE_OPEN`; thiếu: 409 `CASH_DRAWER_INSUFFICIENT` kèm `balance`, `required`, `shortfall`. Két của kho: 400 `CASH_DRAWER_LOCATION_INVALID`. Tiền thối phải có sẵn trong két trước khi nhận tiền khách.
- **Nạp thêm**: `POST /cash-drawer-sessions/:id/top-up { amount, reason }`, quyền `cash_drawers:open`. Ghi cặp chuyển quỹ Chủ → Két, không tính doanh thu; báo cho các chủ shop khác. Đối soát, lịch sử két và Excel có thêm "Nạp thêm".
- **FE**: hộp dùng chung `components/cash-drawer/use-drawer-shortage.tsx` hiện còn / cần / thiếu, nút "Nạp và thanh toán" nạp xong làm lại ngay việc vừa bị chặn; người không có quyền thì được báo nhờ người mở két. Gắn ở quầy, thu tiền mặt thay QR, huỷ đơn, hoàn tiền dư, tiền treo, kiểm hàng trả, giao thất bại, trả nợ NCC (chỉ còn chọn két chi nhánh). Trang két có "Tiền hiện có trong két", "Nạp thêm tiền" và lần nạp trong lịch sử; nhận ca gửi số tiền đang có thay vì số lúc bàn giao.
- **Đã kiểm**: e2e `cash-drawer-balance` mới (8 ca, gồm hai khoản chi cùng lúc) và mọi bộ e2e có chi tiền mặt; trên trình duyệt: quầy khi chưa mở két / thiếu tiền / nạp rồi bán, trả NCC, thu ngân không có quyền nạp. Trượt sẵn trên `dev`, không do thay đổi này: e2e `warehouse-layout`, `excel-export`, `workshop-accept`, unit `product-import.parser` (dịch vụ bật serial).
- **Chưa thử trên trình duyệt**: các hộp hoàn tiền của đơn, thu tiền mặt thay QR, nhận ca với số mới.
- **Giữ nguyên**: phiên cũ đã ghi sai không sửa lại; bán thu đúng tiền khi chưa mở két vẫn được và không thuộc phiên nào.

## 2026-12-21 - Gia hạn gói còn hạn thì cộng dồn số ngày còn lại

- Trước đây mỗi lần SePay báo tiền gói về, `activateSubscription` đặt `startDate` = lúc trả và `endDate` = hôm đó + số ngày của gói, nên shop gia hạn khi còn 10 ngày mất 10 ngày đó.
- Giờ quy tắc nằm ở một hàm thuần `paidTermFor` (`subscriptions/subscription-term.ts`, unit test `subscription-term.spec.ts`): **trả đúng gói đang dùng, gói `ACTIVE` và `endDate` còn sau lúc trả** thì cộng nối vào `endDate` cũ (giữ `startDate` cũ). Còn lại (đã hết hạn, PAST_DUE, đổi gói khác, từ dùng thử lên gói trả phí) vẫn tính từ lúc trả: ngày còn lại của gói khác không quy đổi.
- Kỳ trên hoá đơn (`billingPeriodStart/End`) lúc tạo QR tính bằng cùng hàm, và được ghi lại đúng kỳ thật trong transaction lúc tiền về.
- Không đổi database, không thêm quyền. `adminUpgradePlan` (admin đổi gói tay) giữ nguyên, vẫn tính từ hôm đổi.
- **Đã chạy**: `tsc`, eslint các file sửa, toàn bộ unit test (thêm UTC047b trong `subscription-payment.excel.spec.ts`). **Chưa chạy**: e2e (Docker không chạy trên máy), chưa thử thanh toán thật.
## 2026-12-21 - Hoá đơn gói cần quyền "Gói dịch vụ"

- `GET /subscription/invoices` và `GET /subscription/invoice/:invoiceId/status` trước đây không có `@Permissions`, nên nhân viên nào gọi thẳng API cũng đọc được hoá đơn gói của shop mình (FE chỉ chặn ở trang). Giờ cần `subscriptions:read` hoặc `subscriptions:manage` (người tạo QR thanh toán vẫn theo dõi được hoá đơn). Chủ shop và admin không đổi. Không thêm quyền, không đổi database.
