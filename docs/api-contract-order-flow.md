# Contract API – Hành trình đơn hàng (Phase 1)

> Chốt ở Phase 0 (P0-6, 2026-10-02), **sửa lại 2026-10-04 theo biên bản họp 02/10/2026**,
> **đồng bộ mã task và chi tiết kỹ thuật với Notion v2 ngày 2026-10-04**.
>
> **Thứ tự nguồn:**
> 1. [`hanh-trinh-don-hang.md`](../../docs/hanh-trinh-don-hang.md) (workspace) – nghiệp vụ.
> 2. Notion **["Task – Hành trình đơn hàng (v2 – map flow)"](https://app.notion.com/p/cba1af7cad544aaa8873422884cd3752)** – task, phạm vi, chi tiết kỹ thuật đã chốt.
> 3. File này – route, DTO, mã lỗi.
>
> Bên đứng sau lệch bên đứng trước thì bên đứng sau sai. Mã task trong file này là cột **Mã** của
> Notion v2; bước nghiệp vụ ghi dạng **GĐx – By** theo hành trình. Bảng đối chiếu đầy đủ ở **§9**.
>
> **Ngoại lệ (2026-10-04): khoá hàng khi đóng gói.** `hanh-trinh-don-hang.md` và file này đã cập nhật,
> Notion v2 **chưa** (P0-5, B-2, C-1, C-2, C-6, C-9, A-5, A-8 vẫn ghi "không giữ hàng", "đóng hàng chỉ
> cảnh báo, C-2 mới chặn"). Ở những điểm đó, theo hai file trong repo cho tới khi Notion được sửa.
> Cần đổi contract → nhắn Astersa, **không tự sửa route/field của track khác**.
>
> **Phase 1 = luồng tạo đơn bằng tay.** Phần Shopee (đơn `PENDING_CONFIRMATION`, xác nhận đơn
> sàn, ĐVVC bên thứ ba tự cập nhật) chỉ giữ chỗ, làm sau khi luồng tay chạy ổn với nhân viên khách.

## Những gì đổi so với bản 2026-10-02

| Bản cũ | Bản này | Vì sao (hành trình đơn hàng) |
|---|---|---|
| Xác nhận đơn **giữ hàng** (`reserve`), hàng về tự `allocateArrivals` | **Không giữ hàng ở bất kỳ bước nào.** Đã xoá bảng `stock_reservations`, cột `inventories.reserved` và `reserve` / `release` / `consume` / allocateArrivals` bỏ khỏi `InventoryService` (P0-5) | "Không tự động trừ hay giữ tồn kho khi đơn chưa đi" |
| *(sửa 2026-10-04, sau bản trên)* Không giữ hàng ở bước nào | Xác nhận đơn vẫn không giữ hàng, nhưng **đóng gói khoá hàng** (`inventories.locked_stock`, không có bảng giữ hàng) và chặn khi trên kệ không đủ – xem §1 | Quyết định của Astersa 2026-10-04; **`hanh-trinh-don-hang.md` và Notion v2 chưa cập nhật** |
| Trừ kho lúc **verify đóng hàng** (C-1) | Trừ kho lúc **chuyển sang Đang vận chuyển** (`POST /orders/:id/ship`, C-2) – trừ đúng phần đã khoá | GĐ1 – Bước 6 |
| Tạo đơn tay có `asDraft` → `DRAFT` | Bỏ `DRAFT`. Tạo đơn tay **luôn ra `CONFIRMED`**, bắt buộc người phụ trách | GĐ1 – Bước 1 |
| Trạng thái `READY_TO_PACK`, dòng `WAITING_STOCK`/`READY` theo hàng đã giữ | Bỏ. Tình trạng tồn kho của dòng là **thông tin để xem** (`stockCheck`), không phải trạng thái | GĐ1 – Bước 3 |
| — | Thêm **`PICKED_UP`** (ĐVVC đã lấy hàng) giữa Đóng đơn và Đang vận chuyển | Trạng thái chính |
| `DELIVERED` | **`RECEIVED`** (Đã nhận hàng) – theo Notion P0-2 | GĐ1 – Bước 7 |
| — | Thêm **tiền cọc** (số tiền hoặc %), **còn phải thu**, **theo dõi tiền mặt shipper nộp lại** | GĐ1 – Bước 1, 7 |
| — | Thêm **tag ưu tiên** trên đơn (`NORMAL` / `HIGH` / `URGENT`, P0-8) | GĐ1 – Bước 3 |
| Danh sách thiếu hàng theo dòng `WAITING_STOCK` | **Danh sách cần sản xuất gộp theo mặt hàng**, tính lúc xem; đặt xưởng bằng **YCSX** (giữ), nhận hàng xưởng qua `POST /production-requests/:id/receive` (người duyệt nhập "đã nhận / đã đặt") – chỉ lúc đó tồn kho tăng | GĐ1 – Bước 4 |
| Fulfillment pick/pack/kiện/verify qua `/fulfillments/*` | Đóng đơn qua **`POST /orders/:id/pack`**, vẫn tạo **FulfillmentPackage** + ghi `verifiedBy` (C-1) | GĐ1 – Bước 5 |
| `OrderReturn` PENDING → INSPECTED | REQUESTED → INSPECTING → COMPLETED | GĐ2 |

Giữ như bản 2026-10-02 (Notion vẫn còn task): `Supplier.type` GOODS / WORKSHOP (B-1), phiếu nhập
NCC / xưởng có `importSource` và hàng lỗi `defectQuantity` → `defectLocationId` (B-5, B-7) – **không**
gọi `allocateArrivals` nữa.

Mục **§7** liệt kê phần đã rút khỏi Phase 1 để track nào đang làm dở biết mà dừng.

## 0. Quy ước chung

| | |
|---|---|
| Envelope thành công | `{ success: true, message, data }`; list: `{ success, data: T[], pagination: { page, limit, total, totalPages } }` |
| Lỗi | `{ success: false, statusCode, code, message, errors? }` – client **chỉ rẽ nhánh theo `code`** (`src/common/errors/error-codes.ts`, append-only) |
| Id | `id` (uuid). Không bao giờ `_id`. |
| Phân trang / tìm kiếm | `page`, `limit`, `search` |
| Tiền | `number` (VND, Decimal ở DB, serialize ra number) |
| Thời gian | ISO string, `Timestamptz`; ngày thuần (`requestedDeliveryDate`, `scheduledDate`) là `YYYY-MM-DD` |
| Danh tính | `tenantId`, người thao tác **luôn lấy từ token**, không bao giờ nhận từ body |
| Trạng thái | Chỉ dùng hằng trong `src/common/constants/*-status.ts`, `inventory-ledger.ts` (P0-2) – không viết chuỗi tay |
| Cross-tenant | 404, không 403 |
| Quyền | Mỗi route ghi `@Permissions(resource, action)` như bảng dưới + `@ApiBearerAuth('bearer')`. Cặp đánh dấu **(mới)** chưa có trong seed – xem §6. |
| Cột Task | `BE · FE` – mã task Notion v2 phía BE rồi phía FE |

**Location:** `Branch.id = Warehouse.id = Location.id`. Mọi field `locationId` / `sourceLocationId` là id của
Location (chi nhánh hay kho đều được, trừ chỗ ghi rõ). Không còn `damagedLocationId` / `Location.isSellable`
(2026-11-26): hàng hỏng là lô `isSellable = false` tại chính địa điểm, xem "Hàng hỏng" ở §3.

## 1. Tồn kho – nguyên tắc và hàm dùng chung (`InventoryService`, P0-5, chỉ gọi, không sửa)

**Nguyên tắc:** tồn kho chỉ đổi khi hàng thật sự di chuyển –
tăng khi **nhận hàng xưởng giao về theo YCSX** (§3) hoặc nhập NCC / hoàn hàng nguyên vẹn,
giảm khi đơn **chuyển sang Đang vận chuyển** (§2). Tạo, sửa, hủy trước khi đóng gói:
**không đụng tồn kho**. Stock = 0 vẫn tạo / gán người phụ trách bình thường.

**Khoá hàng khi đóng gói (2026-10-04, thay cho "không giữ hàng ở bước nào"):** `inventories` có
thêm `locked_stock`. Tổng `stock` (= `totalStock`) gồm hàng trên kệ **và** hàng đã đóng gói cho đơn
chưa đi; **trên kệ** `actualStock = stock − locked_stock` – tính khi đọc, không lưu cột.

| Bước | `stock` | `locked_stock` | Chặn |
|---|---|---|---|
| `CONFIRMED → PACKED` (verify đóng hàng) | – | `+ quantity` | `actualStock < quantity` ở **bất kỳ** dòng nào → `INSUFFICIENT_STOCK`, gom mọi dòng thiếu |
| `PACKED → PICKED_UP` | – | – | – |
| `PICKED_UP → SHIPPING` | `− quantity` | `− quantity` | khoá không đủ → `INVENTORY_LOCK_MISMATCH` (đơn chưa đóng gói ở kho đó) |
| hủy / giảm số lượng khi đã `PACKED` / `PICKED_UP` | – | `− quantity` | như trên |

Bán quầy, xuất chuyển kho, kiểm kê thiếu và đóng gói đơn khác chỉ lấy được phần **trên kệ**. Cảnh
báo sắp hết so `minStock` với **trên kệ**, nên đóng gói cũng có thể bắn cảnh báo. Không có bảng giữ
hàng: chứng từ khoá là `Fulfillment` `PACKED` / `HANDED_OVER` của đơn chưa ship –
`locked_stock = Σ FulfillmentItem.quantity` của các fulfillment đó, theo (location, SKU).

Hệ quả: nhiều đơn **đã xác nhận** cùng cần một mặt hàng vẫn là chuyện bình thường – **đơn nào đóng gói
trước do người dùng quyết** (tag ưu tiên, ngày hẹn giao); hệ thống chặn ở cửa `pack` (đủ hàng trên kệ)
và `ship` (đúng phần đã khoá).

Tất cả nhận `tx` (Prisma transaction client) của caller. Bất biến: Σ `lot.remainingQuantity` = `inventories.stock`, và `0 ≤ locked_stock ≤ stock` (CHECK SQL).

| Hàm | Dùng ở | Ghi chú |
|---|---|---|
| `lockStock(tx, [{ tenantId, locationId, productItemId, quantity, label }])` → `LockedLine[]` (`{ row, quantity }` mỗi dòng) | `POST /orders/:id/pack` (C-1, `FulfillmentService.packOrder`) | Khoá từng dòng trong câu `UPDATE` có điều kiện `stock − locked_stock ≥ quantity`; thử hết các dòng rồi báo **một** `INSUFFICIENT_STOCK` liệt kê mọi dòng thiếu. Không ghi sổ kho (hàng chưa đi). |
| `shipLockedStock(tx, { tenantId, locationId, productItemId, quantity, label, ledger })` | `POST /orders/:id/ship` (C-2) | Trừ `stock` và `locked_stock` cùng lúc + rút lô FIFO. Luồng đơn gọi với `ledger: { type: SALE, referenceType: ORDER, referenceId: orderId, orderItemId, createdById }` – **bắt buộc có `orderItemId`** thì hoàn hàng mới tìm lại đúng lô. Khoá không đủ → `INVENTORY_LOCK_MISMATCH`. |
| `releaseLockedStock(tx, { tenantId, locationId, productItemId, quantity, label })` | hủy / sửa đơn đã `PACKED` (A-5, A-8) | Trả phần khoá về kệ, không ghi sổ. Khoá không đủ → `INVENTORY_LOCK_MISMATCH`. |
| `deductStock(tx, { tenantId, locationId, productItemId, quantity, label, ledger })` | bán quầy, xuất chuyển kho, kiểm kê thiếu | Trừ hàng **trên kệ** + rút lô FIFO trong cùng câu `UPDATE` có điều kiện `stock − locked_stock ≥ quantity`. Thiếu → `INSUFFICIENT_STOCK`. **Không** dùng cho đơn đã đóng gói. |
| `openLot(tx, { tenantId, locationId, productItemId, quantity, unitCost?, sourceType, supplierId?, orderItemId?, ledger, … })` → `{ inventory, lotId }` | §3 nhận hàng xưởng (B-5), nhập NCC (B-5) | Hàng mới về. Hàng xưởng: `sourceType: WORKSHOP`, `supplierId` = xưởng, `importItemId` + `productionRequestItemId` của dòng, `ledger: { type: IMPORT, referenceType: STOCK_MOVEMENT, referenceId: <phiếu nhập> }`. Dòng YCSX gắn đơn custom: truyền `orderItemId` để lô gắn với dòng đơn đó. |
| `returnDrawn(tx, { tenantId, productItemId, toLocationId, quantity, drawnBy: { orderItemId }, ledger, ifNeverDrawn? })` | §5 hoàn hàng (D-5) | Hàng quay lại đúng lô đã rút lúc `ship`. Nguyên vẹn: `RETURN_GOOD` vào kho bán; hỏng: `RETURN_DAMAGED` vào kho hỏng. |
| `lowStockCrossing` / `notifyLowStock` | như cũ | `notifyLowStock` gọi **sau commit**. |

**Giá vốn dòng hàng:** `deductStock` tự lo khi `ledger.type = SALE` có `orderItemId`: rút lô custom
của đúng dòng đó trước, rồi tính lại `OrderItem.unitCostPrice` từ các dòng sổ kho SALE của dòng.

Ledger: `type` ∈ `InventoryTxType`, `referenceType` ∈ `InventoryRefType` (`src/common/constants/inventory-ledger.ts`).

## 2. Đơn hàng – Track A, C, D, E (BE `orders/`, FE `sales/`)

Module `orders/` có route của nhiều track. Cột **Task** của từng route cho biết track nào làm:

| Track (Notion v2) | Route trong mục này |
|---|---|
| **A** – Đơn | `GET /orders*` (A-9), `POST /orders` (A-2), `PATCH /orders/:id*` (A-8), customization (A-4), `cancel` (A-5), `confirm` (A-3), `confirm-remittance` (A-10), `assertTransition` (A-1) |
| **C** – Đóng hàng & giao | `POST /orders/:id/pack` (C-1 · C-6), `POST /orders/:id/ship` (C-2 · C-9) |
| **D** – Màn hình đơn | FE: D-1, D-2, D-3, D-7, D-8, D-9 |
| **E** – Thanh toán | `Payment` cọc, route legacy (E-5 · E-6) |

### Trạng thái

```
PENDING_CONFIRMATION (chỉ Shopee – sau)
        │ POST /orders/:id/confirm                                  (A-3)
        ▼
CONFIRMED ──POST /orders/:id/pack──▶ PACKED ──POST /shipments (EXTERNAL) | POST /shipments/:id/pick-up (INTERNAL)──▶ PICKED_UP
(đơn tay tạo ra ở đây, A-2)  (C-1: khoá hàng, thiếu là chặn)     (C-2)       (ĐVVC đã lấy hàng)
                                                                     │ POST /orders/:id/ship  (C-2) ← trừ tồn kho (đúng phần đã khoá)
                                                                     ▼
                                                                  SHIPPING ──deliver, tiền mặt──▶ RECEIVED ──chủ nhận tiền mặt (A-10)──▶ COMPLETED
                                                                     ├──deliver, QR──────────────────▶ RECEIVED ──SePay báo tiền về──▶ COMPLETED
                                                                     └──deliver, không còn phải thu (C-5 + A-10)──────────────────────▶ COMPLETED
```

*(Cập nhật 2026-12, sổ doanh thu theo ngày giao)* Mọi đơn giao tận nơi đều đi qua `RECEIVED` rồi mới `COMPLETED` (tiền mặt và QR như nhau). **`deliver` là lúc hàng tới tay khách**: ghi `orders.delivered_at`, phát hành hoá đơn và ghi bút toán `SALE` (doanh thu) ở bước này, không đợi `COMPLETED`. `COMPLETED` là **hành trình kết thúc**: không còn tiền treo ở shipper (tiền mặt chủ đã nhận) hay ở QR (SePay đã báo về). `confirm-remittance` chỉ nhận tiền mặt và chuyển đơn `COMPLETED`; **không còn phát hành hoá đơn hay ghi `SALE` với đơn mới** (đã làm lúc giao), nhánh đó chỉ giữ dự phòng cho đơn `RECEIVED` có trước khi deploy mà chưa có hoá đơn / `SALE`.

*(Cập nhật 2026-12-11, đơn công nợ)* Đơn tạo tay có thể chọn `paymentTerms = CREDIT` ("Tính công nợ", §5c). Với đơn này:
- **Giao tận nơi**: shipper **không thu tiền** (`amountDue` của `/shipments/mine` = 0; `deliver` gửi `method: NONE`, `amount: 0`). `deliver` đi thẳng `SHIPPING → COMPLETED` dù khách còn thiếu tiền, ghi `deliveredAt`, `SALE`, hoá đơn, rồi ghi nợ (`CHARGE`) = doanh thu − tiền đã thu của đơn. Không qua `RECEIVED` vì không có tiền treo ở shipper; phần thiếu nằm ở công nợ, không phải ở hành trình.
- **Giao tại quầy** (`pickup/hand-over`): không còn chặn `ORDER_PICKUP_BALANCE_DUE` khi còn tiền; mã QR quầy đang mở bị huỷ trong cùng transaction (để tiền không vào đơn sau khi giao, chỉ thu nợ mới được); phần còn thiếu thành nợ như trên.
- `OrderDetail` / `OrderListItem` / phản hồi tạo đơn thêm `paymentTerms`, `debtDueDate`, `debt` (xem "Kiểu trả về"). Đơn NORMAL: `paymentTerms: 'NORMAL'`, `debtDueDate: null`, `debt: null`.
- `POST /orders` và `PATCH /orders/:id` nhận thêm `paymentTerms?: 'NORMAL' | 'CREDIT'` và `debtDueDate?: 'YYYY-MM-DD' | null` (không bắt buộc). Chọn CREDIT cần quyền `orders:sell_on_credit` (thiếu → 403 `ORDER_CREDIT_DENIED`) và khách thật, không phải khách vãng lai `KH_VANGLAI` hay không gửi khách (→ 400 `ORDER_CREDIT_CUSTOMER_REQUIRED`). Chỉ đổi `paymentTerms` / `debtDueDate` khi đơn còn `CONFIRMED` / `PACKED` / `PICKED_UP` và không phải đơn POS, khác → 409 `ORDER_PAYMENT_TERMS_LOCKED`. `POST /orders/pos` không nhận CREDIT (trường bị bỏ qua).
- Sửa đơn: khoản thu `DEBT` được tính là "đã thu" khi kiểm đơn có sửa được không.

| `OrderStatus` | Nhãn | Ghi chú |
|---|---|---|
| `PENDING_CONFIRMATION` | Chờ xác nhận | Chỉ đơn Shopee *(sau)*. Chưa có người phụ trách. |
| `CONFIRMED` | Xác nhận | Đơn tay sinh ra ở đây. |
| `PACKED` | Đóng đơn | Đã đóng gói, chờ shipper / ĐVVC đến lấy. **Hàng đã khoá** (`locked_stock`), chưa trừ `stock`. |
| `PICKED_UP` | Đơn vị vận chuyển đã lấy hàng | Có `Shipment`. Hàng vẫn khoá, chưa trừ kho. |
| `SHIPPING` | Đang vận chuyển | **Tồn kho đã trừ.** |
| `RECEIVED` | Đã nhận hàng | Khách đã nhận hàng (`delivered_at`; đã có hoá đơn và bút toán `SALE`) nhưng tiền chưa về tay chủ: tiền mặt chờ chủ xác nhận đã nhận đủ, QR chờ SePay báo về. |
| `COMPLETED` | Hoàn thành | Hành trình kết thúc: không còn tiền treo ở shipper / QR. Doanh thu đã ghi từ `delivered_at`, không phải lúc này. Hoàn hàng (GĐ2) mở từ đây. |
| `CANCELLED` | Đã hủy | Hủy được từ `CONFIRMED` / `PACKED` / `PICKED_UP` (A-5, chốt 2026-10-05) – xem `POST /orders/:id/cancel`. |
| `RETURNED` | Đã hoàn | Mọi dòng đã hoàn đủ (§5). |

Bỏ khỏi `OrderStatus`: `DRAFT`, `READY_TO_PACK`, `DELIVERED` (và `PENDING` legacy khi A-2 xong). Thêm
`PICKED_UP`, `RECEIVED`. `OrderItemStatus` rút về `PENDING | SHIPPED | RETURNED | CANCELLED` – dòng không
còn trạng thái theo hàng đã giữ. `deriveOrderStatus` / `deriveLineStatus`
(`src/modules/orders/order-status.ts`) bỏ; trạng thái đơn đổi bằng **một hàm chuyển trạng thái**
`assertTransition(from, to)` trong cùng file (A-1), mọi route bên dưới đi qua nó (sai bước →
`ORDER_STATUS_TRANSITION_INVALID`).

### Kiểu trả về

```ts
OrderDetail = {
  id, code: string, status: OrderStatus, channel: 'MANUAL' | 'SHOPEE',
  priority: OrderPriority,            // tag ưu tiên: 'NORMAL' | 'HIGH' | 'URGENT' (danh sách cố định để sắp xếp được)
  branch: { id, name }, customer: { id, name, phone }, assignee: UserRef | null,
  createdBy: UserRef | null, confirmedBy: UserRef | null, confirmedAt: string | null,
  shippedBy: UserRef | null, shippedAt: string | null,   // người xác nhận Đang vận chuyển (trừ kho)
  fulfillmentType: 'STORE_PICKUP' | 'HOME_DELIVERY',
  subtotal, shippingFee, vatTotal, discountType, discountValue, grandTotal,
  deposit: { amount: number, percent: number | null } | null,  // percent = null khi nhập theo số tiền
  amountDue,                          // = grandTotal − deposit.amount; số shipper thu khi giao
  collection: {                       // null tới khi giao
    method: 'CASH' | 'BANK_TRANSFER_QR' | 'NONE', amount, collectedBy: UserRef | null, collectedAt,
    cashRemittanceStatus: 'NOT_APPLICABLE' | 'PENDING' | 'RECEIVED',  // tiền mặt shipper đã nộp lại chưa – lưu ở Payment.remittanceStatus
    remittanceConfirmedBy: UserRef | null, remittanceConfirmedAt: string | null,
  } | null,
  paymentStatus: OrderPaymentStatus,  // UNPAID → PARTIALLY_PAID (đã cọc) → PAID
  recipientName, recipientPhone, deliveryAddress, requestedDeliveryDate, channelOrderRef,
  note, createdAt, updatedAt,
  deliveredAt: string | null,         // ISO; lúc hàng tới tay khách (`deliver` thành công, hoặc khách nhận tại quầy); null khi chưa giao. Doanh thu ghi vào ngày này
  completedAt: string | null,         // ISO; lúc đơn `COMPLETED` (hành trình kết thúc, có thể sau `deliveredAt` nhiều ngày)
  paymentTerms: 'NORMAL' | 'CREDIT', // CREDIT = đơn công nợ (khách nhận hàng rồi trả sau), xem §5c
  debtDueDate: string | null,         // 'YYYY-MM-DD'; hạn trả nợ, tuỳ chọn, chỉ có ý nghĩa với đơn CREDIT
  debt: { amount, paid, returned, outstanding } | null,  // đơn CREDIT luôn có object (kể cả 0), đơn NORMAL là null; outstanding = amount − paid − returned
  items: OrderLine[],
  shipments: { id, status, carrierType, carrierName, trackingCode, driver: UserRef | null }[],
  returns: { id, code, status }[],
}
OrderLine = {
  id, productItemId, productName, sku, variantLabel, status: OrderItemStatus, lineType: OrderLineType,
  parentItemId: string | null, quantity, listUnitPrice, unitPrice, discountAmount, lineTotal,
  returnedQuantity, sourceLocation: { id, name } | null,
  isCustom, customization: OrderItemCustomization | null,
  stockCheck: StockCheck | null,      // null với dòng COMBO / SERVICE và sau khi đã ship
}
StockCheck = {                        // tính lúc đọc (B-2), KHÔNG phải số đã giữ cho đơn này
  status: 'ENOUGH' | 'PARTIAL' | 'OUT',   // Đủ hàng / Thiếu một phần / Hết hàng (P0-2)
  stock, shortQuantity,               // stock = trên kệ (stock − locked_stock); shortQuantity = max(0, quantity − stock); kho nào: CHỜ CHỐT (B-2)
}
OrderItemCustomization = { lengthCm, widthCm, heightCm, material, color, fabricCode, note, attachmentUrls: string[],
  specs: { name, value, unit? }[] }
UserRef = { id, name, phoneNumber }
```

`OrderListItem` = `OrderDetail` bỏ `items/shipments/returns`, thêm `itemCount` và
`stockSummary: 'ENOUGH' | 'PARTIAL' | 'OUT' | null` (dòng tệ nhất; null khi đã ship) –
để danh sách lọc được "đơn đi được ngay". Từ 2026-11-08 thêm
`latestShipment: { id, status, carrierType } | null` (lần giao mới nhất), để ô chọn shipper ở
danh sách gọi được `PATCH /shipments/:id/driver`.

`stockCheck` so **từng dòng riêng với hàng trên kệ** (đã trừ phần khoá cho các đơn **đã đóng gói**),
không trừ cho các đơn chưa đóng gói: hai đơn `CONFIRMED` cùng cần 1 cái tủ và kệ còn 1 thì cả hai
đều hiện "Đủ hàng"; đơn nào đóng gói trước lấy cái tủ, đơn kia chuyển "Hết hàng" và bị chặn ở `pack`.
Người dùng chọn đơn đi trước; con số tổng thiếu (đã trừ phần đã đặt xưởng) nằm ở danh sách cần sản xuất (§3).

**`production` trên từng dòng** (2026-11-19, cả `GET /orders` và `GET /orders/:id`): `production: { openQuantity, requests: [{ id, code, status, quantity, receivedQuantity }] }` từ các dòng YCSX gắn `orderItemId` của dòng đó mà YCSX còn mở (`DRAFT` / `SENT` / `PARTIALLY_RECEIVED`); `openQuantity = Σ (quantity − receivedQuantity)`. Dòng chưa đặt xưởng: `{ openQuantity: 0, requests: [], progress: [], orderableQuantity, coveringRequests: [] }`.

**Còn đặt xưởng được bao nhiêu** (2026-11-19, bổ sung): `production.orderableQuantity = min(phần dòng còn cần − covered, số thiếu chung)`, trong đó phần dòng còn cần = `remainingNeedOf` (hàng may đo = cả dòng, hàng chuẩn = `stockCheck.shortQuantity`), `covered` = phần của dòng đã có YCSX **gắn đúng dòng đó, cùng địa điểm và SKU** đứng ra nhận (YCSX cũ nhất trước, tối đa bằng số lượng dòng, tính trên phần còn chờ `quantity − receivedQuantity`), và số thiếu chung = `shortQuantity` của dòng (địa điểm, SKU) trong danh sách cần sản xuất (§3, tính cả YCSX đặt chung không gắn dòng). `null` = không biết (dòng không có stockCheck hoặc không nằm trong nhu cầu). `production.coveringRequests: [{ id, code, status, openQuantity }]` = YCSX đặt chung còn chờ hàng ở dòng chung đó. `production.openQuantity` / `requests` giữ nguyên nghĩa (YCSX gắn dòng còn mở, mọi địa điểm).

**Tiến độ** `production.progress: [{ id, code, status, supplierName, location: { id, name }, sentAt, acceptedAt, expectedReadyDate (YYYY-MM-DD | null), quantity, receivedQuantity, deliveringQuantity, closedShort }]`: mọi YCSX gắn dòng chưa `CANCELLED` (kể cả `COMPLETED`), cũ nhất trước; `deliveringQuantity` = Σ số xưởng đã ghi giao trên phiếu `PENDING` chưa được nơi nhận xác nhận; `closedShort` = `COMPLETED` mà nhận ít hơn đặt.

`POST/PATCH /production-requests` và `POST …/items` dùng đúng phép tính đó làm guard cho các dòng có `orderItemId` (dòng không gắn đơn không bị chặn): mỗi dòng <= `orderableQuantity`, và các dòng của một yêu cầu cùng (địa điểm, SKU) cộng lại <= số thiếu chung; vượt thì `409 PRODUCTION_EXCEEDS_ORDER_SHORTAGE` (thân lỗi có `orderCode`, `orderItemId`, `need`, `alreadyOpen` (= covered), `requested`, và thêm `orderable`, `scope` = `LINE` | `POOL`, `coveredBy`: mã YCSX đang che).

**Kho dùng để tính `stock`** (theo `sourceLocationId` của dòng, hay tổng các kho): **chờ chốt** (Notion
B-2). Mọi chỗ trong file này ghi "tại `sourceLocation`" là đề xuất cho tới khi chốt.

### Nhật ký thao tác (`OrderEvent`, 2026-11-10)

`GET /orders/:id/events` → `{ success, data: OrderEvent[] }`, sắp `occurredAt ASC, id ASC`. Chỉ ghi thêm; mỗi sự kiện ghi trong cùng transaction với thay đổi, sau khi lệnh chiếm trạng thái thành công, nên lần bị từ chối không để lại gì. Đơn tạo trước 2026-11-10 không có nhật ký.

```ts
type OrderEvent = {
  id: string;
  type: OrderEventType;          // 29 giá trị bên dưới; màn hình gặp loại lạ thì hiện mã gốc
  fromStatus: OrderStatus | null; // chỉ có khi sự kiện đổi trạng thái đơn
  toStatus: OrderStatus | null;
  source: 'USER' | 'SYSTEM' | 'WEBHOOK'; // WEBHOOK = SePay báo tiền về, không có actor
  actorId: string | null;         // null với WEBHOOK/SYSTEM, hoặc khi tài khoản đã bị xoá
  actorName: string | null;       // chụp lúc ghi: "Họ Tên", thiếu tên thì số điện thoại
  actorRole: string | null;       // STAFF: tên Role (null nếu chưa có); TENANT_OWNER / ADMIN: mã systemRole
  changes: Record<string, { from: string | number | boolean | null; to: string | number | boolean | null }> | null;
  metadata: OrderEventMetadata | null;
  occurredAt: string;             // ISO
};
```

`OrderEventType`: `CREATED, EDITED, CUSTOMIZATION_SET, ASSIGNEE_CHANGED, PRIORITY_CHANGED, PACKED, SHIPMENT_CREATED, PICKED_UP, DRIVER_CHANGED, SHIPPED, OUT_FOR_DELIVERY, DELIVERED, DELIVERY_FAILED, DEPOSIT_RECORDED, CASH_COLLECTED, QR_PAID, REMITTANCE_CONFIRMED, PAID_OFFLINE, PICKUP_COLLECTED, PICKUP_HANDED_OVER, CANCELLED, STATUS_CHANGED, RETURN_CREATED, RETURN_RECEIVED, RETURN_INSPECTED, RETURN_CANCELLED, REPLACEMENT_LINKED, PRODUCTION_REQUESTED, PRODUCTION_RECEIVED`.

`changes` (EDITED, ASSIGNEE_CHANGED, PRIORITY_CHANGED, DRIVER_CHANGED, SHIPMENT_CREATED khi có shipper) chỉ chứa giá trị hiển thị được: tiền là số đồng, `requestedDeliveryDate` là `YYYY-MM-DD`, `priority` / `fulfillmentType` là mã, `assignee` / `driver` / `customer` / `sourceLocation` là **tên**. Khoá có thể gặp: `recipientName, recipientPhone, deliveryAddress, requestedDeliveryDate, note, fulfillmentType, customer, sourceLocation, shippingFee, discountType, discountValue, depositAmount, grandTotal, assignee, priority, driver`. Chỉ trường đã đổi mới có mặt.

```ts
type OrderEventMetadata = {  // mọi khoá đều tuỳ chọn
  refType?: 'SHIPMENT' | 'ORDER_RETURN' | 'PRODUCTION_REQUEST' | 'ORDER';
  refId?: string; refCode?: string | null;  // chứng từ liên quan; SHIPMENT: refCode = mã vận đơn nếu có
  amount?: number; method?: string; paymentId?: string; paymentReference?: string | null; sepayTransactionId?: string | null;
  refundAmount?: number; refundMethod?: string | null; reason?: string | null; note?: string | null; receiverName?: string | null;
  fulfillmentId?: string; packageCount?: number;
  carrierType?: string; carrierName?: string | null; trackingCode?: string | null;
  fromId?: string | null; toId?: string | null;  // id người cũ / mới (ASSIGNEE_CHANGED, DRIVER_CHANGED; SHIPMENT_CREATED: toId = shipper)
  itemId?: string; sku?: string; productName?: string; firstTime?: boolean;  // CUSTOMIZATION_SET
  deliveryCode?: string | null; quantity?: number;  // PRODUCTION_RECEIVED
  grandTotal?: number; fulfillmentType?: string; paymentMethod?: string | null;  // CREATED
  good?: number; damaged?: number;  // RETURN_INSPECTED (số lượng theo tình trạng)
  orderSettled?: boolean;  // QR_PAID của lần giao: đơn có được chốt COMPLETED không
  returnId?: string; returnCode?: string | null; shipmentId?: string | null;
  lines?: { added: { name; sku; quantity }[]; removed: { name; sku; quantity }[]; changed: { name; sku; quantity?: { from; to }; unitPrice?: { from; to } }[] };  // chỉ EDITED
};
```

Gắn đơn mua lại (`REPLACEMENT_LINKED`) ghi hai sự kiện: ở đơn gốc `refType: 'ORDER'` trỏ tới đơn mua lại (kèm `returnId`, `returnCode`), ở đơn mua lại `refType: 'ORDER_RETURN'` trỏ ngược về phiếu hoàn.

### Route

| Route | Quyền | Body / query | Task (BE · FE) |
|---|---|---|---|
| `GET /orders` | `orders:read` (+`view_all` để xem mọi chi nhánh) | `page, limit, search` (mã đơn, tên/SĐT khách), `status`, `channel`, `assigneeId`, `branchId`, `priority`, `fulfillmentType`, `stockSummary`, `cashRemittanceStatus`, `attention` (`SHORT` \| `DUE_SOON` \| `PICKUP_OVERDUE`), `from`, `to`, `sort` (`createdAt` \| `requestedDeliveryDate` \| `priority`), `excludePos` (`true` = bỏ đơn POS `TAKEAWAY`; **màn hành trình phải gửi** – POS liệt kê qua cùng route nên mặc định không lọc, chốt 2026-10-06) | A-9 · D-1 |
| `GET /orders/:id` | `orders:read` | → `OrderDetail` | A-9 · D-3 |
| `GET /orders/:id/events` | `orders:read` | → `OrderEvent[]` (nhật ký thao tác, cũ nhất trước, không phân trang). Đơn khác tenant → 404 `ORDER_NOT_FOUND`; đơn chi nhánh khác khi không có `orders:view_all` → 403 `ORDER_BRANCH_DENIED`, như `GET /orders/:id` | 2026-11-10 |
| `GET /orders/source-locations` | `orders:create` hoặc `orders:update` | → `[{ id, type, name, defaultFulfillmentLocationId }]`: chi nhánh và kho còn hoạt động, cho ô "Nơi bán" và "Nguồn hàng". `branchId` của `POST /orders` nhận cả kho (mỗi kho có một dòng `branches` cùng id). Hàng hỏng không bao giờ được bán vì nằm ở lô riêng (§3 "Hàng hỏng"). `assigneeId` phải là chủ shop hoặc nhân viên làm việc tại địa điểm bán của đơn, khác → 400 `ORDER_ASSIGNEE_WRONG_LOCATION`, áp dụng khi tạo đơn và khi đổi người phụ trách. Route riêng vì nhân viên bán hàng chỉ có `read_own` trên chi nhánh / kho. Màn tạo đơn chọn một nguồn cho cả đơn và gửi vào `sourceLocationId` của mọi dòng, vì `pack` chỉ nhận đơn xuất từ một nơi (`FULFILLMENT_MULTIPLE_SOURCES`). | – · – |
| `POST /orders/pos` | `orders:create` | Bán tại quầy (thu và trừ kho ngay). `paymentMethod: SEPAY` → đơn `PENDING` chờ QR. Trả `{ order, qrUrl: string \| null, qrExpiresAt: string \| null }`: `qrExpiresAt` (ISO) = lúc tạo đơn + 15 phút, FE đếm ngược theo giá trị này. Mã QR **chỉ** phát qua `sepayQrView`. | – · – |
| `POST /orders/pos/:id/cancel` | `orders:create` **hoặc** `orders:update` (guard); service: người chỉ có `create` chỉ huỷ được đơn do **chính mình** lên, đơn người khác → 403 `ORDER_STEP_DENIED` | `{ reason? }` (≤ 500 ký tự; mặc định `Khách không thanh toán QR`) – huỷ đơn quầy **đang chờ QR** (`TAKEAWAY` + `PENDING` + `SEPAY`): hàng về kho (`SALE_REVERSAL`), hoá đơn nháp bị huỷ, sự kiện `CANCELLED` (nguồn `USER`). Đơn không còn chờ QR → 409 `ORDER_NOT_PENDING_SEPAY`; đơn vừa được trả / huỷ ở chỗ khác → 409 `ORDER_PAYMENT_CONFLICT`. Phát socket `order:cancelled` `{ orderId, status: 'CANCELLED', reason: 'MANUAL' }`. `PATCH /orders/:id/status` → `CANCELLED` của đơn `PENDING` đi qua cùng hàm này. Trả `Order`. Test: `test/sepay-qr-expiry.e2e-spec.ts` | – · – |
| `POST /orders` | `orders:create` | `CreateOrderDto` dưới → đơn **`CONFIRMED`**, `confirmedBy` = người tạo. Không giữ hàng, không chặn vì tồn kho. Ghi `Payment` cọc (E-5). | A-2 · D-2 |
| `PATCH /orders/:id` | `orders:update` | `UpdateOrderDto`: field của create trừ `branchId`, **mọi field tuỳ chọn** (không gửi = giữ nguyên; `discountType: null` / `appliedPromotions: []` = bỏ giảm giá). Chỉ khi đơn **chưa Đang vận chuyển** (`CONFIRMED` / `PACKED` / `PICKED_UP`) và không phải đơn POS → khác: `ORDER_NOT_EDITABLE`. **`items` chỉ sửa được khi `CONFIRMED`** (chốt 2026-10-06): đã `PACKED` / `PICKED_UP` thì hàng đã khoá đúng theo các dòng → `ORDER_NOT_EDITABLE`, muốn đổi hàng thì hủy rồi tạo lại; các field khác vẫn sửa được. `items` gửi lên là **toàn bộ danh sách dòng mới**: dòng có `id` = dòng cũ sửa tại chỗ (không đổi được `productItemId` → `ORDER_NOT_EDITABLE`; không gửi `unitPrice` thì giữ giá đã thoả thuận; `listUnitPrice` giữ bản chụp cũ; combo co giãn dòng con theo số lượng, giữ kho xuất), không có `id` = dòng mới, dòng cũ vắng mặt = bị xoá (dòng đã nằm trong YCSX → `ORDER_ITEM_IN_PRODUCTION`); `id` lạ → `ORDER_ITEM_NOT_FOUND`. Đổi item / giảm giá / khuyến mãi / phí ship thì tính lại `subtotal`, `grandTotal`; cọc theo % tính lại theo tổng mới. **Tiền cọc sau khi sửa phải bằng số đã thu** (Σ DEPOSIT − Σ REFUND): lệch → 409 `ORDER_DEPOSIT_CHANGED` kèm `deposit: { held, amount, difference }`, không lưu gì; FE hỏi lại rồi gửi `deposit: { type: AMOUNT, value: held }` để giữ nguyên số tiền (thu thêm / trả bớt khi sửa đơn là E-5). `sourceLocationId` (tuỳ chọn) đổi nơi lấy hàng của **cả đơn**, chỉ khi `CONFIRMED`; đã đóng gói → `ORDER_NOT_EDITABLE` vì hàng đã khoá tại nơi cũ. Yêu cầu sản xuất đang mở giữ nguyên nơi nhận. Ghi đè đồng thời → `ORDER_STATUS_CONFLICT`. Trả về `OrderDetail`. Test: `test/order-edit.e2e-spec.ts`. | A-8 · D-7 |
| `PATCH /orders/:id/assignee` | chủ shop · người đang phụ trách · `orders:update` (kiểm trong service, chốt 2026-11-08) | `{ assigneeId }` – đổi bao nhiêu lần cũng được, khi đơn chưa Đang vận chuyển (kể cả đã đóng gói). Người khác → `ORDER_STEP_DENIED`. Người phụ trách mới phải là tài khoản ACTIVE của shop (`ORDER_ASSIGNEE_INVALID`) làm tại nơi bán, trừ chủ shop (`ORDER_ASSIGNEE_WRONG_LOCATION`). Người đang phụ trách giao lại thì lúc ghi vẫn phải đang phụ trách, không thì `ORDER_STATUS_CONFLICT`. Báo `ORDER_ASSIGNED` cho người mới và `ORDER_UNASSIGNED` cho người cũ, trừ chính người vừa đổi. Trả về `OrderDetail` | A-8 · D-7 |
| `GET /orders/:id/assignees` | như `PATCH /orders/:id/assignee` | Người nhận được đơn này cho ô chọn: `[{ id, name, phoneNumber, isOwner, isCurrent }]` – nhân viên ACTIVE làm tại nơi bán và chủ shop. Đơn đã giao đi → `ORDER_NOT_EDITABLE` | D-7 |
| `PATCH /orders/:id/priority` | `orders:update` | `{ priority }` – khi đơn chưa Đang vận chuyển (không cần mở form sửa đơn). Trả về `OrderDetail` | A-8 · D-7 |
| `PUT /orders/:id/items/:itemId/customization` | `orders:update` | `OrderItemCustomization` – **gửi đủ mỗi lần** (field không gửi = xoá khỏi bản thông số). Lần đầu: tạo ProductItem mới cùng sản phẩm (SKU `<SKU gốc>-C…`, giữ giá / VAT / kiện `ProductPackage`; kích thước lấy từ thông số, thiếu thì lấy của SKU gốc; `material` / `color` / `fabricCode` / `specs` thành `ProductItemDetail`, thay chi tiết cùng tên của SKU gốc; `attachmentUrls` thành ảnh), chuyển dòng sang, `isCustom = true`; YCSX **nháp** đang trỏ vào dòng chuyển theo item mới. Lần sau: sửa đúng item đó. Dòng `PRODUCT` hoặc `COMBO_COMPONENT`; dòng `COMBO` / `SERVICE` → `ORDER_ITEM_NOT_CUSTOMIZABLE`. Chỉ khi `CONFIRMED` (khác, hoặc POS → `ORDER_NOT_EDITABLE`); khoá khi dòng đã nằm trong một YCSX `SENT` / `PARTIALLY_RECEIVED` / `COMPLETED` (§3) → `ORDER_ITEM_CUSTOM_LOCKED`; dòng không thuộc đơn → `ORDER_ITEM_NOT_FOUND`. Không kiểm `ProductItem.allowCustomization` (chưa có API nào đặt được cờ này). Cũng nhận được trong `POST /orders` qua `items[].customization` (cùng transaction tạo đơn); `PATCH /orders/:id` **không** nhận. Trả về `OrderDetail`. Test: `test/order-customization.e2e-spec.ts`. | A-4 · D-2 (đơn tay), D-8 (Shopee, Phase 2) |
| `POST /orders/:id/pack` | chủ shop · người phụ trách đơn · `orders:pack` tại kho xuất *(xem "Ai làm bước nào" dưới bảng)* | `{ note? }` (ghi vào `Fulfillment.exceptionNote`) – `CONFIRMED` → `PACKED`. Trong **một transaction**: nhận đơn bằng `updateMany(status: CONFIRMED)` (thua → `ORDER_STATUS_CONFLICT` 409), tạo `Fulfillment` `PACKED` + `FulfillmentItem` + **FulfillmentPackage tự sinh** (mỗi đơn vị × mỗi `ProductPackage` của SKU, không khai báo = 1 thùng; mã `PK…`), ghi `verifiedBy` = người bấm. **Khoá hàng** (`lockStock`) từng dòng `STOCKED_LINE_TYPES` tại kho đóng gói, cùng transaction; dòng nào `actualStock < quantity` → `INSUFFICIENT_STOCK` (400) liệt kê mọi dòng thiếu, không khoá dòng nào. Không trừ `stock`. `notifyLowStock` sau commit. Kho đóng gói = `sourceLocationId` chung của các dòng (nhiều kho → `FULFILLMENT_MULTIPLE_SOURCES`, có dòng thiếu kho xuất → `FULFILLMENT_LINE_NO_SOURCE`, không dòng nào có tồn → `FULFILLMENT_NOTHING_TO_PACK`, đều 409); người không thuộc ba nhóm được làm → `ORDER_STEP_DENIED` (403). Đơn không ở `CONFIRMED` → `ORDER_STATUS_TRANSITION_INVALID` (tạm, tới khi có A-1). Trả về Fulfillment kèm `items`, `packages`. Dòng đơn giữ `PENDING`. Test: `test/order-pack.e2e-spec.ts`. | C-1 · C-6 |
| `POST /orders/:id/ship` | chủ shop · người phụ trách đơn · `orders:ship` tại kho của fulfillment | `{ note? }` (ghi vào nhật trình shipment) – `PICKED_UP` → `SHIPPING`. Trong **một transaction**: nhận đơn bằng `updateMany(status: PICKED_UP)` (thua → `ORDER_STATUS_CONFLICT`), hàng đã được khoá lúc `pack`, nên `shipLockedStock` từng dòng **của fulfillment `HANDED_OVER`** (chứng từ khoá – giống A-5 trả khoá theo đúng các dòng đó) tại `fulfillment.locationId`, ghi sổ `SALE` kèm `orderItemId`; khoá không khớp → `INVENTORY_LOCK_MISMATCH` (409) – lỗi dữ liệu, không phải thiếu hàng. *(Bản trước: gom dòng thiếu → `ORDER_SHIP_INSUFFICIENT_STOCK`; không còn cần vì `pack` đã chặn.)* Dòng đã trừ → `SHIPPED` (dòng COMBO cha / dịch vụ không có tồn nên giữ nguyên), ghi `unitCostPrice`, `shippedBy/At`, shipment đang mở `PICKED_UP` → `IN_TRANSIT` + event. Không có fulfillment đã bàn giao / shipment đang mở → `SHIPMENT_FULFILLMENT_NOT_HANDED_OVER`. **Không** `notifyLowStock`: hàng trên kệ không đổi (khoá đã trừ khỏi kệ từ lúc đóng gói), nên không có ngưỡng mới nào bị vượt. Trả về `Shipment` (§4). Test: `test/order-ship.e2e-spec.ts`. | C-2 · C-9 |
| `POST /orders/:id/pickup/collect` | chủ shop · người phụ trách đơn · `orders:ship` tại kho đóng gói *(cùng nhóm với `ship`)* | `{ method: 'CASH' \| 'BANK_TRANSFER_QR', note? }` – **chỉ đơn `STORE_PICKUP` đang `PACKED`** (đang chờ khách). Thu **số còn lại** = `grandTotal` − Σ khoản đã thu (cọc, thanh toán còn lại, một lần) + Σ hoàn; do server tính, client không gửi số tiền. Không còn gì phải thu → 400 `ORDER_COLLECTION_AMOUNT_MISMATCH`. `CASH`: ghi `Payment { BALANCE, CASH, PAID }` ngay (`remittanceStatus` giữ `NOT_APPLICABLE`: tiền thu tại cửa hàng, không qua shipper), khoản QR đang chờ nếu có thì `CANCELLED`, đơn `paymentStatus = PAID`. `BANK_TRANSFER_QR`: cần tài khoản ngân hàng của shop (`TENANT_BANKING_NOT_CONFIGURED`); ghi `Payment { BALANCE, SEPAY, PENDING, paymentReference ORD… }`, trả `payment.qrUrl`; bấm lại khi khoản chờ còn đúng số tiền **và còn hạn** thì dùng lại khoản đó (mã QR không đổi); khoản đã hết hạn thì huỷ (số khoản huỷ phải khớp số khoản đang mở, lệch → 409 `ORDER_QR_PAYMENT_NOT_PENDING`) và phát mã **mới** (không bao giờ trả mã đã hết hạn). Tiền về qua webhook SePay (`settleSepayBalance`): khoản `PAID`, đơn `paymentStatus = PAID` nhưng **vẫn `PACKED`**, nhân viên bấm `hand-over` sau. Trả về `{ order, payment: { reference, amount, status: 'PENDING', qrUrl: string, expiresAt: string } \| null }` (`expiresAt` ISO, hạn 15 phút; `null` khi `CASH`). Test: `test/order-pickup.e2e-spec.ts`, `test/sepay-qr-expiry.e2e-spec.ts`. | – · – |
| `POST /orders/:id/pickup/hand-over` | như `pickup/collect` | `{ receiverName?, note? }` – giao hàng cho khách tại quầy, `PACKED` → `COMPLETED`, **không có shipment**. Yêu cầu số còn phải thu = 0 (còn tiền, kể cả QR chưa về → 409 `ORDER_PICKUP_BALANCE_DUE`). Trong **một transaction**: nhận đơn bằng `updateMany(status: PACKED)` (thua → `ORDER_STATUS_CONFLICT`), `shipLockedStock` từng dòng của fulfillment `PACKED` (giống `ship`: ghi sổ `SALE` kèm `orderItemId`, rút theo lô), dòng đơn → `SHIPPED`, fulfillment → `HANDED_OVER`, `shippedBy/At`, phát hành hoá đơn (`issueForOrder`). `receiverName`/`note` nối vào `Order.note` dạng `[Giao tại quầy] …`. Đơn không phải `STORE_PICKUP` → 400 `ORDER_NOT_STORE_PICKUP`; không ở `PACKED` → 409 `ORDER_PICKUP_NOT_READY`. Trả về `{ order }`. | – · – |
| `POST /orders/:id/confirm-remittance` | `orders:confirm_cash` | `{ amount, note? }` – đơn `RECEIVED` có khoản `BALANCE` `PAID` `remittanceStatus = PENDING` (shipper đang giữ tiền mặt) → khoản `remittanceStatus = RECEIVED` (+ `remittanceConfirmedBy/At`; `note` nối vào ghi chú của khoản), đơn `COMPLETED`. Không có tiền mặt đang chờ (đơn QR chờ SePay, đơn chưa giao, đã xác nhận rồi) → 409 `ORDER_REMITTANCE_NOT_PENDING`. `amount` ≠ số shipper đã thu → 400 `ORDER_REMITTANCE_AMOUNT_MISMATCH` kèm `remittance: { held, amount, difference }` (chủ phải nhận **đủ**; nộp thiếu xử lý thế nào: chờ chốt). Ghi `CashFlow` INCOME tiền mặt ở bước này. **Không còn phát hành hoá đơn hay ghi `SALE` với đơn mới** (đã làm lúc `deliver`, kèm `delivered_at`); nhánh đó chỉ giữ dự phòng cho đơn `RECEIVED` có trước khi deploy mà chưa có hoá đơn / `SALE`. Trả về `OrderDetail`. Test: `test/order-remittance.e2e-spec.ts`. | A-10 · D-9 |
| `POST /orders/:id/confirm` | `orders:confirm` | *(Shopee – sau)* `{ assigneeId, lines?: [{ orderItemId, sourceLocationId?, customization? }] }` – `PENDING_CONFIRMATION` → `CONFIRMED`. Không giữ hàng. | A-3 · D-3 (Phase 2) |
| `POST /orders/:id/cancel` | `orders:update` | `{ reason?, refundAmount?, refundMethod? }` – **chốt 2026-10-05**. Cho phép `CONFIRMED` / `PACKED` / `PICKED_UP` (chưa trừ kho); từ `SHIPPING` trở đi, hoặc đơn POS (`TAKEAWAY`, hủy qua `PATCH /orders/:id/status`) → `ORDER_CANCEL_NOT_ALLOWED` (409). Một transaction: nhận đơn bằng `updateMany(status)` (thua → `ORDER_STATUS_CONFLICT`), ghi `cancelledBy/At`, `cancelReason`; fulfillment `PACKED` / `HANDED_OVER` → `releaseLockedStock` từng dòng tại kho đóng gói rồi `CANCELLED`; shipment chưa kết thúc → `CANCELLED`; dòng `PENDING` → `CANCELLED`. **Tiền cọc**: đơn có cọc thì bắt buộc `refundAmount` (0 → số cọc còn giữ; thiếu → `ORDER_REFUND_AMOUNT_REQUIRED`, vượt → `ORDER_REFUND_EXCEEDS_DEPOSIT`); > 0 thì ghi `Payment { kind: REFUND, status: PAID, refundOfPaymentId }` (`refundMethod` mặc định = cách đã cọc), phần còn lại shop giữ; `paymentStatus` → `REFUNDED` / `PARTIALLY_REFUNDED` (hoàn 0 thì giữ nguyên). **YCSX** của các dòng: không đụng (hàng xưởng về thành tồn bán được), trả kèm `openProductionRequests` để người dùng tự xử lý. Trả về `{ order, refund: { held, refunded, kept } | null, openProductionRequests }`. Test: `test/order-cancel.e2e-spec.ts`. | A-5 · – |
| `PATCH /orders/:id/status`, `POST /orders/:id/pay-offline` | như cũ | **POS bán tại quầy** – vẫn dùng, ngoài hành trình. | E-5 · E-6 |

**Ai làm bước nào** (chốt 2026-10-06) – áp cho `pack`, `POST /shipments`, `PATCH /shipments/:id/driver`,
`ship`, và các bước sau của hành trình khi được viết (giao hàng C-5…):

- **Chủ shop** (và admin): mọi bước, mọi nơi.
- **Người phụ trách đơn** (`Order.assigneeId`): **toàn quyền với đúng đơn đó**, từ lúc được gán tới hết
  hành trình, **ở bất kỳ kho nào**, không cần quyền trong role. Người phụ trách là người làm hết các
  bước; người tạo đơn có khi chỉ "đứng page tạo đơn".
- **Người có quyền theo role**: chỉ bước mà quyền đó cho phép, và **chỉ tại nơi mình được phân công**
  (kho xuất khi đóng gói, kho của fulfillment khi lấy hàng / đổi shipper / ship).

Một hàm duy nhất quyết định – `assertOrderStepAccess` (`src/modules/orders/order-handler.ts`); khác cả
ba → `ORDER_STEP_DENIED` (403). Vì người phụ trách không cần quyền, các route này **không có
`@Permissions`** – guard chạy trước khi biết đơn là của ai, nên quyền được kiểm trong service. Quyền
người phụ trách được suy ra lúc kiểm tra, không gán vào role rồi thu hồi: một cặp `resource:action` không
gắn được với một đơn. Người được phép **nhờ là người phụ trách** thì câu nhận đơn thêm điều kiện
`assigneeId = mình` – đổi người phụ trách (A-8) đúng lúc đang bấm thì người cũ nhận `ORDER_STATUS_CONFLICT`.

```ts
CreateOrderDto = {
  branchId: string; customerId?: string; customer?: { name: string; phone?: string; address?: string };
  assigneeId: string;                   // bắt buộc – chọn ngay trên form (ORDER_ASSIGNEE_REQUIRED / _INVALID)
  fulfillmentType: 'STORE_PICKUP' | 'HOME_DELIVERY';
  priority?: OrderPriority;             // mặc định NORMAL
  items: {
    productItemId: string; quantity: number;
    unitPrice?: number;                 // giá thoả thuận; bỏ trống = retailPrice
    discountAmount?: number;
    sourceLocationId?: string;          // kho dự kiến xuất; mặc định = Location.defaultFulfillmentLocationId của chi nhánh, rồi chính chi nhánh
    customization?: OrderItemCustomization; // có → dòng custom (A-4)
  }[];
  shippingFee?: number; discountType?: 'ORDER'; discountValue?: number; appliedPromotions?: { promotionId }[];
  deposit?: { type: 'AMOUNT' | 'PERCENT'; value: number; method: 'CASH' | 'BANK_TRANSFER' };
  recipientName?: string; recipientPhone?: string; deliveryAddress?: string;
  requestedDeliveryDate?: string;       // thời gian khách hẹn giao (GĐ1 – Bước 3)
  note?: string;
}
```

**Tiền cọc** (chỉ đơn tay, A-2 · D-2; ghi Payment qua E-5):
- `PERCENT`: `0 < value ≤ 100`, tính trên `grandTotal` (đã trừ giảm giá), làm tròn tới đồng. Lưu cả
  `depositAmount` lẫn `depositPercent`. `AMOUNT`: lưu `depositAmount`, `depositPercent = null`.
- `depositAmount > grandTotal` → `ORDER_DEPOSIT_EXCEEDS_TOTAL`.
- Ghi một `Payment { kind: DEPOSIT, status: PAID, method }` cùng transaction tạo đơn → `paymentStatus`
  = `PARTIALLY_PAID` (hoặc `PAID` nếu cọc 100%). Client **không** gửi `amountDue` – server tính.
- Sửa đơn khi cọc theo % → số tiền cọc tính lại theo tổng mới **nhưng tiền đã thu không tự đổi**:
  nếu số mới lệch `Payment` DEPOSIT đã ghi thì trả `ORDER_DEPOSIT_CHANGED` kèm số chênh, FE hỏi lại
  người dùng. *(Cách xử lý chênh lệch: chờ chốt cùng phần hủy đơn.)*

Combo: dòng `COMBO` (giá) + các dòng con `COMBO_COMPONENT` (giá 0, `parentItemId`) do server bung từ
`ComboComponent` – client chỉ gửi `productItemId` của combo. `stockCheck` và trừ kho đi theo **từng
dòng con**; thiếu một món không chặn hiển thị các món còn lại.

**Phạm vi:** đơn tạo tay (`MANUAL`) và đơn Shopee đều là **đơn khách đặt qua mạng** – hành trình này chỉ nói về hai loại đó. **Bán tại quầy là POS**, vẫn dùng song song, không đi qua hành trình: đơn POS lưu `fulfillmentType: TAKEAWAY`, thanh toán và trừ tồn ngay lúc bán qua các route legacy bên dưới, và **không** được hiện trong danh sách đơn của hành trình (`GET /orders` của hành trình lọc bỏ `TAKEAWAY`).

### Sổ tiền: nền và sửa lỗi đua (2026-11-11, Phase 1-2 của kế hoạch sổ cái)

Không đổi route nào về tên hay quyền (không thêm quyền mới). Thay đổi hành vi và dữ liệu:

- **`orders.paymentStatus` do một quy tắc duy nhất suy ra** từ các khoản `Payment` PAID (`derivePaymentStatus`, xem CLAUDE.md "Money ledger rules"); route nào ghi tiền xong cũng đồng bộ lại. Hệ quả nhìn thấy được: **đơn đã có hoàn tiền thì "còn phải thu" = 0** (`pickup/collect` trả 400 `ORDER_COLLECTION_AMOUNT_MISMATCH`); cọc shop giữ lại khi huỷ vẫn là `PARTIALLY_PAID` (không phải `REFUNDED`); khách trả dư rồi được hoàn phần dư vẫn là `PAID`. Số shipper thu khi giao (`deliver`) là **số còn phải thu thật** (tổng đơn trừ mọi khoản đã thu), không còn là `tổng − cọc`; số lệch giữa lúc bấm và lúc ghi → 400 `ORDER_COLLECTION_AMOUNT_MISMATCH`. Đơn lập trước khi cọc có `Payment` (chỉ có `depositAmount`) vẫn tính cọc.
- **Trường mới trên đơn**: `completedAt` (ISO | null) trong list và detail: lúc đơn `COMPLETED` (đơn cũ: ngày phát hành hoá đơn, hoặc `updatedAt`). `amountDue` ở list / detail vẫn là `grandTotal − deposit.amount` (hiển thị); `paymentSummary` sẽ có ở Phase 6.
- **`Payment`** (chưa trả ra ở `GET /orders`; có ở `shipment.payment`): `kind` thêm `CHANGE` (tiền thối quầy, ghi từ Phase 3); cột mới `requestedAmount` (số QR đã yêu cầu; `amount` là tiền thực về), `cancelledAt` / `cancelledBy` (huỷ tay: thu tiền mặt thay QR, tạo lại mã, huỷ đơn, rời luồng khách tới lấy; cron hết hạn đặt `EXPIRED` và để trống), `remittanceNote` (ghi chú của người xác nhận nhận tiền). **`POST /orders/:id/confirm-remittance` không còn nối ghi chú vào `Payment.note`**: `note` giữ lời người thu, ghi chú của chủ nằm ở `remittanceNote`.
- **`CashFlow`** (`GET /cash-flows`, `/stats/cashflow*`): hai cột mới `category` (`ORDER_PAYMENT` | `UNALLOCATED_RECEIPT` | `ORDER_REFUND` | `SALE_CHANGE` | `SUPPLIER_PAYMENT` | `UNALLOCATED_REFUND`) và `fund` (`DRAWER` | `OWNER` | `BANK`). Hướng thu / chi suy ra từ `category`. **Tiền mặt shipper nộp (`confirm-remittance`) là `fund = OWNER`: giao thẳng chủ shop, không tính vào két của chi nhánh nào.** `GET /cash-drawer-sessions/:id/reconciliation` và báo cáo khoảng chỉ đếm tiền mặt `fund = DRAWER` (số `cashIn` / `cashOut` / `expectedClosing` có thể nhỏ hơn trước nếu shop có tiền nộp lại cùng chi nhánh). Tiền mặt thu tại quầy khi khách tới lấy được ghi vào **kho đóng gói** (`payment.locationId` / `cashFlow.locationId` = `fulfillment.locationId`, không còn là chi nhánh bán).
- **`PATCH /orders/:id/status`** (đơn quầy): `COMPLETED` **không còn đặt được bằng route này**. Đơn `PENDING` + `SEPAY` → `COMPLETED` trả **409 `ORDER_USE_PAY_OFFLINE`** (dùng `POST /orders/:id/pay-offline` hoặc đợi webhook). Màn quầy không được gọi `PATCH … COMPLETED`. Người ghi dòng tiền / hoá đơn / tồn kho khi `RETURNED` là người bấm.
- **`POST /orders/:id/pickup/collect`**: khoá đơn rồi tính lại số còn phải thu; hai lần bấm "thu tiền mặt" cùng lúc → một lần thắng, lần kia **400 `ORDER_COLLECTION_AMOUNT_MISMATCH`** hoặc **409 `ORDER_STATUS_CONFLICT`**, và chỉ có một `Payment` + một `CashFlow`.
- **`POST /orders/:id/cancel`**: số hoàn tính **trong transaction** sau khi khoá đơn; một lần thu tiền xen vào giữa lúc đọc và lúc ghi → hoặc hoàn theo số mới, hoặc **409 `ORDER_STATUS_CONFLICT`**.
- **`PATCH /orders/:id`** khi đơn đã có khoản `FULL` / `BALANCE` đã thu: đổi tổng, phí giao, cọc, giảm giá → **409 `ORDER_EDIT_LOCKED_BY_PAYMENT`**; tổng mới thấp hơn số đã thu → **409 `ORDER_TOTAL_BELOW_PAID`** kèm `paid` và `grandTotal` ở thân lỗi (cùng cấp `code`). Ghi chú, người nhận, địa chỉ, ưu tiên, người phụ trách vẫn sửa được. Đơn chỉ có cọc: luật cọc cũ (`ORDER_DEPOSIT_EXCEEDS_TOTAL`, `ORDER_DEPOSIT_CHANGED`) giữ nguyên.
- **Phiếu kho (`/stock-movements`)**: mọi bước (`open`, `close`, `ship`, `receive`, `approve-adjust`, `cancel`, `PATCH :id/details`) là lệnh chiếm có điều kiện theo trạng thái vừa đọc. Hai người bấm cùng lúc: một người 200, người kia **409 `STOCK_MOVEMENT_CONFLICT`** và không có gì bị ghi (tồn, công nợ NCC). Response phiếu thêm `shippedBy`, `receivedBy`, `approvedBy`, `cancelledBy` (`{ id, phoneNumber, email, profile } | null`) bên cạnh `shippedAt` / `receivedAt` / `approvedAt` / `cancelledAt` (nay được ghi thật).
- **Mã lỗi mới** (append-only trong `error-codes.ts`): `ORDER_USE_PAY_OFFLINE` (409), `ORDER_EDIT_LOCKED_BY_PAYMENT` (409), `ORDER_TOTAL_BELOW_PAID` (409, `paid`, `grandTotal`), `STOCK_MOVEMENT_CONFLICT` (409).

### Sổ tiền: đơn quầy có Payment, chuyển thiếu, sổ SePay (2026-11-11, Phase 3-4)

**Đơn quầy (`POST /orders/pos` và các route ghi của đơn quầy; `GET /orders/:id` có `paymentSummary` từ Phase 6, xem "Sổ tiền: hoàn tiền" bên dưới; chưa trả `payments[]`)**
- Phản hồi của `POST /orders/pos`, `pay-offline`, `PATCH :id/status`, `POST pos/:id/cancel`, `POST pos/:id/qr` có **`order.payments[]`**: `{ id, kind: 'FULL' | 'BALANCE' | 'CHANGE' | 'REFUND', method, amount, requestedAmount | null, status, paymentReference | null, expiresAt | null, paidAt, cancelledAt, cancelledById, refundOfPaymentId, … }`, `amount` là số (đồng). Tiền mặt có thối: `FULL` (số khách đưa) + `CHANGE` (tiền thối, tiền ra, `refundOfPaymentId` = khoản FULL); mỗi khoản một dòng `CashFlow` gắn đơn. SePay: `FULL` `PENDING` với `requestedAmount = amount = grandTotal`, `expiresAt` = `order.createdAt` + 15 phút (`qrExpiresAt` của response khớp). `order.paymentStatus` luôn suy ra từ các khoản; `order.subtotal` giờ cũng có giá trị cho đơn quầy.
- **Chuyển thiếu** khi đơn quầy chờ QR: đơn **vẫn `PENDING`**, `paymentStatus = PARTIALLY_PAID`, khoản QR thành `PAID` với số thực nhận. Socket `tenant:<id>` `order:paid` giữ payload cũ `{ orderId, status, paidAmount, paymentMethod }` và thêm **`partial`, `due`, `paymentStatus`** (`partial: true`, `due` > 0 thì màn QR hiện "Khách đã chuyển X, còn thiếu Y" kèm hai nút: tạo QR cho phần còn lại, thu tiền mặt). Cron QR hết hạn **không bao giờ huỷ** đơn đã có khoản `PAID`.
- **`POST /orders/pos/:id/qr`** (mới; `orders:create` với đơn của chính mình hoặc `orders:update`; HTTP 200): phát mã cho phần còn lại. Trả `{ order, qrUrl, qrExpiresAt, amount }` (`amount` = số còn phải thu). Còn một mã sống đúng số tiền thì trả nguyên mã đó (bấm hai lần không đổi mã); ngược lại các mã còn mở bị huỷ và khoản mới (`FULL` nếu chưa có đồng nào, `BALANCE` nếu đã trả một phần) có `paymentReference` mới. Lỗi: `ORDER_NOT_PENDING_SEPAY` (409, đơn không còn chờ), `ORDER_STEP_DENIED` (403, đơn của người khác mà chỉ có `orders:create`), `ORDER_COLLECTION_AMOUNT_MISMATCH` (400, không còn gì để thu), `TENANT_SEPAY_NOT_LINKED`.
- **`POST /orders/:id/pay-offline`**: chỉ thu **phần còn lại** (`customerPay` ≥ số còn phải thu, `ORDER_CUSTOMER_PAY_TOO_LOW` nếu thiếu; bỏ trống = đúng số còn thu); mã QR đang chờ bị huỷ (ghi người huỷ); ghi `FULL` / `BALANCE` (+ `CHANGE`). Sự kiện `PAID_OFFLINE` `metadata: { method, amount, change, paymentId, grandTotal }`.
- **`POST /orders/pos/:id/cancel`** nhận thêm `refundAmount?`, `refundMethod?` (`CASH` | `BANK_TRANSFER`): đơn đã nhận một phần tiền thì **bắt buộc** `refundAmount` (0 = shop giữ hết, `ORDER_REFUND_AMOUNT_REQUIRED` 400 nếu thiếu, `ORDER_REFUND_EXCEEDS_DEPOSIT` 400 nếu vượt số đang giữ). Hoàn là khoản `REFUND` + dòng chi `ORDER_REFUND`. `PATCH :id/status` → `CANCELLED` không có số hoàn nên đơn đang giữ tiền phải dùng route này.
- **`PATCH /orders/:id/status` → `RETURNED`** (đơn quầy) hoàn đúng số tiền đang giữ: khoản `REFUND` (`SEPAY` → `BANK_TRANSFER`, còn lại theo cách đã thu) + `CashFlow` `ORDER_REFUND`, `paymentStatus` → `REFUNDED`. Người hoàn tiền là người bấm.

**Thu khi giao / tại quầy**
- **`POST /shipments/:id/pay-cash`**: cho phép khi đơn `RECEIVED` và còn phải thu (`order.amountDue` > 0), **không cần** khoản QR đang chờ; số tiền mặt = số còn phải thu do server tính; mọi mã QR còn mở bị huỷ. Hết thu: `ORDER_COLLECTION_AMOUNT_MISMATCH` (400, trước đây `ORDER_QR_PAYMENT_NOT_PENDING`); đơn không còn `RECEIVED`: `ORDER_QR_PAYMENT_NOT_PENDING` (409).
- **`POST /shipments/:id/reissue-qr`**: điều kiện là đơn `RECEIVED` và còn phải thu (không cần khoản trước còn mở). Số tiền mã mới = số còn phải thu, không phải số của khoản cũ; mã còn sống đúng số thì trả nguyên. Không còn gì để thu: `ORDER_QR_PAYMENT_NOT_PENDING` (409).
- **`order.amountDue`** của shipment và `paymentStatus` phản ánh khoản đã chuyển thiếu: shipper thấy "còn phải thu" đúng sau khi khách chuyển một phần.
- **Đơn khách tới lấy** chuyển thiếu: đơn vẫn `PACKED`, `PARTIALLY_PAID`; `pickup/hand-over` còn `ORDER_PICKUP_BALANCE_DUE` tới khi đủ; `pickup/collect` tính số còn thu từ các khoản đã nhận.
- **`POST /orders/:id/confirm-remittance`** nhận cả đơn `RETURNED` (giao xong rồi khách trả hàng khi tiền mặt còn ở tay shipper): ghi `CashFlow` quỹ `OWNER`, đơn **giữ `RETURNED`**, sự kiện `REMITTANCE_CONFIRMED` có `fromStatus` / `toStatus` null. Đơn `RECEIVED` chỉ hoàn thành khi đủ tiền và hết tiền shipper đang giữ.
- Sự kiện `QR_PAID` thêm `metadata.partial`, `requested`, `due`, `overpaidBy`; `fromStatus` / `toStatus` null khi khoản không làm đơn đổi trạng thái (chuyển thiếu, đơn khách tới lấy).
- Thông báo mới: `ORDER_PARTIAL_TRANSFER` (thu ngân / người phụ trách), `ORDER_OVERPAID` và `ORDER_UNMATCHED_TRANSFER` (chủ shop), `SYSTEM_SEPAY_UNMATCHED` (operator).

**Sổ SePay – màn đối soát (`cash_flows`)**
- **`GET /sepay-transactions`** (`cash_flows:read`): query `outcome` (`SETTLED` | `SETTLED_LATE` | `SETTLED_PARTIAL` | `REJECTED` | `UNMATCHED`), `unresolved=true` (chưa xử lý và là `REJECTED` / `UNMATCHED` / `SETTLED_PARTIAL` mà đơn chưa `PAID`, hay có `excessAmount` > 0; cùng định nghĩa với `GET /stats/unreconciled`), `from` / `to` (ISO, theo lúc vào sổ), `page`, `limit`. Mới nhất trước. Mỗi dòng: `{ id, outcome, rejectReason: 'ORDER_CANCELLED' | 'ALREADY_PAID' | 'PAYMENT_SUPERSEDED' | 'ORDER_NOT_WAITING' | 'NO_REFERENCE' | 'UNKNOWN_REFERENCE' | null, amount, excessAmount, paymentReference | null, content | null, sepayTransactionId | null, order: { id, code } | null, createdAt, resolvedAt | null, resolvedBy: { id, phoneNumber, profile } | null, resolution: 'REFUNDED_MANUALLY' | 'MATCHED_MANUALLY' | 'IGNORED' | null, resolutionNote | null }`. Chỉ thấy dòng của shop (dòng `UNKNOWN_TENANT` chỉ operator thấy qua thông báo).
- **`POST /sepay-transactions/:id/resolve`** (`cash_flows:update`; HTTP 200): body `{ resolution, note? }`; trả dòng sổ đã cập nhật. Chỉ một lần (`SEPAY_TRANSACTION_ALREADY_RESOLVED` 409); không có / của shop khác: `SEPAY_TRANSACTION_NOT_FOUND` 404. `REFUNDED_MANUALLY` ghi thêm dòng chi `UNALLOCATED_REFUND` bằng đúng dòng thu `UNALLOCATED_RECEIPT` của giao dịch; giao dịch không có dòng thu đó (đã chốt cho đơn, vd. phần trả dư) → `SEPAY_TRANSACTION_NOT_REFUNDABLE` 409 và dòng vẫn chưa xử lý.
- **`CashFlow`** (`GET /cash-flows`, `/stats/cashflow*`) thêm `sepayLedgerId`; `category` có `UNALLOCATED_RECEIPT` / `UNALLOCATED_REFUND` thật (dòng này không có `orderId`, `paymentId`, `locationId`; quỹ `BANK`).
- **Mã lỗi mới** (append-only): `SEPAY_TRANSACTION_NOT_FOUND` (404), `SEPAY_TRANSACTION_ALREADY_RESOLVED` (409), `SEPAY_TRANSACTION_NOT_REFUNDABLE` (409). `ORDER_TRANSFER_AMOUNT_SHORT` còn trong danh sách nhưng **không còn được ném**.

### Sổ tiền: sổ SePay nền tảng (2026-11-11, Phase 5)

Tenant trả tiền gói cho iKiot (`POST /webhook/sepay`, key dùng chung) không đổi về route và HTTP luôn 200 (key sai vẫn 401). Thay đổi phía server, FE chỉ thấy qua thông báo của operator:
- Mọi lần tiền về **tài khoản iKiot** có đúng một dòng `platform_sepay_transactions` (khoá chống lặp `dedupe_key` như sổ của shop: `id:` / `ref:` / `h:`). Kết cục: `ACTIVATED`, `UNDERPAID` (chuyển thiếu, hoá đơn vẫn `PENDING`, `subscription_invoices.amount_received` ghi số vừa nhận; nhiều lần thiếu **không** cộng dồn để kích hoạt), `INVOICE_NOT_PENDING` (hoá đơn `FAILED` / đã `PAID` / đã bị thay: ghi sổ, **không** kích hoạt), `UNMATCHED` (mã `IKMS…` không có hoá đơn), `NO_REFERENCE` (nội dung không có mã).
- Hoá đơn được **chiếm có điều kiện** (`PENDING → PAID`, kèm `paidAt`, `amount_received`, `transaction_ref`) trong cùng transaction với việc cập nhật gói; webhook gọi hai lần hay hai giao dịch cho một hoá đơn thì chỉ một bên kích hoạt, bên kia là `INVOICE_NOT_PENDING`. Giao dịch trùng trả `{ success: true, message: 'Duplicate transaction' }`.
- Mọi kết cục trừ `ACTIVATED` bắn `notifySystem` type **`SYSTEM_PLATFORM_TRANSFER_NEEDS_ACTION`** (feed operator `/admin/notifications`, nằm trong whitelist). Socket `subscription:activated` và thông báo `SUBSCRIPTION_ACTIVATED` chỉ khi `ACTIVATED`. Chưa có route đọc sổ này (admin xử lý trực tiếp / Phase sau).

### Sổ tiền: hoàn tiền khi trả hàng và khi khách trả dư (2026-11-11, Phase 6)

**Quyền: không thêm quyền mới (quyết định D1).** Hoàn khi kiểm hàng và `refund-excess` đều dùng `returns:inspect`.
- **`POST /order-returns/:id/inspect`** nhận thêm `refund?: { amount: number /* đồng, nguyên, >= 0 */, method?: 'CASH' | 'BANK_TRANSFER', note?: string }`. `method` bắt buộc khi `amount > 0` (400 validation). Đơn **đang giữ tiền** (`paymentSummary.net > 0`) mà thiếu `refund` → **400 `ORDER_RETURN_REFUND_REQUIRED`** (thân lỗi có `held`); `refund.amount: 0` = shop giữ lại, không ghi tiền. Số hoàn vượt số tiền đang giữ (thu trừ hoàn trừ thối), hoặc đơn không giữ gì → **400 `ORDER_REFUND_EXCEEDS_PAID`** (thân lỗi có `max`, `held`), và cả lần kiểm hàng (tồn, `returnedQuantity`, trạng thái phiếu) **không** được ghi. Người kiểm tự nhập số cuối: phí giao chỉ được hoàn khi số nhập lớn hơn gợi ý.
- Hoàn thành công = một transaction (đơn bị khoá trước): kiểm hàng như cũ → khoản `REFUND` `PAID` trỏ về khoản đã nhận gần nhất (`createdById` = người bấm, `locationId` = **chi nhánh của đơn**, quyết định D5) + dòng chi `ORDER_REFUND` (tiền mặt quỹ `DRAWER` của chi nhánh đó; chuyển khoản quỹ `BANK`) → `paymentStatus` suy lại (hoàn hết `REFUNDED`, hoàn một phần `PARTIALLY_REFUNDED`, hoàn 0 giữ nguyên) → sự kiện **`REFUNDED`** (`metadata: { amount, method, paymentId, reason: 'RETURN_INSPECTION', note, refType: 'ORDER_RETURN', refId, refCode }`, actor = người kiểm) ghi sau `RETURN_INSPECTED`.
- **`POST /order-returns/confirm-failed-delivery`** nhận `refund?` cùng dạng nhưng **không bắt buộc** (hàng chưa tới tay khách): bỏ qua nghĩa là tiền cọc shop vẫn giữ.
- **`GET /order-returns/:id`** thêm `refundSuggestion`: `null` khi phiếu không ở `INSPECTING`; đang kiểm là `{ suggested, max, goodsValue, shippingFee, received, refunded }` (đồng). `goodsValue` = giá trị thực (sau giảm giá dòng và giảm tay cả đơn, phân bổ luỹ kế) của các dòng đang hoàn; `max` = tiền shop đang giữ; `suggested = min(max, goodsValue)`. Màn kiểm điền sẵn `suggested`, hiện `max`, gợi ý "0 = không hoàn".
- **`POST /orders/:id/settle-held`** (`returns:inspect`, HTTP 200): quyết định tiền shop giữ treo của đơn `RETURNED` / `CANCELLED` (`paymentSummary.heldUndecided` > 0; sinh ra khi giao thất bại được xác nhận về shop mà không nêu `refund`). Body `{ action: 'REFUND' | 'KEEP', amount?: number, method?: 'CASH' | 'BANK_TRANSFER', note?: string }`; trả chi tiết đơn. REFUND: `amount` (mặc định hoàn hết) ≤ số treo, vượt → **400 `ORDER_REFUND_EXCEEDS_PAID`** (`max`, `held`); ghi REFUND + `ORDER_REFUND`, event `REFUNDED` (`reason: 'HELD_DECISION'`); phần còn lại vẫn treo. KEEP: ghi `OTHER_INCOME` (nguồn `HELD_DECISION`, ngày quyết định) cho toàn bộ số treo, event `HELD_KEPT`. Không còn tiền treo (hoặc bấm lần hai) → **409 `ORDER_NO_HELD_MONEY`**. `POST /order-returns/confirm-failed-delivery` không có `refund` thì KHÔNG ghi OTHER_INCOME nữa; `refund: { amount: 0 }` vẫn là giữ ngay.
- **`POST /orders/:id/refund-excess`** (`returns:inspect`, HTTP 200): body `{ amount: number /* nguyên >= 1 */, method: 'CASH' | 'BANK_TRANSFER', note?: string }`; trả chi tiết đơn (`paymentSummary` mới). `amount` ≤ `paymentSummary.overpaidBy`, vượt hoặc không có dư → **400 `ORDER_REFUND_EXCEEDS_PAID`** (`max`). Cùng đường ghi tiền như trên (`reason: 'EXCESS_PAYMENT'`). Khi hoàn hết phần dư, dòng sổ SePay của đơn có `excessAmount > 0` chưa xử lý được tự đánh dấu `resolution: 'REFUNDED_MANUALLY'`, `resolvedBy` = người hoàn (màn đối soát không còn liệt kê); hoàn một phần thì dòng còn mở. Đơn ngoài chi nhánh của người gọi: 403 `ORDER_BRANCH_DENIED`; không có: 404 `ORDER_NOT_FOUND`.
- **`GET /orders/:id`** thêm `paymentSummary: { received, refunded, net, due, overpaidBy, pendingRemittance }` (số nguyên đồng; cùng một quy tắc với `orders.payment_status`; `pendingRemittance`, `heldUndecided` = tiền mặt shipper đã thu chưa nộp). `completedAt` đã có từ Phase 1. Banner "Khách trả dư X – cần hoàn" khi `overpaidBy > 0`.
- **`PATCH /orders/:id/status` → `RETURNED`** (đơn quầy) nay cũng ghi sự kiện **`REFUNDED`** (`reason: 'POS_RETURN'`) trước `STATUS_CHANGED`.
- Sự kiện mới **`REFUNDED`** trong `OrderEventType` (CHECK `order_events_type_check` tạo lại ở migration `20261111120000_order_refunds`). Huỷ đơn vẫn mang số hoàn trong `CANCELLED`, không có `REFUNDED`.
- **Mã lỗi mới** (append-only): `ORDER_REFUND_EXCEEDS_PAID` (400), `ORDER_RETURN_REFUND_REQUIRED` (400).
- Tiền giữ lại khi trả hàng trước khi đơn hoàn thành (D3) vào nhật ký doanh thu dạng `OTHER_INCOME` từ Phase 7 (xem mục dưới).

### Sổ doanh thu: nhật ký chỉ ghi thêm và hoá đơn chia giảm giá (2026-11-11, Phase 7)
Không có route mới ở phase này (báo cáo đọc nhật ký là Phase 8). Thay đổi mà client thấy:
- **Hoá đơn** (`GET /invoices`, `GET /invoices/:id`): mỗi dòng có thêm `discountAmount` (số, đồng: phần giảm giá cả đơn đã chia vào dòng, chỉ để hiển thị). `lines[].amount` nay là giá trị thực **sau** giảm giá cả đơn (trước đây là `lineTotal` trước phần giảm tay cả đơn). Đơn có phí ship thu của khách có thêm một dòng **"Phí vận chuyển"** (`orderItemId: null`, `quantity: 1`). Tổng hoá đơn = Σ `lines[].amount` đến từng đồng. Hoá đơn điều chỉnh (`ADJUSTMENT`) vẫn âm, tính theo lát giá trị luỹ kế của dòng nên nhiều lần trả cộng lại đúng giá trị dòng; không bao giờ hoàn dòng phí vận chuyển. Dòng `discountAmount` của hoá đơn điều chỉnh = 0.
- **Nhật ký doanh thu** (bảng `sales_journal_entries`/`_lines`, chưa có route đọc): `SALE` một lần lúc hàng tới tay khách (ngày = ngày `deliveredAt` giờ Việt Nam; từ 2026-12 không còn đợi `COMPLETED`, bản trước ghi theo `completedAt`; hàng sau giảm giá, phí ship, giá vốn từ sổ lô); `RETURN` âm khi kiểm hàng trả hoặc đơn quầy trả (chỉ khi đã có `SALE`; không hoàn phí ship); `OTHER_INCOME` khi shop giữ tiền của đơn không thành (huỷ có giữ cọc; trả hàng trước hoàn thành mà không hoàn). Chỉ ghi thêm: kỳ đã qua không bao giờ đổi. Không backfill: dữ liệu cũ không có bút toán.
- Không đổi payload / mã lỗi nào khác.

## 3. Danh sách cần sản xuất, yêu cầu sản xuất & nhận hàng xưởng – Track B, D (D-4 hàng hỏng)

Luồng (hành trình GĐ1 – Bước 4): **danh sách cần sản xuất** (tính lúc xem) → nhân viên lập **yêu cầu
sản xuất (YCSX)** cho một **xưởng**, chỉ định **kho / chi nhánh nhận hàng** → xưởng giao về đó →
**người duyệt nhập số đã nhận / số đã đặt** → **tồn kho của nơi nhận mới tăng**. Hàng về kho mà đơn xuất
từ chi nhánh thì chuyển tiếp bằng phiếu chuyển kho (`/stock-movements` EXPORT) như hiện nay. Hệ thống
không tự gửi cho xưởng. Nhập hàng từ NCC thường (`importSource: SUPPLIER`) **không đổi**.

### Danh sách cần sản xuất (B-4) – không có bảng, tính lúc xem

Một dòng = một cặp **(location, productItemId)**. Dòng custom có ProductItem riêng (A-4) nên tự nhiên
thành dòng riêng, mang theo thông số thiết kế.

- `demandQuantity` = Σ `quantity` của các dòng có tồn kho (`STOCKED_LINE_TYPES`) thuộc đơn
  `UNSHIPPED_ORDER_STATUSES` (`CONFIRMED` / `PACKED` / `PICKED_UP`) có `sourceLocationId` = location.
- `stock` = tồn tại location.
- `onOrderQuantity` = Σ (`quantity − receivedQuantity`) của dòng YCSX còn mở (`SENT` /
  `PARTIALLY_RECEIVED`) có `ProductionRequest.locationId` = location – đã đặt xưởng, chưa về.
- `draftQuantity` = như trên nhưng YCSX `DRAFT` – đã lập, chưa gửi.
- `shortQuantity` = `max(0, demandQuantity − stock − onOrderQuantity − draftQuantity)` – **còn thiếu, chưa đặt**.

**YCSX gắn dòng trừ vào chính dòng đó trước** (2026-11-19): dòng YCSX có `orderItemId` cùng địa điểm + SKU với dòng đơn thì phần còn chờ của nó (tối đa bằng số lượng dòng) được trừ khỏi cả nhu cầu của dòng đó lẫn `onOrderQuantity` / `draftQuantity` của dòng chung; phần dư (vượt số lượng dòng, hoặc YCSX giao về địa điểm khác) vẫn là hàng đặt chung. Cùng lượng C trừ cả hai phía nên `shortQuantity = max(0, (D−C) − S − (O−C))` không đổi so với trước; chỉ `demandQuantity`, `onOrderQuantity`, `draftQuantity`, danh sách `orders` và việc dòng có tồn tại hay không là đổi. Dòng đơn được che đủ không còn trong `orders`; dòng YCSX bị dòng đơn của nó nhận hết không còn trong `requests`; dòng chung chỉ có hai thứ đó thì biến mất (dòng danh mục vẫn hiện như cũ).

```ts
ProductionListRow = {
  location: { id, name, type }, productItemId, sku, productName, variantLabel,
  isCustom, customization: OrderItemCustomization | null,
  stock, demandQuantity, onOrderQuantity, draftQuantity, shortQuantity,
  orders: { orderId, orderCode, orderItemId, quantity /* cả dòng */, remainingQuantity, coveredQuantity,
            coveredBy: { id, code, status, quantity }[], priority, requestedDeliveryDate,
            assignee: UserRef | null, status: OrderStatus }[],   // sắp: priority giảm dần, rồi requestedDeliveryDate
  requests: { id, code, status, supplierName, quantity, receivedQuantity, expectedReadyDate }[], // YCSX mở cho dòng này
}
```

| Route | Quyền | Query | Task (BE · FE) |
|---|---|---|---|
| `GET /production-list` | `production_requests:read` | `locationId?`, `search?` (SKU, tên), `onlyShort?` (mặc định `true`: chỉ dòng `shortQuantity > 0`), `hasOpenRequest?` (dòng có YCSX đặt chung còn chờ, hoặc có đơn đã được YCSX gắn dòng nhận một phần) → `ProductionListRow[]` | B-4 · B-6 |

**Đơn ở chi nhánh, hàng xưởng về kho:** dòng thiếu nằm ở `sourceLocationId` của dòng đơn. YCSX giao về
kho khác thì phần đặt **không** trừ vào dòng thiếu của chi nhánh cho tới khi chuyển kho xong – xem §8.

### `ProductionRequest` – YCSX (B-4)

```ts
ProductionRequest = {
  id, code /* YCSX000123 */, status: ProductionRequestStatus,   // DRAFT → SENT → PARTIALLY_RECEIVED → COMPLETED | CANCELLED
  supplier: { id, supplierName, phoneNumber } /* xưởng */, location: { id, name, type } /* nơi nhận: kho hoặc chi nhánh */,
  expectedReadyDate, sentAt, note, createdBy: UserRef | null, statusUpdatedBy: UserRef | null, statusUpdatedAt,
  createdAt, updatedAt,
  items: { id, productItemId, sku, productName, quantity, receivedQuantity, note,
           orderItem: { id, orderId, orderCode, isCustom } | null }[],
  receipts: { stockMovementId, code, receivedBy: UserRef | null, receivedAt }[],   // các lần nhận hàng
}
```

| Route | Quyền | Body / query | Task (BE · FE) |
|---|---|---|---|
| `GET /production-requests` | `production_requests:read` | `page, limit, search` (mã), `status`, `supplierId`, `locationId` | B-4 · B-6 |
| `GET /production-requests/:id` | `production_requests:read` | | B-4 · B-6 |
| `POST /production-requests` | `production_requests:create` | `{ supplierId, locationId, expectedReadyDate?, note?, items: [{ productItemId, quantity, orderItemId?, note? }] }` – `supplierId` phải là xưởng (`SUPPLIER_NOT_WORKSHOP`); `locationId` kho hoặc chi nhánh, sellable (`LOCATION_NOT_SELLABLE`); SKU custom bắt buộc `orderItemId` (`PRODUCTION_REQUEST_CUSTOM_LINE_REQUIRED`) → `DRAFT` | B-4 · B-6 |
| `PATCH /production-requests/:id` | `production_requests:update` | Như create; chỉ khi `DRAFT` (`PRODUCTION_REQUEST_LOCKED`) | B-4 · B-6 |
| `POST /production-requests/:id/items` | `production_requests:update` | `{ productItemId, quantity, orderItemId? }` – nút "Thêm vào yêu cầu" từ danh sách cần sản xuất (chỉ `DRAFT`) | B-4 · B-6 |
| `PATCH /production-requests/:id/status` | `production_requests:update` | `{ status: 'SENT' \| 'CANCELLED', note? }` – `SENT` = đã gửi xưởng (ghi `sentAt`); hủy chỉ khi chưa nhận gì. `PARTIALLY_RECEIVED` / `COMPLETED` do `receive` tự set (`PRODUCTION_REQUEST_STATUS_INVALID`) | B-4 · B-6 |
| `DELETE /production-requests/:id` | `production_requests:delete` | chỉ `DRAFT` | B-4 · B-6 |
| `POST /production-requests/:id/receive` | `production:receive` **(mới)** | `ReceiveProductionDto` dưới – YCSX phải `SENT` / `PARTIALLY_RECEIVED` | B-5 · B-7 |

```ts
ReceiveProductionDto = {
  items: { productionRequestItemId: string; receivedQuantity: number;   // lần này nhận bao nhiêu (≥ 0)
           defectQuantity?: number;                                     // trong đó bao nhiêu lỗi (≤ receivedQuantity)
           unitCost?: number }[];                                       // giá xưởng; bỏ trống = costPrice của SKU
  note?: string;
}
```

`receive` – **một transaction**, là chỗ duy nhất hàng xưởng vào kho:
1. Kiểm: Σ đã nhận + lần này ≤ `quantity` của dòng (`IMPORT_PRODUCTION_QTY_EXCEEDS`); dòng thuộc YCSX này
   (`IMPORT_PRODUCTION_ITEM_MISMATCH`); có ít nhất một dòng > 0.
2. Ghi một **phiếu nhập** `StockMovementRequest` `IMPORT`, `importSource: WORKSHOP`, `supplierId` = xưởng,
   `toLocation` = `ProductionRequest.locationId`, trạng thái đã nhận, `receivedBy` = người duyệt; mỗi dòng mang
   `productionRequestItemId`, `receivedQuantity`, `defectQuantity`, `defectLocationId`. Phiếu này hiện trong
   danh sách `/stock-movements` như mọi phiếu nhập (lọc bằng `?importSource=SUPPLIER|WORKSHOP`; màn Nhập hàng
   của dashboard chỉ liệt kê `SUPPLIER`, phiếu `WORKSHOP` mở từ chi tiết YCSX qua `GET /stock-movements/:id`)
   – **không** tạo được bằng `POST /stock-movements` (`importSource: WORKSHOP` ở đó →
   `IMPORT_WORKSHOP_VIA_PRODUCTION_REQUEST`).
3. Phần đạt (`received − defect`) → `openLot` tại nơi nhận (§1) – **tồn kho tăng ở đây**; phần lỗi →
   `openLot` lô hỏng (`isSellable = false`) **cũng tại nơi nhận**, `ledger.type = DEFECT`, không vào `stock`.
   `defectLocationId` của dòng phiếu nhập = nơi nhận.
4. Cộng `ProductionRequestItem.receivedQuantity`; YCSX → `PARTIALLY_RECEIVED`, hoặc `COMPLETED` khi mọi dòng đủ.
5. Sau commit: `notifyLowStock`, báo người phụ trách các đơn đang chờ mặt hàng đó tại nơi nhận (B-3).

Công nợ xưởng: theo số **đạt** × `unitCost`, như công nợ NCC của phiếu nhập hiện nay.

**Cảnh báo thiếu hàng (B-3):** `NotificationService` + template
`src/modules/notifications/templates/production-request.templates.ts`, `referenceId` = `productItemId`,
`link` = `/exchange/production-list?locationId=…&productItemId=…`. Bắn khi tạo / sửa đơn làm một dòng
chuyển từ `shortQuantity = 0` sang `> 0` (edge-triggered như `crossedLowStock`), và báo người phụ trách
các đơn liên quan khi nhận hàng xưởng xong. **Đã gắn (2026-10-06)**: `POST /orders`, `PATCH /orders/:id` có
`items`, `PUT …/customization` chụp mức thiếu trước khi ghi và gọi `notifyNewShortages` sau commit
(`OrderShortageAlerts` trong `orders/`); gửi cho người quản lý nơi xuất, trừ chính người thao tác; lỗi gửi
không làm hỏng đơn. Hủy đơn / ship chỉ làm giảm nhu cầu nên không báo. Chưa có cron buổi sáng.

### Nhà cung cấp, xưởng và phiếu nhập NCC (B-1, B-5, B-7) – giữ

`Supplier.type` GOODS (NCC) / WORKSHOP (xưởng) (B-1). Phiếu nhập NCC trên `/stock-movements` không đổi
(`importSource: SUPPLIER`, hàng lỗi `defectQuantity` → `defectLocationId`). Phiếu nhập `WORKSHOP` chỉ sinh ra
từ `POST /production-requests/:id/receive` hoặc khi nơi nhận xác nhận một phiếu giao của xưởng (dưới). Không
gọi `allocateArrivals`.

### Nhân viên xưởng và phiếu giao xưởng (2026-10-09)

**Nhân viên xưởng** = tài khoản STAFF của shop có `users.workshop_id` trỏ tới một `Supplier` `type = WORKSHOP`
(gán qua `POST/PATCH /users` field `workshopId`; `null` = bỏ gán; sai loại / khác tenant → `USER_WORKSHOP_INVALID`).
`/auth/me` trả thêm `workshopId` + `workshop: { id, supplierName }`. Quyền riêng **`production:deliver`**.
Không cần nơi làm việc (`locationId`): họ thấy YCSX của **xưởng mình ở mọi location**, không thấy YCSX `DRAFT`
và không thấy YCSX của xưởng khác (→ 404, như không tồn tại).

**Phiếu giao xưởng** (`ProductionDelivery`, mã `PGX000123`): xưởng ghi số giao theo từng dòng YCSX, **giao thiếu
được**. Phiếu `PENDING` **không đụng tồn kho, không ghi công nợ**. Chỉ khi **nơi nhận đếm hàng và xác nhận** thì
mới chạy đúng đường `receive` ở trên (mở lô, hàng lỗi vào kho hỏng, công nợ xưởng, YCSX → `PARTIALLY_RECEIVED` /
`COMPLETED`) và phiếu → `RECEIVED` kèm `stockMovementId`. Lý do: xưởng cũng là bên được trả tiền theo số đạt,
nên không tự tăng tồn / công nợ của mình được.

```
PENDING ──nơi nhận xác nhận (receive)──▶ RECEIVED
   └──xưởng rút lại / nơi nhận từ chối (cancel, bắt buộc lý do)──▶ CANCELLED
```

| Route | Quyền | Body / ghi chú |
|---|---|---|
| `GET /workshop/production-requests` | `production:deliver` + tài khoản có xưởng (`WORKSHOP_STAFF_NOT_LINKED`) | `page, limit, search` (mã YCSX), `status` (`SENT` / `PARTIALLY_RECEIVED` / `COMPLETED` / `CANCELLED`), `locationId`. Trả `ProductionRequest` như `GET /production-requests` |
| `GET /workshop/production-requests/:id` | như trên | |
| `POST /workshop/production-requests/:id/deliveries` | như trên | `{ items: [{ productionRequestItemId, quantity ≥ 1 }], note? }` – YCSX phải `SENT` / `PARTIALLY_RECEIVED` (`PRODUCTION_REQUEST_STATUS_INVALID`). Mỗi dòng: **đã nhận + đang chờ ở phiếu khác + lần này ≤ số đặt** (`PRODUCTION_DELIVERY_QTY_EXCEEDS`, `errors: [{ lineId, room }]`). Khoá dòng YCSX khi kiểm nên hai phiếu cùng lúc không vượt. Sau commit báo quản lý nơi nhận + người lập YCSX. Trả `ProductionRequest` |
| `GET /workshop/deliveries` | như trên | như `GET /production-deliveries`, chỉ phiếu của xưởng mình |
| `POST /workshop/deliveries/:id/cancel` | như trên | `{ reason }` – chỉ `PENDING`; phiếu xưởng khác → 404 |
| `GET /production-deliveries` | `production_requests:read` | `page, limit, search` (mã phiếu / mã YCSX), `status`, `locationId`, `productionRequestId`. Nhân viên kho chỉ thấy phiếu tới nơi mình làm; chủ thấy hết. Màn "phiếu xưởng giao chờ nhận" = `status=PENDING` |
| `GET /production-deliveries/:id` | `production_requests:read` | |
| `POST /production-deliveries/:id/receive` | `production:receive` + đứng ở nơi nhận | `ReceiveProductionDto` như `POST /production-requests/:id/receive`. Dòng phải có trên phiếu (`PRODUCTION_DELIVERY_ITEM_MISMATCH`), số đếm ≤ số xưởng ghi (`PRODUCTION_DELIVERY_RECEIVE_EXCEEDS`); dòng không gửi = nhận 0. Phiếu đã nhận / đã hủy → `PRODUCTION_DELIVERY_STATUS_INVALID`. Sau commit báo nhân viên xưởng. Trả `ProductionRequest` + `stockMovementId` |
| `POST /production-deliveries/:id/cancel` | `production:receive` + đứng ở nơi nhận | `{ reason }` – từ chối phiếu (sai hàng, không có hàng). Báo nhân viên xưởng |

`ProductionRequest` trả thêm: mỗi dòng `pendingDeliveryQuantity` (đã báo giao, chưa đếm) và `deliveries:
{ id, code, status, note, createdAt, createdBy, receivedAt, receivedBy, cancelledAt, cancelReason, stockMovementId,
items: [{ productionRequestItemId, quantity, receivedQuantity, defectQuantity }] }[]`. Hủy hoặc đóng thiếu YCSX khi
còn phiếu `PENDING` → `PRODUCTION_DELIVERY_STATUS_INVALID` (nhận hoặc hủy phiếu trước). Nơi nhận vẫn nhận trực
tiếp được qua `POST /production-requests/:id/receive` cho xưởng không có tài khoản.

### Hàng hỏng (D-4, đổi 2026-11-26)

Bỏ kho hàng hỏng riêng: `isSellable` / `damagedLocationId` không còn ở `/branches`, `/warehouses` (field gửi lên bị
bỏ qua). Hàng hỏng là **lô** `InventoryLot.isSellable = false` nằm tại chính địa điểm, **ngoài** `inventories.stock`.

- Luật: `stock` = Σ `remaining` của lô bán được. Mọi đường rút lô (`drawLots`: bán, đóng gói, giao, chuyển kho,
  kiểm kê) chỉ chạm lô bán được. Không lô nào đổi cờ: đánh dấu hỏng / sửa xong đều tách lô con giữ nguồn, giá vốn,
  ngày nhập. `balanceAfter` của sổ kho luôn là `stock` sau dòng đó.
- Đường vào: nhận xưởng có lỗi (`DEFECT`), kiểm hàng hoàn `DAMAGED` (`RETURN_DAMAGED`, về `locationId` hoặc nơi
  xuất, luôn thành lô con mới, không gộp vào lô cha), đánh dấu hỏng trên kệ (`MARK_DAMAGED`).
- Đường ra: sửa xong (`REPAIRED`, về lại `stock`), huỷ / thanh lý (`WRITE_OFF`).

| Route | Quyền | Body | Ghi chú |
|---|---|---|---|
| `POST /inventory/:id/mark-damaged` | `inventory:manage_damaged` **(mới)** | `{ quantity, orderItemId?, note? }` | Lấy từ kệ (`stock − lockedStock`), thiếu → `INSUFFICIENT_STOCK`. Không có `orderItemId`: chỉ hàng dùng chung. Có: đúng chiếc may riêng của dòng đơn đó (lô hỏng giữ `orderItemId`, sửa xong về lại đơn). |
| `POST /inventory/:id/repair-damaged` | `inventory:manage_damaged` | `{ quantity, note? }` | Thiếu hàng hỏng → `INSUFFICIENT_DAMAGED_STOCK` |
| `POST /inventory/:id/write-off-damaged` | `inventory:manage_damaged` | `{ quantity, note? }` | Thiếu hàng hỏng → `INSUFFICIENT_DAMAGED_STOCK` |

`:id` là dòng `inventories`. Nhân viên chỉ làm tại nơi mình làm việc (`INVENTORY_LOCATION_DENIED`). Chứng từ sổ kho:
`referenceType = INVENTORY`, `referenceId` = id dòng. Ba route trả dòng tồn như `GET /inventory`.

Đọc: `GET /inventory` mỗi dòng có `damagedQuantity`, lọc `?hasDamaged=true`. `GET /products` mỗi sản phẩm có
`damagedStock` (cùng phạm vi địa điểm như `totalStock`), lọc `?hasDamaged=true`. `DELETE /inventory/:id` từ chối
khi còn hàng hỏng (`INVENTORY_STILL_HAS_STOCK`). Mã `LOCATION_NOT_SELLABLE`, `LOCATION_DAMAGED_INVALID`,
`LOCATION_DAMAGED_REQUIRED` không còn được ném.

## 4. Lấy hàng & giao hàng – Track C, A, E (BE `shipments/`)

Phần lớn là track **C** (C-2, C-3, C-5, C-7, C-8, C-9; C-4 Phase 2). Trong `deliver`, quy tắc trạng thái
sau khi giao là **A-10** và việc ghi `Payment` là **E-5**. Webhook Shopee là **E-8** (Phase 2). Phần
đóng đơn (C-1) và trừ kho (C-2) nằm ở §2 vì route thuộc `orders/`.

```ts
Shipment = {
  id, status: ShipmentStatus, carrierType: 'INTERNAL' | 'EXTERNAL', carrierName, trackingCode,
  order: { id, code, status, customerName, amountDue }, driver: UserRef | null,
  recipientName, recipientPhone, deliveryAddress, scheduledDate, scheduledSlot, deliveredAt,
  requiresInstallation, installedAt, proofPhotoUrls: string[], shippingCost, note, createdAt,
  events: { id, status, source: 'MANUAL' | 'CARRIER', note, latitude, longitude, createdBy: UserRef | null, occurredAt }[],
}
```

`INTERNAL` = shipper / thợ hợp đồng (có tài khoản, `driverId`). `EXTERNAL` = ĐVVC bên thứ ba *(tự
cập nhật qua webhook – sau; Phase 1 đánh tay)*.

| Route | Quyền | Body | Task (BE · FE) |
|---|---|---|---|
| `GET /shipments` | xem "Ai xem được shipment" dưới bảng | `page, limit, status, carrierType, driverId, from, to` (`YYYY-MM-DD`, trọn ngày giờ Việt Nam), `search` (mã đơn, mã vận đơn, tên / SĐT người nhận). Mới nhất trước; mỗi dòng là `Shipment` **không kèm `events`** | C-3 · C-9 |
| `GET /shipments/mine` | ai cũng gọi được – chỉ trả lần giao của chính mình | các lần giao chưa kết thúc mà người gọi là shipper (`driverId` = mình), **kèm `order.amountDue`**, ngày hẹn gần nhất trước. Không có `@Permissions`: chủ shop / người phụ trách tự làm shipper cũng cần xem. Khai báo trên `GET /shipments/:id` | C-5 · C-7 |
| `GET /shipments/drivers` | chủ shop · người phụ trách đơn · `shipments:create` hoặc `shipments:update` tại kho của fulfillment | `orderId` → `[{ id, phoneNumber, profile, systemRole, isAssignee }]`: người làm shipper được cho đơn (đúng tập "Ai làm shipper được" dưới bảng – cùng một `where` với bước kiểm lúc ghi), cho ô chọn shipper. Đơn chưa đóng gói → `SHIPMENT_ORDER_NOT_PACKED`. Khai báo trên `GET /shipments/:id` | C-9 |
| `GET /shipments/:id` | như `GET /shipments` | `Shipment` kèm `events`. Ngoài phạm vi xem → `SHIPMENT_NOT_FOUND` (404, như không tồn tại) | C-3 · C-9, C-7 |
| `POST /shipments` | chủ shop · người phụ trách đơn · `shipments:create` tại kho của fulfillment (§2 "Ai làm bước nào") | `{ orderId, carrierType, carrierName?, trackingCode?, driverId?, scheduledDate?, scheduledSlot?, requiresInstallation?, shippingCost?, note? }` – **"Giao cho vận chuyển"**: đơn phải `PACKED` (`SHIPMENT_ORDER_NOT_PACKED`). **`EXTERNAL`** = bước "ĐVVC đã lấy hàng": trong **một transaction** nhận đơn bằng `updateMany(status: PACKED)` → `PICKED_UP` (thua → `ORDER_STATUS_CONFLICT`), fulfillment `PACKED` → `HANDED_OVER` + `handedOverAt`, shipment `PICKED_UP` + event. **`INTERNAL`** *(chốt 2026-10-15)* = **chỉ gán shipper**: shipment `CREATED` + event, đơn và fulfillment **vẫn `PACKED`** tới khi shipper `pick-up`; transaction vẫn ghi vào dòng đơn (khoá dòng) để hai người bấm cùng lúc không tạo hai lần giao. Đã có lần giao chưa kết thúc → `SHIPMENT_ALREADY_OPEN` (409; chốt chặn cuối là index một phần `shipments_one_open_per_order`). Tồn kho không đổi (hàng vẫn khoá). `INTERNAL` bắt buộc `driverId` (`SHIPMENT_DRIVER_REQUIRED`); `EXTERNAL` không được có (`SHIPMENT_DRIVER_NOT_ALLOWED`). Người nhận / địa chỉ chép từ đơn. `carrierName` + `trackingCode` đã có ở shipment khác → `SHIPMENT_TRACKING_TAKEN` (ràng buộc `@@unique([carrierName, trackingCode])` toàn hệ thống – mã vận đơn là của ĐVVC). Sau commit báo shipper (trừ khi tự gán mình). Trả về `Shipment`. | C-2, C-8 · C-9 |
| `PATCH /shipments/:id/driver` | chủ shop · người phụ trách đơn · `shipments:update` tại kho của fulfillment | `{ driverId }` – đổi shipper / thợ của shipment `INTERNAL` (`EXTERNAL` → `SHIPMENT_DRIVER_NOT_ALLOWED`) **chỉ khi còn `CREATED`**, tức shipper chưa xác nhận lấy hàng *(2026-11-11; trước đó cho cả `PICKED_UP`)*. Đã lấy hàng trở đi, hoặc vừa đổi trạng thái lúc ghi → `SHIPMENT_STATUS_INVALID`; báo shipper mới | C-8 · C-9 |
| `POST /shipments/:id/pick-up` | **shipper của lần giao** · người phụ trách đơn · chủ shop (như `deliver`, không có đường "có quyền trong role") | `{ note? }` – *chốt 2026-10-15*. **Shipper xác nhận đã lấy hàng**: shipment `CREATED` → `PICKED_UP`, đơn `PACKED` → `PICKED_UP`, fulfillment → `HANDED_OVER` + `handedOverAt`, event `PICKED_UP`, trong một transaction. Shipment không ở `CREATED` (đã lấy, hoặc là lần giao `EXTERNAL`) → `SHIPMENT_STATUS_INVALID`; đơn không còn `PACKED` → `ORDER_STATUS_TRANSITION_INVALID`. Câu ghi có điều kiện "vẫn `CREATED`, vẫn là shipper / người phụ trách đó": bị đổi shipper đúng lúc bấm → `SHIPMENT_STATUS_INVALID`, đơn vừa bị hủy → `ORDER_STATUS_CONFLICT`, cả transaction rollback. Sau commit báo người phụ trách đơn (`SHIPMENT_PICKED_UP`, trừ khi tự bấm). Trả về `Shipment` | – · C-7 |
| `POST /shipments/:id/events` | chủ shop · người phụ trách đơn · **shipper của shipment** · `shipments:update` tại kho của fulfillment | `{ status, note?, latitude?, longitude? }` – ghi nhật trình. `status` **chỉ được `OUT_FOR_DELIVERY`** (chốt 2026-10-06) và đẩy shipment sang `OUT_FOR_DELIVERY`; không đổi trạng thái đơn. Chỉ khi đơn `SHIPPING` và shipment `IN_TRANSIT` / `OUT_FOR_DELIVERY`, khác → `SHIPMENT_STATUS_INVALID` | C-3 · C-9 |
| `POST /shipments/:id/deliver` | **shipper của lần giao** · người phụ trách đơn · chủ shop (không có đường "có quyền trong role") | **Giao thành công.** `DeliverDto` dưới. **Chỉ lần giao `INTERNAL`** – `EXTERNAL` → `SHIPMENT_DELIVER_INTERNAL_ONLY` (hãng tự báo về, C-4, Phase 2; chốt 2026-10-06 theo hành trình Bước 7b). Đơn phải `SHIPPING` (`SHIPMENT_ORDER_NOT_SHIPPING`), lần giao đang trên đường (`SHIPMENT_STATUS_INVALID`). Kết quả theo bảng dưới; có khoản QR thì `Shipment` trả kèm `payment: { reference, amount, status, qrUrl, expiresAt, expired }` (cũng có ở `GET /shipments/:id` để mở lại mã QR; xem "Mã QR SePay hết hạn" dưới) | C-5 + A-10 (+ Payment E-5) · C-7, C-9 |
| `POST /shipments/:id/pay-cash` | như `deliver` | `{ note? }` – **khách không chuyển khoản QR, thu tiền mặt thay**: khoản QR `PENDING` → `CANCELLED`, ghi khoản `BALANCE` `CASH` `PAID` `remittanceStatus = PENDING`, `paymentStatus` → `PAID`; đơn giữ `RECEIVED` (chờ chủ nhận tiền, A-10). Khoản QR **hết hạn** (`EXPIRED`, hay `PENDING` đã quá hạn mà cron chưa đổi) vẫn thu tiền mặt được. Không có khoản QR đang mở (hoặc tiền vừa về) → `ORDER_QR_PAYMENT_NOT_PENDING` | C-5 · C-7 |
| `POST /shipments/:id/reissue-qr` | như `deliver` (shipper · người phụ trách · chủ shop, khác → 403 `ORDER_STEP_DENIED`) | Không body. Tạo lại mã khi khách vẫn muốn chuyển khoản. Đơn phải `RECEIVED`, chưa `PAID`, khoản `BALANCE` `SEPAY` mới nhất đang mở (`PENDING`/`EXPIRED`), khác → 409 `ORDER_QR_PAYMENT_NOT_PENDING`. **Còn hạn → trả nguyên `Shipment`, không đổi gì** (bấm đúp không sinh hai mã). Hết hạn → một transaction: khoản cũ `CANCELLED`, khoản mới cùng số tiền, mã tham chiếu mới, `expiresAt` mới. Thiếu / chưa liên kết tài khoản ngân hàng → 400 `TENANT_BANKING_NOT_CONFIGURED` / `TENANT_SEPAY_NOT_LINKED`. Không ghi sự kiện trên đơn. Trả `Shipment` kèm `payment` mới | – · – |
| `POST /shipments/:id/fail` | như `events` | `{ note }` (bắt buộc) → shipment `FAILED` + event; đơn giữ `SHIPPING` (hàng đã rời kho) – hàng quay về đi đường hoàn hàng `DELIVERY_FAILED` (§5). Cùng điều kiện trạng thái như `events`; hai người báo cùng lúc thì một người nhận `SHIPMENT_STATUS_INVALID`. Sau commit báo người phụ trách đơn | C-3 · C-9 |
| `POST /webhook/carriers/:carrier` | `@Public()` + chữ ký | *(sau – ĐVVC / Shopee)* | C-4, E-8 (Phase 2) |

**Ai làm shipper được** (`driverId`, chốt 2026-10-06): **chủ shop**, **người phụ trách của đơn đó**, hoặc
STAFF đang `ACTIVE` có `shipments:deliver` trong role. Khác → `SHIPMENT_DRIVER_INVALID`. Quyền trưởng ca
không tính (hết theo giờ, còn việc giao kéo dài qua ca).

**Ai xem được shipment** (C-3, chốt 2026-10-06): chủ shop xem mọi shipment; người khác thấy shipment khi
là **người phụ trách đơn**, là **shipper** của shipment, hoặc có `shipments:read` và đứng ở **kho của
fulfillment** hoặc **chi nhánh bán đơn** (quản lý showroom theo dõi được đơn mình bán dù hàng xuất từ kho
tổng). Chỉ áp cho xem – ghi vẫn theo kho của fulfillment. Một hàm `visibleWhere` dùng cho cả danh sách lẫn
chi tiết. `events` / `fail`: người được phép nhờ là người phụ trách / shipper thì câu ghi kèm điều kiện
"vẫn là người đó", nên bị đổi giữa chừng thì không ghi được.

```ts
DeliverDto = {
  proofPhotoUrls: string[];             // INTERNAL: ≥ 1 → SHIPMENT_PROOF_REQUIRED
  paymentMethod: 'CASH' | 'BANK_TRANSFER_QR' | 'NONE';
  collectedAmount: number;              // phải = order.amountDue → ORDER_COLLECTION_AMOUNT_MISMATCH
  note?: string; latitude?: number; longitude?: number;
}
```

Kết quả `deliver` (trong một transaction; chốt 2026-10-06 – chỉ xử lý thu **đủ 100%**):

Mọi nhánh dưới đây đều ghi `orders.delivered_at`, phát hành hoá đơn (`PENDING` → `ISSUED`) và ghi bút toán `SALE` ngay trong transaction `deliver`.

| Điều kiện | Ghi `Payment` (E-5) | Đơn | `Payment.remittanceStatus` |
|---|---|---|---|
| `amountDue = 0` (đã cọc 100%) – `paymentMethod` phải `NONE` | – | `COMPLETED` (không còn tiền treo; `delivered_at` = `completed_at`) | – |
| `BANK_TRANSFER_QR` | `BALANCE`, **`SEPAY`**, **`PENDING`**, `paymentReference` = mã `ORD…` mới, `collectedBy` = người bấm | **`RECEIVED`** – chờ webhook SePay báo tiền về | `NOT_APPLICABLE` |
| `CASH` | `BALANCE`, `CASH`, `PAID`, `collectedBy` = người bấm; `paymentStatus` → `PAID` | `RECEIVED` | `PENDING` → chủ gọi `confirm-remittance` (A-10) |

Số thu ≠ `amountDue`, hoặc `amountDue > 0` mà gửi `NONE` → `ORDER_COLLECTION_AMOUNT_MISMATCH`. Thu QR mà
shop chưa cài tài khoản ngân hàng → `TENANT_BANKING_NOT_CONFIGURED`. Dòng đơn không đổi (đã `SHIPPED`).
Thu tiền mặt (cả `pay-cash`) thì báo người phụ trách + chủ: shipper đang giữ tiền (`templates/order.templates.ts`).
Tiền vào sổ `CashFlow` khi đổi chủ, không phải lúc shipper thu: tiền mặt ghi ở `confirm-remittance`, QR ghi khi webhook SePay báo về.

**Tiền QR về** – `POST /webhook/sepay/order`: nhánh bán tại quầy (`Order.paymentReference`) chạy trước; không
khớp thì tìm khoản `BALANCE` `SEPAY` có đúng `Payment.paymentReference`:
- `PENDING`, chuyển **đủ** → khoản `PAID` (`paidAt`, `sepayTransactionId`), đơn `RECEIVED` → `COMPLETED`,
  `paymentStatus` → `PAID`; sau commit báo người phụ trách.
- `PENDING`, chuyển **thiếu** → **chưa xử lý** (nhóm còn họp): ghi log, khoản vẫn chờ.
- `CANCELLED` (shipper đã chuyển sang tiền mặt) → ghi log "khách có thể đã trả hai lần, cần hoàn tay".
- `PAID` (SePay gọi lại) → không làm gì.

Mọi trường hợp vẫn trả 200. "Tiền về" và "khách trả tiền mặt" cùng lúc: cả hai chỉ ghi khi khoản QR còn
`PENDING`, nên một bên thắng.

Ảnh bằng chứng upload qua `POST /uploads` hiện có, gửi URL.

### Mã QR SePay hết hạn (2026-11-10)

Mã QR sống **15 phút** từ lúc phát (`SEPAY_QR_TTL_MINUTES`, `orders/sepay-qr.ts`; hằng số, không phải env). Server là nguồn sự thật của hạn: FE đếm ngược theo `expiresAt`, không tự tính 15 phút.

- **Hình dạng khoản QR** (`GET /shipments/:id`, `deliver`, `pay-cash`, `reissue-qr`): `payment: { reference, amount, status: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED' | 'EXPIRED', qrUrl: string | null, expiresAt: string, expired: boolean } | null`. `qrUrl` chỉ khác null khi `status = PENDING` **và** `expired = false`. `status` là trạng thái hiệu lực: `PENDING` đã quá hạn được trả là `EXPIRED` ngay, không chờ cron. `GET /shipments` / `/shipments/mine` không mang QR.
- **`Payment.status` thêm `EXPIRED`** (cron đặt) và cột `payments.expires_at`. `EXPIRED` vẫn là khoản "mở": tiền về muộn vẫn chốt được, đổi sang tiền mặt / phát lại mã thì khoản này bị `CANCELLED`.
- **Đơn quầy** không có cột hạn: hạn = `Order.createdAt` + 15 phút. Cron (5 phút một lần) huỷ đơn quầy `PENDING`+`SEPAY` quá hạn: `CANCELLED`, `cancelReason = 'QR hết hạn'`, `cancelledById = null`, hàng về kho, hoá đơn nháp huỷ, sự kiện `CANCELLED` nguồn `SYSTEM`, socket `order:cancelled` `reason: 'QR_EXPIRED'`. `POST /orders/:id/pay-offline` vẫn dùng được trên đơn quầy đã hết hạn nhưng chưa bị huỷ.
- **Cron không đổi đơn giao / lấy tại quầy**: chỉ đánh dấu khoản `EXPIRED`, đơn giữ `RECEIVED` / `PACKED`, không có sự kiện.
- **Socket mới**: `tenant:<id>` `order:cancelled` `{ orderId, status: 'CANCELLED', reason: 'QR_EXPIRED' | 'MANUAL' }`.
- **Lỗi mới**: `QR_PAYMENT_EXPIRED` (409, `errors.expiresAt`) – chỉ ném khi phát mã mà hạn đã qua (`sepayQrView(..., 'issue')`): lưới an toàn, các route phát mã đều tạo mã mới nên gần như không bao giờ tới client. Dùng lại: `ORDER_NOT_PENDING_SEPAY`, `ORDER_PAYMENT_CONFLICT`, `ORDER_STEP_DENIED`, `ORDER_QR_PAYMENT_NOT_PENDING`, `TENANT_BANKING_NOT_CONFIGURED`, `TENANT_SEPAY_NOT_LINKED`.
- **Sự kiện `QR_PAID`**: `metadata.lateAfterExpiry: true` khi tiền về sau hạn nhưng vẫn chốt được.
- **Bảng quyết định webhook** (cập nhật Phase 3-4, 2026-11-11; hết hạn tính trước; sổ `sepay_transactions` chặn xử lý lặp theo khoá chống lặp `dedupe_key`, mọi giao dịch đều có một dòng):

| Trường hợp | Điều kiện | Hành động | Sự kiện |
|---|---|---|---|
| Trùng giao dịch | đã có trong sổ | không làm gì, `success: true` | – |
| Đơn quầy còn chờ | `PENDING`+`SEPAY`, đủ tiền (hết hạn hay chưa) | chốt, sổ `SETTLED` / `SETTLED_LATE` | `QR_PAID` (+`lateAfterExpiry`) |
| Đơn quầy đã huỷ | `CANCELLED` | từ chối `ORDER_CANCELLED`, báo chủ shop | – |
| Đơn quầy đã thu | `COMPLETED`… | từ chối `ALREADY_PAID`, báo chủ shop | – |
| Giao / lấy tại quầy đang chờ | khoản `PENDING`/`EXPIRED` và đơn `RECEIVED` (hoặc `STORE_PICKUP` `PACKED` chưa `PAID`) | chốt như trên | `QR_PAID` (+`lateAfterExpiry`) |
| Khoản đã huỷ | tiền mặt / mã mới / đơn huỷ | từ chối `PAYMENT_SUPERSEDED`, báo chủ shop | – |
| Khoản đã `PAID` bằng giao dịch khác | | từ chối `ALREADY_PAID`, báo chủ shop | – |
| Khoản mở nhưng đơn không còn chờ | | từ chối `ORDER_NOT_WAITING`, báo chủ shop | – |
| Thiếu tiền | đang chờ, nhận < số QR yêu cầu | **chốt là khoản trả một phần**: khoản `PAID` với số thực nhận (`requestedAmount` giữ số QR), sổ `SETTLED_PARTIAL`, đơn **không** hoàn thành (`PARTIALLY_PAID`), `success: true` | `QR_PAID` (`partial`, `requested`, `due`) |
| Dư tiền | đang chờ, tổng đã trả > tổng đơn | chốt đủ, sổ ghi `excessAmount`, báo chủ shop `ORDER_OVERPAID` (hoàn phần dư: Phase 6) | `QR_PAID` (`overpaidBy`) |
| Không có mã giao dịch | | khoá chống lặp là `ref:<referenceCode>` hoặc `h:<sha256>`; vẫn vào sổ đúng một lần | như trên |
| Không có mã đơn trong nội dung | | sổ `UNMATCHED` / `NO_REFERENCE` + dòng thu chi `UNALLOCATED_RECEIPT`, báo chủ shop (`ORDER_UNMATCHED_TRANSFER`), `success: true` | – |
| Mã đơn không khớp khoản nào | | sổ `UNMATCHED` / `UNKNOWN_REFERENCE`, như trên | – |
| Tài khoản nhận không thuộc shop nào | chỉ khi webhook dùng key dùng chung | sổ `UNMATCHED` / `UNKNOWN_TENANT` **không có tenant**, không có dòng thu chi, báo operator (`SYSTEM_SEPAY_UNMATCHED`), `success: true`; key sai / thiếu thì không ghi gì, `success: false` | – |

  Từ chối = ghi sổ `REJECTED` + `reject_reason`, **không** đổi đơn, ghi dòng thu chi **chưa gắn đơn** `UNALLOCATED_RECEIPT` (tiền thật đã vào tài khoản; Phase 4 đổi so với "không ghi `CashFlow`"), thông báo `ORDER_LATE_TRANSFER` cho chủ shop (hoàn tiền / đối soát tay). Webhook trả HTTP 200 `success: true` cho giao dịch trùng và giao dịch bị từ chối (đã xử lý xong, SePay thôi gọi lại).

## 5. Hoàn hàng – Track D (BE `order-returns/`)

```ts
OrderReturn = {
  id, code /* DH-HOAN-000123 */, status: OrderReturnStatus, reason: 'CUSTOMER_RETURN' | 'DELIVERY_FAILED',
  order: { id, code, customerName, assigneeId }, shipmentId, note,
  replacementOrder: { id, code } | null,          // đơn mua lại (GĐ2 – 3B)
  createdBy: UserRef | null, inspectedBy: UserRef | null, inspectedAt, completedAt, createdAt,
  items: { id, orderItemId, productName, sku, quantity, condition: 'GOOD' | 'DAMAGED' | null,
           location: { id, name } | null, note }[],
}
```

`OrderReturnStatus`: `REQUESTED` (Yêu cầu hoàn) → `INSPECTING` (Đang kiểm tra hàng hoàn) →
`COMPLETED` (Hoàn tất xử lý), hoặc `CANCELLED`. "Đã tái nhập kho / Đã ghi nhận hàng hỏng" là kết quả
**theo từng dòng** (`condition`), không phải trạng thái của phiếu. Thay `PENDING`/`INSPECTED` hiện có.

| Route | Quyền | Body | Task (BE · FE) |
|---|---|---|---|
| `GET /order-returns` | `returns:read` | `page, limit, status, orderId, search` | D-5 · D-6 |
| `GET /order-returns/:id` | `returns:read` | | D-5 · D-6 |
| `POST /order-returns` | `returns:create` **hoặc** là người phụ trách đơn (`ORDER_RETURN_DENIED`) | `{ orderId, reason, shipmentId?, note?, items: [{ orderItemId, quantity, note? }] }` – đơn phải đã trừ kho (`SHIPPING` / `RECEIVED` / `COMPLETED`), khác → `ORDER_RETURN_ORDER_NOT_RETURNABLE`; vượt `quantity − returnedQuantity` → `ORDER_RETURN_QTY_EXCEEDS` → `REQUESTED` | D-5 · D-6 |
| `POST /order-returns/:id/receive` | `returns:inspect` | `{}` – hàng đã về tới shop: `REQUESTED` → `INSPECTING` | D-5 · D-6 |
| `POST /order-returns/:id/inspect` | `returns:inspect` | `{ items: [{ orderItemId, condition, locationId? }] }` – mọi dòng phải có `condition` (`ORDER_RETURN_CONDITION_REQUIRED`). Cả hai về `locationId` (mặc định kho xuất). `GOOD` → `returnDrawn`, `RETURN_GOOD` – **cộng lại tồn kho**. `DAMAGED` → `returnDrawn` thành lô con hỏng (`isSellable = false`), `RETURN_DAMAGED` – **không** vào tồn bán được. Cập nhật `returnedQuantity`, dòng `RETURNED` khi hoàn đủ, đơn `RETURNED` khi mọi dòng hoàn đủ. Phiếu → `COMPLETED`. | D-5 · D-6 |
| `POST /order-returns/:id/cancel` | `returns:cancel` | chỉ `REQUESTED` / `INSPECTING` (chưa đụng kho) | D-5 · D-6 |
| `PATCH /order-returns/:id/replacement-order` | `returns:create` | `{ orderId }` – gắn đơn mua lại. Đơn mua lại là **đơn tay mới** tạo bằng `POST /orders` (chạy lại từ GĐ1 – Bước 1); FE mở form tạo đơn điền sẵn khách + mặt hàng hỏng rồi gọi route này. | D-10 · D-11 |

`DELIVERY_FAILED`: hàng chưa tới tay khách nhưng đã trừ kho lúc `ship`, nên đi đúng đường này để trả kho.
Hoàn tiền khi kiểm hàng (`refund` trong body `inspect`, `refundSuggestion` ở `GET`) và `POST /orders/:id/refund-excess`: xem "Sổ tiền: hoàn tiền khi trả hàng và khi khách trả dư" ở §2. Đồng bộ yêu cầu hoàn từ Shopee – Phase 2 (E-9).

## 5b. Thống kê trên nhật ký doanh thu (Phase 8, 2026-11-11)

Mọi route dưới `/stats`, quyền `reports:read` (không thêm quyền). Phạm vi chi nhánh như cũ (`stats-scope.ts`). **Tên route và tên trường cũ giữ nguyên; số liệu mới đọc từ `sales_journal_entries` / `cash_flows`, không từ `orders`.**

### Quy tắc số liệu
- **Doanh thu = Σ `total_amount` của bút toán theo `business_date`** (ngày địa phương, `Asia/Ho_Chi_Minh`). SALE dương (ngày `delivered_at`: hàng tới tay khách; đơn quầy lấy ngày chốt đơn), RETURN âm ở **ngày trả hàng**, OTHER_INCOME dương (ngày huỷ / trả). Kỳ đã qua không bao giờ đổi số vì nhật ký không sửa, không ghi lùi ngày.
- Bộ lọc `fromDate` / `toDate` được đổi sang **ngày địa phương** chứa nó (cả ngày đầu và ngày cuối). `previousPeriod` trong `/stats/overview` vẫn là cặp thời điểm như cũ; số kỳ trước tính trên cùng số ngày liền ngay trước (không chồng ngày).
- `orderCount` = số bút toán **SALE** (hàng trả không phải đơn). `aov` = doanh thu ròng / `orderCount`.
- Giá vốn thực = Σ `cogs_amount` (từ sổ kho lô; RETURN là số âm). Chi phí vận chuyển thực = Σ `shipping_cost` (= `Shipment.shippingCost`, ghi trên SALE). Phí sàn = Σ `channel_fee`.
- Đơn COMPLETED **trước migration sổ không có bút toán** (D9, không backfill): các báo cáo doanh thu không tính chúng. `GET /stats/overview` trả `journalGap` để màn hình nói rõ phần thiếu.
- Phương thức thanh toán, thu chi, người thu đi theo **cơ sở tiền mặt** (`cash_flows.created_at` / `payments`), không theo doanh thu ghi nhận: một đơn thu cọc tháng 9, giao tháng 10 có tiền ở tháng 9 và doanh thu ở tháng 10.

### Trường đổi nghĩa (FE-D đọc kỹ)
| Route | Trường | Trước | Nay |
|---|---|---|---|
| `/stats/overview` | `revenue` | Σ `orders.grand_total` COMPLETED theo `created_at` | doanh thu ròng theo nhật ký (đã trừ hàng trả, cộng thu nhập khác), theo ngày ghi sổ |
| | `orderCount`, `customerCount`, `aov` | theo `created_at` | theo bút toán SALE |
| | `grossProfit` | `revenue − phí ship khách trả − phí sàn − giá vốn dòng đơn` | `revenue − costOfGoods − shippingCost − channelFee` (phí ship khách trả đã nằm trong `revenue`; giá vốn từ sổ kho lô; phí vận chuyển là chi phí thực của chuyến) |
| | `linesMissingCost` | dòng đơn không có `unit_cost_price` | dòng SALE giữ hàng có `cogs = 0` |
| `/stats/revenue` | `revenue`, `orderCount` | theo `created_at` | theo nhật ký; `groupBy=hour` gom theo giờ ghi sổ |
| `/stats/revenue-by-payment-method` | `revenue` | Σ `grand_total` theo `Order.paymentMethod` | **tiền thực thu ròng** của phương thức đó = `received − refunded − change` (từ `cash_flows`) |
| | `orderCount` | số đơn | số đơn có khoản thu |
| | `paymentMethod` | có thể `null` | `null` thành chuỗi `'UNKNOWN'` |
| `/stats/revenue-by-staff` | `userId` / `staffName` | người **lên đơn** (`orders.user_id`) | mặc định người **phụ trách** (`groupBy=assignee`; đơn quầy không có thì người lên đơn) |
| `/stats/revenue-by-branch`, `/stats/top-customers`, `/stats/revenue-comparison` | `revenue`, `orderCount` | theo `created_at` | theo nhật ký |
| `/stats/top-products`, `/stats/slow-products` | `quantity`, `revenue` | Σ dòng đơn | Σ dòng nhật ký: `quantity` có dấu (hàng trả trừ), `revenue` = tiền hàng sau giảm giá cả đơn đã phân bổ |
| `/stats/sales-heatmap` | `revenue`, `orderCount` | theo `created_at` | chỉ bút toán SALE, theo giờ ghi sổ |
| `/stats/inventory` | `stockValue` | Σ `stock × product_items.cost_price` | Σ `remaining_quantity × unit_cost` của các lô **bán được** còn hàng; hàng hỏng tách ra `damagedValue`, `damagedUnits` (2026-11-26) |

Không đổi: `/stats/orders-by-status`, `/stats/order-pipeline`, `/stats/stock-alerts`, `/stats/admin/overview`.

### Trường thêm (không phá FE hiện có)
- `GET /stats/overview`: `grossSales` (Σ SALE), `returns` (Σ RETURN, số âm), `goodsRevenue`, `shippingRevenue`, `otherIncome`, `costOfGoods`, `shippingCost`, `channelFee`, `returnCount`, `journalGap { ordersWithoutJournal, firstJournalAt }` (`ordersWithoutJournal` = đơn COMPLETED trong kỳ không có bút toán SALE). Hằng đẳng thức: `revenue = grossSales + returns + otherIncome`.
- `GET /stats/revenue`: mỗi điểm thêm `returns` (Σ RETURN trong bucket, âm).
- `GET /stats/revenue-by-payment-method`: gốc `basis: 'CASH'`; mỗi dòng thêm `received`, `refunded` (ORDER_REFUND), `change` (SALE_CHANGE, tiền thối quầy).
- `GET /stats/revenue-by-staff`: query `groupBy = assignee | creator | collector` (mặc định `assignee`); phản hồi thêm `groupBy`. `collector` = người thu tiền theo tiền thực thu (`payments.collected_by`, ORDER_PAYMENT).
- `GET /stats/cashflow`: thêm `byCategory[{ category, fund, flowType, total, count }]` và `byFund[{ fund, income, expense, net, count }]`; query lọc thêm `category` và `fund` (cả `/stats/cashflow` và `/stats/cashflow/transactions`).
- `GET /stats/cashflow/transactions`: mỗi dòng thêm `category`, `fund`, `sepayLedgerId`.

### `GET /stats/sales-journal`
Query: `fromDate`, `toDate` (theo `business_date`), `branchId`, `entryType` (`SALE|RETURN|OTHER_INCOME`), `orderId`, `page` (1), `limit` (20, tối đa 100). Mới nhất trước. Phản hồi: `{ success, data: Entry[], pagination, totals }`.
`Entry`: `id, entryType, source, orderId, orderCode, orderReturnId, branchId, branchName, businessDate ('YYYY-MM-DD'), postedAt, goodsAmount, shippingAmount, otherIncomeAmount, totalAmount, cogsAmount, shippingCost, channelFee, customerId, assigneeId, creatorId, channel, fulfillmentType, actorId, lines[{ id, orderItemId, productItemId, productName, sku, lineType, quantity, amount, cogs }]`. `totals` cộng trên cả bộ lọc: `goodsAmount, shippingAmount, otherIncomeAmount, totalAmount, cogsAmount, shippingCost, channelFee`.

### `GET /stats/unreconciled`
Query: `branchId` (chỉ chủ shop; người gắn chi nhánh luôn bị thu về chi nhánh của mình). Tình trạng tại lúc gọi, không theo kỳ.
```
{ asOf, scope: 'TENANT' | 'BRANCH',
  shipperCash: { orderCount, amount, items: [{ collectorId, collectorName, orderCount, amount, oldestPaidAt }] },
  sepayExceptions: { count, amount, excessAmount, items: [{ id, outcome, rejectReason, amount, excessAmount, paymentReference, content, orderId, orderCode, createdAt }] },
  overpaidOrders: { count, amount, items: [{ orderId, code, grandTotal, overpaidBy }] },
  heldUndecided: { count, amount, items: [{ orderId, code, status, held, closedAt }] },
  unallocatedBank: { receipts, refunds, net } | null,          // null khi scope = BRANCH
  ownerFund: { income, expense, balance, byCategory: [{ category, flowType, amount, count }] },
  warehouseCounterCash: { net, items: [{ locationId, locationName, income, expense, net }] },
  cashRefundsAgainstDrawer: { count, amount, items: [{ locationId, locationName, count, amount }] },
  journalCoverage: { firstJournalAt, ordersWithoutJournal } }
```
- `shipperCash`: payment CASH PAID có `remittance_status = PENDING` (tiền đang trong tay shipper, chưa vào quỹ nào), cũ nhất trước.
- `sepayExceptions`: dòng sổ SePay chưa `resolved_at` có outcome `REJECTED`, `UNMATCHED`, `SETTLED_PARTIAL` (trừ khi đơn đã PAID) hoặc `excess_amount > 0`. Tối đa 50 dòng; `count` / `amount` tính trên tất cả. Xử lý bằng `POST /sepay-transactions/:id/resolve`.
- `heldUndecided`: đơn `RETURNED` / `CANCELLED` không có SALE / OTHER_INCOME mà còn tiền giữ (thu − hoàn − thối > 0), cũ nhất trước, tối đa 50 dòng; quyết định bằng `POST /orders/:id/settle-held`.
- `overpaidOrders`: đơn (không huỷ) có tiền thu ròng (FULL + DEPOSIT + BALANCE − REFUND − CHANGE) lớn hơn `grand_total`; hoàn bằng `POST /orders/:id/refund-excess`. Tối đa 50 dòng.
- `unallocatedBank`: Σ UNALLOCATED_RECEIPT trừ Σ UNALLOCATED_REFUND (tiền về tài khoản chưa gắn đơn, D2).
- `ownerFund`: toàn bộ dòng `fund = OWNER` từ trước tới nay (D8: tiền shipper nộp thẳng chủ, trả NCC bằng tiền mặt); `balance = income − expense`.
- `warehouseCounterCash`: tiền mặt `fund = DRAWER` ghi vào một KHO (thu tại quầy kho khi khách tới lấy): kho không có két nên không đối soát két nào.
- `cashRefundsAgainstDrawer`: hoàn tiền mặt `DRAWER` ghi vào két chi nhánh của đơn (D5) trong khi tiền mặt của đơn đi qua shipper (`OWNER`) hoặc kho: đối soát két chi nhánh sẽ hụt đúng bằng số này.
- `journalCoverage.ordersWithoutJournal`: số đơn COMPLETED không có bút toán (đơn cũ trước migration).
- Chưa có: giao dịch nền tảng (`platform_sepay_transactions`) không có route đọc; giao dịch SePay không có shop (`tenant_id` null) không hiện ở đây.

## 5c. Công nợ khách hàng (2026-12-11)

Chỉ áp cho đơn `paymentTerms = CREDIT` (§2). Đơn thường nợ luôn bằng 0, không vào sổ nợ.

### Khái niệm và công thức
- **Công nợ khách** = số tiền khách còn nợ sau khi hàng đã giao và có hoá đơn. Doanh thu ghi lúc giao theo hoá đơn, không phụ thuộc khách đã trả bao nhiêu; phần chưa trả là nợ.
- **Nợ của một đơn** = doanh thu ròng của đơn (`SALE` + `RETURN` âm trong nhật ký doanh thu) − tiền thực nhận của đơn, không âm. Tiền thực nhận = Σ khoản `PAID` loại `FULL` / `DEPOSIT` / `BALANCE` / `DEBT` − `REFUND` − `CHANGE` (đúng `net` của `derivePaymentStatus`), gồm cả tiền shipper đang giữ. Tiền shipper giữ là tiền khách đã trả, không phải nợ.
- Nợ chỉ phát sinh từ lúc giao (`CHARGE` ghi cùng lúc `SALE`, nên nợ tăng và doanh thu cùng kỳ). Trước khi giao đơn không có nợ dù chưa thu đủ.
- **Thu nợ** là `Payment` loại mới `DEBT` (không dùng `BALANCE`) kèm `CashFlow` loại `ORDER_PAYMENT`.
  - Vì sao: màn chi tiết đơn lấy khoản `BALANCE` mới nhất làm "tiền thu khi giao"; loại riêng tránh hiện nhầm và cho báo cáo tách riêng "thu nợ".
- **Điều kiện**: quyền `orders:sell_on_credit`; chỉ đơn tạo tay (POS chưa bán nợ); khách thật, không phải `KH_VANGLAI`; hạn trả `debtDueDate` không bắt buộc. Hạn mức nợ (`customers.credit_limit`) chưa được kiểm, cột chỉ lưu sẵn.

### Trường riêng và sổ phát sinh
Trên đơn, cập nhật trong cùng transaction với từng sự kiện:

| Cột (`orders`) | Nghĩa | Trả ra API |
|---|---|---|
| `payment_terms` | `NORMAL` \| `CREDIT` | `paymentTerms` |
| `debt_due_date` | hạn trả (ngày), tuỳ chọn | `debtDueDate` |
| `debt_amount` | nợ phát sinh lúc giao = doanh thu − tiền đã thu lúc đó | `debt.amount` |
| `debt_paid` | đã thu nợ sau khi giao | `debt.paid` |
| `debt_returned` | nợ giảm do trả hàng | `debt.returned` |
| `debt_outstanding` | còn nợ | `debt.outstanding` |

CHECK trong DB: `debt_outstanding = debt_amount − debt_paid − debt_returned`, cả bốn không âm. Trên khách: `customers.outstanding_debt` = Σ `debt_outstanding` các đơn của khách; `customers.credit_limit` chưa dùng.

**Sổ `customer_debt_entries`** (chỉ ghi thêm, trigger chặn UPDATE như `supplier_debt_entries`): mỗi dòng có `entryType`, `amount` có dấu, `balanceAfter` (dư nợ khách sau dòng), `orderId`, `orderReturnId`, `branchId`, `paymentId`, `cashFlowId`, `referenceCode`, `note`, `createdBy`, `createdAt`.

| `entryType` | Khi nào | `amount` |
|---|---|---|
| `CHARGE` | lúc giao đơn CREDIT còn thiếu tiền (cùng transaction với `SALE`) | dương = `debt_amount` |
| `PAYMENT` | mỗi lần thu nợ vào một đơn (mỗi đơn một dòng, kèm `paymentId`, `cashFlowId`) | âm |
| `RETURN` | kiểm hàng trả của đơn CREDIT còn nợ | âm = min(giá trị hàng trả, nợ còn lại của đơn) |
| `OPENING`, `ADJUST` | chừa sẵn, chưa dùng | |

**Vì sao cần cả sổ phát sinh, không chỉ trường riêng**: trường riêng chỉ cho số hiện tại. Tháng 2 mở báo cáo tháng 12, trường đã về 0 nhưng báo cáo vẫn phải ra "nợ cuối kỳ 31/12 = 200tr". Dựng lại từ đơn, thanh toán, trả hàng thì phần giảm do trả hàng là min(giá trị trả, nợ lúc đó), phụ thuộc thứ tự sự kiện nên dễ lệch. Sổ chỉ ghi thêm: báo cáo theo kỳ là một câu SQL, kỳ cũ không đổi, cùng mẫu với công nợ NCC. Trường riêng để đọc nhanh, lọc, hiển thị; sổ để báo cáo theo kỳ và đối chiếu; bất biến VĐ2 trong `test/helpers/money-invariants.ts` bắt hai bên khớp (đơn NORMAL không có nợ, nợ đơn = max(0, doanh thu ròng − thực nhận) = Σ sổ của đơn, nợ khách = Σ nợ đơn = Σ sổ, mỗi dòng `PAYMENT` có khoản `DEBT` cùng số tiền và cash flow `ORDER_PAYMENT`).

### Thu nợ — `POST /customers/:id/debt-payments`
Quyền `customers:collect_debt`; `@EmitsChange` resource `customers`, action `CUSTOMER_DEBT_PAID`.

Body: `{ amount: int ≥ 1, method: 'CASH' | 'BANK_TRANSFER', orderId?: uuid, locationId?: uuid, note?: string (≤ 500) }`.

Một transaction: nếu có `orderId` thì chỉ thu cho đơn đó, không thì **FIFO** theo đơn giao sớm nhất (`deliveredAt` tăng dần). Với mỗi đơn được phân bổ: khoá đơn, trừ `outstanding_debt` của khách có điều kiện (`outstanding_debt ≥ phần thu`), ghi `Payment { DEBT, PAID }` và `CashFlow ORDER_PAYMENT`, tăng `debt_paid` / giảm `debt_outstanding`, ghi dòng `PAYMENT`, đồng bộ `paymentStatus`, ghi sự kiện đơn `DEBT_PAID`. Sau commit báo chủ shop (trừ người vừa thu).

Phản hồi: `{ customer: { id, outstandingDebt }, allocations: [{ orderId, code, amount, paymentId }] }`.

- **Quỹ**: tiền mặt có `locationId` vào két địa điểm đó (người thu phải làm việc ở đó; không thì 404 `LOCATION_NOT_FOUND`), không có thì vào quỹ chủ; chuyển khoản vào ngân hàng. Cùng quy ước với trả NCC nên đối soát két không lệch.
- **Lỗi**: `amount` lớn hơn tổng còn nợ (của khách hoặc của đơn được chọn), hoặc hai người thu cùng lúc và người thua thấy hết nợ → 400 `CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT` kèm `max` (số còn nợ hiện tại). `orderId` không phải đơn CREDIT còn nợ của khách này → 409 `CUSTOMER_DEBT_ORDER_NOT_OWED`. Khách không có / đã xoá → 404 `CUSTOMER_NOT_FOUND`.
- **Không nhận trả dư**: không phát sinh "tiền gửi của khách" ngoài phạm vi. FIFO vì thói quen trả nợ cũ trước, tuổi nợ đúng; vẫn chọn được một đơn.
- Sau khi giao, tiền vào đơn CREDIT chỉ nên đi qua route này; QR / thanh toán `BALANCE` sau giao làm lệch bất biến VĐ2.

### Đọc
- `GET /customers/:id/debt-entries` (`customers:read`; query `page`, `limit`, `entryType` = CHARGE | PAYMENT | RETURN | OPENING | ADJUST): sổ nợ, mới nhất trước, `{ success, data, pagination, customer: { id, name, outstandingDebt, creditLimit } }`. Mỗi dòng như bảng trên, `amount` / `balanceAfter` đã quy ra đồng, `createdBy` = `{ id, phoneNumber, profile }` hoặc `null`.
- `GET /customers/:id/debt-orders` (`customers:read`): mảng `[{ orderId, code, deliveredAt, debtDueDate, debtAmount, debtPaid, debtReturned, debtOutstanding, ageDays }]` các đơn còn nợ, giao sớm nhất trước (cũng là thứ tự FIFO); `ageDays` = số ngày từ lúc giao.
- `GET /customers` thêm `outstandingDebt`, `creditLimit` mỗi khách; query `hasDebt=true` chỉ lấy khách còn nợ.
- Xoá khách (một hoặc nhiều) còn nợ → 409 `CUSTOMER_HAS_DEBT`.

### Trả hàng của đơn công nợ
- **Trả hàng giảm nợ trước, dư mới hoàn.** Lúc kiểm hàng (`inspect`) `postReturn` ghi `RETURN` âm vào nhật ký doanh thu, rồi nợ giảm min(|giá trị hàng trả|, nợ còn lại của đơn): tăng `debt_returned`, giảm `debt_outstanding` và nợ khách, ghi dòng sổ `RETURN`.
- **Chỉ hoàn phần khách trả dư**: `max(0, tiền thực nhận − doanh thu ròng)` (áp cho cả `refund` ở `inspect` và `POST /orders/:id/refund-excess`). Hoàn khi khách còn nợ thì shop vừa trả tiền vừa tăng nợ, vô lý và khó đối soát; chặn như vậy thì nợ không bao giờ âm.
- `refundSuggestion` (ở `GET /order-returns/:id` khi `INSPECTING`) có thêm `debtOffset`:
  ```
  refundSuggestion = {
    suggested,    // gợi ý điền sẵn = min(trần, giá trị hàng trả)
    max,          // trần hoàn; đơn CREDIT = min(tiền đang giữ, phần trả dư)
    debtOffset,   // phần hàng trả trừ vào nợ; đơn NORMAL = 0
    goodsValue, shippingFee, received, refunded,
  }
  ```
- Đơn CREDIT mà sau khi trừ nợ vẫn còn phần trả dư > 0 thì `inspect` không có `refund` → 400 `ORDER_RETURN_REFUND_REQUIRED` kèm `held` = số trả dư (gửi `refund.amount = 0` để giữ lại). Đơn thường giữ quy tắc cũ.
- Ví dụ: hoá đơn 1 tỷ, cọc 800tr, nợ 200tr; trả hàng 100tr → nợ còn 100tr, gợi ý hoàn 0 (thực nhận 800tr < doanh thu ròng 900tr). Đơn 10tr, cọc 8tr, nợ 2tr; trả 5tr → nợ về 0 (giảm 2tr), thực nhận 8tr > doanh thu ròng 5tr nên gợi ý hoàn 3tr.

### Phạm vi quyền
- Chỉ người có `orders:sell_on_credit` tạo / chuyển đơn sang CREDIT. Chỉ người có `customers:collect_debt` thu nợ; xem sổ và đơn nợ cần `customers:read`. Cả hai quyền mới nằm trong `CATALOG` (`prisma/seed.ts`) và migration `INSERT ... ON CONFLICT DO NOTHING`.
- Shipper không thu tiền đơn công nợ (§2); thu nợ là việc của cửa hàng, có chứng từ riêng.
- Báo cáo nợ khách: người gắn chi nhánh chỉ thấy nợ phát sinh ở chi nhánh của mình (`branch_id` của dòng sổ, như phạm vi báo cáo doanh thu); chủ shop thấy tất cả và lọc được `branchId`.

### Báo cáo công nợ (`reports:read`, controller riêng `/stats`)
- `GET /stats/customer-debts`: query `fromDate`, `toDate` (không gửi thì 30 ngày gần nhất; ngày giờ VN), `branchId`, `search` (tên, SĐT, mã khách), `onlyActive` (bỏ khách cả bốn số bằng 0), `page` (1), `limit` (50, tối đa 200). Phản hồi `{ success, data, pagination, totals, period: { fromDate, toDate } }`; mỗi dòng `{ customerId, code, name, phone, opening, increase, decrease, closing }` sắp theo tên. `opening` = Σ sổ trước kỳ; `increase` = Σ dòng dương trong kỳ; `decrease` = −Σ dòng âm trong kỳ (số dương); `closing = opening + increase − decrease`. `totals` cộng trên mọi khách khớp bộ lọc, không chỉ trang hiện tại. Kỳ theo ngày giờ VN của `created_at` dòng sổ, kỳ đã qua không đổi số.
- `GET /stats/supplier-debts`: cùng query / dạng (`supplierId` thay `customerId`, `code` = null, không lọc `branchId`), đọc `supplier_debt_entries`.
- `GET /stats/export/debts?kind=CUSTOMER|SUPPLIER` (mặc định CUSTOMER): file Excel hai sheet "Tổng hợp công nợ" và "Chi tiết" (tối đa 20.000 dòng), cùng bộ lọc.
- Ví dụ: đơn 1 tỷ cọc 800tr, giao 20/12 còn nợ 200tr, thu nợ 10/01. Tháng 12: nợ đầu 0, tăng 200tr, giảm 0, cuối 200tr. Tháng 1: đầu 200tr, giảm 200tr, cuối 0. Mở báo cáo tháng 12 vào tháng 2 vẫn ra cuối kỳ 200tr.

### Mã lỗi mới (chỉ thêm, FE đã mirror)
`ORDER_CREDIT_DENIED` (403), `ORDER_CREDIT_CUSTOMER_REQUIRED` (400), `ORDER_PAYMENT_TERMS_LOCKED` (409), `CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT` (400, có `max`), `CUSTOMER_DEBT_ORDER_NOT_OWED` (409), `CUSTOMER_HAS_DEBT` (409). `CUSTOMER_CREDIT_LIMIT_EXCEEDED` đã khai báo nhưng chưa dùng.

## 5d. Nhập – xuất – tồn theo kỳ và tồn tại ngày (2026-12-11)

`GET /stats/inventory-movement` (`reports:read`; controller riêng, không có quyền mới). Đọc thẳng từ sổ kho theo lô (`inventory_transactions` nối `inventory_lots`), không có bảng mới.

**Tham số**

| Tham số | Nghĩa |
|---|---|
| `fromDate`, `toDate` | ngày giờ VN, tính cả ngày đầu và ngày cuối. **Bỏ `fromDate` = chế độ "Tồn tại ngày `toDate`"**; bỏ `toDate` = hôm nay. `fromDate` sau `toDate` → 400 `DATE_RANGE_INVALID` |
| `branchId` / `warehouseId` | một nơi; không gửi = toàn cửa hàng. Người gắn chi nhánh / kho bị thu về nơi của mình |
| `groupBy` | `ITEM` (mặc định, mỗi SKU một dòng) \| `ITEM_LOCATION` (mỗi SKU x nơi một dòng) |
| `pool` | `SELLABLE` (mặc định, hàng bán được) \| `DAMAGED` (hàng hỏng) |
| `search` | SKU, mã hàng hoặc tên |
| `categoryId` | lọc theo nhóm hàng |
| `onlyMoving` | `true` = chỉ hàng có phát sinh trong kỳ (chỉ có nghĩa khi có `fromDate`) |
| `page` (1), `limit` (50, tối đa 200) | phân trang |

`GET /stats/export/inventory-movement` nhận cùng bộ lọc (không phân trang, tối đa 20.000 dòng) và trả file Excel (`nhap-xuat-ton_<từ>_<đến>.xlsx` hoặc `ton-kho-tai-ngay_<ngày>.xlsx`).

**Phản hồi**: `{ success, data, pagination, totals, period, ledgerStartsAt, ledgerIncomplete, inTransit }`.
- `period = { mode: 'PERIOD' | 'AT_DATE', fromDate | null, toDate, pool, groupBy }`.
- Mỗi dòng `data`: `productItemId, sku, productCode, productName` (+ `locationId, locationName, locationType` khi `ITEM_LOCATION`) và số liệu `QtyValue = { quantity, value }`:
  - `PERIOD`: `opening`, `inbound` (`quantity`, `value`, `columns`), `outbound` (cùng dạng), `closing`. **`closing = opening + inbound − outbound`**, cả số lượng lẫn giá trị. Xuất ghi số dương (lượng đã ra).
  - `AT_DATE`: chỉ có `closing`.
- `totals` cùng dạng, cộng trên mọi dòng khớp bộ lọc (không chỉ trang hiện tại).
- **Cột nhập / xuất** (`columns`):
  - `SELLABLE` nhập: `supplier` (nhập NCC), `workshop` (nhận hàng xưởng), `transferIn` (chuyển đến), `customerReturn` (khách trả, huỷ xuất), `adjustSurplus` (kiểm kê thừa, tồn đầu nhập từ file), `other`. Xuất: `sale`, `transferOut`, `adjustShortage` (kiểm kê thiếu), `toDamaged` (chuyển sang hàng hỏng), `other`.
  - `DAMAGED` nhập: `defect`, `returnDamaged`, `markedDamaged`, `other`. Xuất: `repaired`, `writeOff`, `other`.
  - Dòng `TRANSFER_LOSS` (số lượng 0) và hàng `COMBO` / `SERVICE` không tính.
- **Giá trị** = Σ số lượng x `unit_cost` của lô: giá vốn FIFO chính xác vì mỗi dòng sổ kho ứng với một lô. Tồn đầu kỳ = Σ mọi dòng sổ trước kỳ.
- **`ledgerStartsAt`**: lúc có dòng sổ kho đầu tiên (sổ theo lô đủ từ migration lô `20261002120000`); `ledgerIncomplete = true` khi kỳ (hoặc ngày xem) nằm trước mốc đó hoặc chưa có dòng nào, tức số đầu kỳ có thể thiếu. FE phải hiện cảnh báo.
- **`inTransit`** (chỉ khi xem toàn cửa hàng và `pool = SELLABLE`, còn lại `null`): `{ quantity, value, items: [{ productItemId, sku, productName, quantity, value }] }` = hàng của phiếu chuyển đã xuất đến `toDate` mà chưa có dòng nhận (`TRANSFER_IN`) hay thiếu (`TRANSFER_LOSS`) đến `toDate`. **Vì sao hiện riêng**: chuyển đi ghi lúc xuất, chuyển đến ghi lúc nhận, không có kho trung gian; cộng các nơi sẽ hụt đúng số hàng đang trên đường nên phải hiện riêng, không cộng vào tồn.
- **Đối chiếu**: cuối kỳ của hôm nay = `inventories.stock` (tổng, hoặc theo nơi); giá trị = Σ số còn lại x giá vốn lô. `lockedStock` (hàng đã khoá cho đơn) nằm trong tồn, không có lịch sử riêng. Hàng đang chuyển không nằm trong `inventories.stock` của nơi nào.
- Ví dụ (Sofa A, Kho tổng, tháng 12): đầu kỳ 10 x 5tr = 50tr; nhập NCC 5 x 6tr = 30tr; chuyển đi 3 và kiểm kê thiếu 1 và bán 4 (đều lô 5tr) = 15 + 5 + 20tr xuất; cuối kỳ 7 cái = 40tr (50 + 30 − 40).

## 5e. Công nợ NCC, lịch sử nhận tiền, lịch sử giá (Phase 9, 2026-11-11)

Ba lịch sử chỉ-ghi-thêm, đều phân trang `{ success, data, pagination }`, mới nhất trước (`createdAt` giảm dần). Người làm là `createdBy` / `changedBy` = `{ id, phoneNumber, profile }` hoặc `null` (hệ thống). Không có quyền mới.

### `GET /suppliers/:id/debt-entries` (`suppliers:read`; query `page`, `limit`, `entryType` OPENING | CHARGE | PAYMENT)
Thêm `supplier: { id, supplierName, outstandingDebt }` ngoài `data`. Mỗi dòng: `id`, `supplierId`, `entryType`, `amount` (có dấu: CHARGE / OPENING dương, PAYMENT âm), `balanceAfter` (dư nợ sau dòng này), `referenceType` (`STOCK_MOVEMENT` | `PRODUCTION_REQUEST` | `CASH_FLOW` | null), `referenceId`, `referenceCode` (mã YCSX, hoặc mã tham chiếu thanh toán; null với phiếu kho), `cashFlowId` (chỉ PAYMENT), `createdBy`, `createdAt`. Tổng `amount` mọi dòng của NCC = `outstandingDebt`.
`POST /suppliers/:id/payments` nhận thêm `locationId?` (uuid): có thì tiền mặt đi ra từ két địa điểm đó (`paymentTransaction.fund = DRAWER`, `locationId` được ghi); không có thì `fund = OWNER`. Địa điểm không thuộc shop hoặc người trả không được làm việc ở đó: 404 `LOCATION_NOT_FOUND`.

### `GET /tenant/banking/history` (`tenants:update`; query `page`, `limit`)
Mỗi dòng: `id`, `source` (`OWNER` | `ADMIN` | `SEPAY_SYNC`), `changes`, `changedBy` (null với SEPAY_SYNC), `createdAt`. `changes` là object theo trường: `bankingAccountNumber`, `bankingBankName`, `bankingAccountName` -> `{ from, to }`; `bankingSepayLinkedAt` -> `{ from, to }` (ISO hoặc null); `bankingSepayWebhookApiKey` -> `{ keyChanged: true }` (giá trị key không bao giờ trả ra).

### `GET /products/items/:itemId/price-history` (`products:read`; query `page`, `limit`, `field` RETAIL_PRICE | COST_PRICE)
Thêm `item: { id, productName, sku, retailPrice, costPrice }`. Mỗi dòng: `id`, `productItemId`, `field`, `fromValue` (null = giá lúc tạo), `toValue`, `changedBy` (null = giá vốn combo tự tính lại), `createdAt`. Chỉ theo giá danh mục, không phải giá vốn từng lô.

## 6. Phân quyền – việc phải làm ở `prisma/seed.ts` (P0-3)

Hành trình: "khó gắn vào quyền tổng thì tạo quyền riêng". Danh sách theo Notion P0-3. Thêm vào
`CATALOG` (rồi chạy `node scripts/check-permissions.js`):

| Cặp | Thao tác | Bước |
|---|---|---|
| `orders:create` *(có)* | Tạo đơn + chọn người phụ trách | GĐ1 – 1 |
| `orders:update` *(có)* | Sửa đơn, đổi người phụ trách / tag ưu tiên trước khi đi (A-8) | GĐ1 – 1, 3 |
| `orders:confirm` *(có)* | Xác nhận đơn Shopee *(sau)* | GĐ1 – 2 |
| `production_requests:create` / `update` / `delete` *(có)* | Lập, sửa, gửi, hủy yêu cầu sản xuất cho xưởng | GĐ1 – 4 |
| `production:receive` **(mới)** | Nhập số lượng hàng đã nhận từ xưởng / tổng đã đặt (tăng tồn kho) | GĐ1 – 4 |
| `orders:pack` **(mới)** | Đóng đơn (C-1). Quyền riêng chứ không dùng `orders:update`: người đóng gói ở kho không được sửa giá / món của đơn, và người bán hàng có `update` không tự đóng đơn được. Chốt 2026-10-04. | GĐ1 – 5 |
| `shipments:create` *(có)* | Ghi nhận ĐVVC đã lấy hàng | GĐ1 – 6 |
| `shipments:update` *(có)* | Đổi shipper / thợ (C-8) | GĐ1 – 6a |
| `orders:ship` **(mới)** | Xác nhận chuyển Đang vận chuyển (trừ tồn kho) | GĐ1 – 6 |

`orders:pack`, `shipments:create`, `shipments:update`, `orders:ship` không đứng trên route nào bằng
`@Permissions` – chúng là đường thứ hai của `assertOrderStepAccess`, chỉ hiệu lực tại nơi người đó được
phân công; chủ shop và người phụ trách đơn không cần (§2 "Ai làm bước nào").
| `shipments:deliver` *(có)* | Shipper xem đơn cần giao, xác nhận đã giao | GĐ1 – 6, 7 |
| `orders:confirm_cash` **(mới)** | Xác nhận đã nhận đủ tiền từ shipper | GĐ1 – 7 |
| `returns:create` / `returns:inspect` / `returns:cancel` *(có)* | Tạo và xử lý đơn hoàn | GĐ2 |

`orders:assign` và `fulfillments:*` không còn route nào dùng ở Phase 1 (để nguyên trong catalog, như
các cặp chưa dùng khác).

Mã lỗi mới cần thêm vào `error-codes.ts`: `ORDER_NOT_EDITABLE`, `ORDER_DEPOSIT_EXCEEDS_TOTAL`,
`ORDER_DEPOSIT_CHANGED`, `ORDER_SHIP_INSUFFICIENT_STOCK`, `ORDER_COLLECTION_AMOUNT_MISMATCH`,
`ORDER_REMITTANCE_AMOUNT_MISMATCH`, `ORDER_REMITTANCE_NOT_PENDING`, `IMPORT_WORKSHOP_VIA_PRODUCTION_REQUEST`,
`SHIPMENT_ORDER_NOT_PACKED`, `SHIPMENT_ORDER_NOT_SHIPPING`, `SHIPMENT_DRIVER_REQUIRED`; thêm 2026-10-06 (A-8):
`ORDER_ITEM_IN_PRODUCTION`.
Mã cũ không dùng nữa (`ORDER_NOT_DRAFT`, `RESERVATION_*`, `IMPORT_PRODUCTION_*`…) **giữ
nguyên** – danh sách là append-only.

**Schema (P0-8) – đã làm**, migration `20261004120000_order_journey_revision`:
- `Order`: `code` (unique theo tenant; đơn cũ lấy `paymentReference`, đơn mới sinh bằng
  `generateReference(ORDER)`), `priority` (`NORMAL | HIGH | URGENT`, mặc định `NORMAL`),
  `depositAmount` (đổi tên từ `depositRequired`) + `depositPercent` (CHECK `0 ≤ cọc ≤ grandTotal`,
  `0 < % ≤ 100`), `shippedById`, `shippedAt`. `amountDue` **không lưu**, tính `grandTotal − depositAmount`.
- Tiền thu khi giao và tiền shipper nộp lại **nằm ở `Payment`** (dòng `kind: BALANCE`), không lặp trên
  `Order`: thêm `remittanceStatus` (`NOT_APPLICABLE | PENDING | RECEIVED`), `remittanceConfirmedById`,
  `remittanceConfirmedAt`. `collection` của `OrderDetail` dựng từ dòng đó; filter `cashRemittanceStatus`
  của `GET /orders` lọc qua quan hệ `payments`.
- Trạng thái đơn / dòng / phiếu hoàn theo §2, §5; CHECK `orders_assignee_required` chỉ còn miễn
  `PENDING_CONFIRMATION`. Migration dừng nếu còn đơn ở `DRAFT` / `READY_TO_PACK` / `DELIVERED`.
- `OrderReturn`: `replacementOrderId`, `receivedById`, `receivedAt`, `completedAt`.
- Danh sách cần sản xuất **không có bảng** (tính lúc xem); đặt xưởng và nhận hàng dùng bảng YCSX
  (`ProductionRequest`, `ProductionRequestItem`) và phiếu nhập `WORKSHOP` đã có sẵn.
- **Không đổi:** `Shipment.fulfillmentId` vẫn bắt buộc – `pack` (C-1) tạo một `Fulfillment` trạng thái
  `PACKED` (kèm `FulfillmentItem`, `FulfillmentPackage`, `verifiedBy`), `POST /shipments` gắn vào đó.
  Bảng `stock_reservations` và cột `inventories.reserved` **đã xoá** (cùng migration).
- Hẹn giao dùng `requestedDeliveryDate` đã có.

`Payment.method` khi shipper thu bằng QR (`BANK_TRANSFER_QR`): **chờ chốt** `SEPAY` hay `BANK_TRANSFER`.

## 7. Rút khỏi Phase 1 (track nào đang làm dở thì dừng)

- **Giữ hàng (đã xoá khỏi schema và code):** `StockReservation`, `inventories.reserved`, `reserve` / `release` / `consume` / `allocateArrivals` trong `InventoryService`;
  `heldQuantity`, `OrderItemStatus.WAITING_STOCK/READY`, `OrderStatus.DRAFT/READY_TO_PACK/DELIVERED`, `asDraft`.
- **Route `/fulfillments/*` riêng – đã bỏ (2026-10-04)**: create / items / packages / verify / cancel và DTO của chúng đã xoá khỏi code; `FulfillmentController` chỉ còn khung trống. Đóng đơn đi qua `POST /orders/:id/pack` (vẫn tạo FulfillmentPackage, C-1). Hủy đơn đã đóng gói thuộc A-5 (`releaseLockedStock`).
- FE: `src/types/order-flow.ts`, `src/lib/api/order-journey.ts`, `src/lib/api/fulfillment.ts` viết
  theo bản cũ – sửa theo file này.

## 8. Điểm chưa chốt

Từ hành trình đơn hàng:
- ~~**Hủy đơn**~~ – **đã chốt 2026-10-05** (A-5): hủy được tới `PICKED_UP`, người hủy nhập số tiền cọc hoàn, YCSX không đụng – xem `POST /orders/:id/cancel` ở §2.
- **COD qua ĐVVC bên thứ ba:** `cashRemittanceStatus` hiện chỉ cho shipper / thợ hợp đồng; đối soát
  với ĐVVC chốt khi làm Shopee (E-8).

Đơn khách tới lấy (`STORE_PICKUP`):
- **Khách không tới / không liên lạc được khi đến ngày hẹn lấy** (chốt 2026-11-05): **không tự huỷ.** Đơn vẫn `PACKED` và hàng vẫn bị khoá; hệ thống chỉ đánh cờ `pickupOverdue` (đơn `STORE_PICKUP` `PACKED` quá `requestedDeliveryDate` theo lịch Việt Nam), lọc bằng `attention=PICKUP_OVERDUE` và đếm ở `GET /orders/alerts` → `pickupOverdue`. Lý do: huỷ còn phải quyết định hoàn hay giữ cọc (A-5), việc không nên làm thay con người; hàng bị khoá lâu là cái giá chấp nhận được và nhân viên thấy ngay trên danh sách. Nhân viên liên hệ khách rồi: dời ngày (`PATCH /orders/:id` với `requestedDeliveryDate`), đổi sang giao tận nơi (`PATCH` với `fulfillmentType: HOME_DELIVERY` + địa chỉ + phí giao), hoặc huỷ (`POST /orders/:id/cancel`).
- **Khách muốn dời ngày lấy / đổi ý** (chốt 2026-11-05): sửa đơn (`PATCH /orders/:id`). Đổi giữa khách tới lấy và giao tận nơi chỉ khi `CONFIRMED`, hoặc `PACKED` mà chưa có shipment → khác: 409 `ORDER_FULFILLMENT_TYPE_LOCKED`. Sang khách tới lấy phải gửi `shippingFee: 0` (`ORDER_PICKUP_NO_SHIPPING_FEE`), địa chỉ giao bị xoá. Khách bỏ luôn không lấy thì huỷ đơn: hàng khoá trả về kệ, cọc hoàn theo số người huỷ nhập.
- **Đã thu tiền tại quầy rồi đổi ý:** không đổi sang giao tận nơi được (409 `ORDER_PICKUP_ALREADY_COLLECTED`, vì shipper sẽ thu `grandTotal − cọc` lần nữa); muốn giao thì huỷ rồi tạo lại. Chưa có tiền về thì đổi được, khoản QR đang chờ bị huỷ theo. `POST /orders/:id/cancel` tính cả khoản `BALANCE` đã thu vào số đang giữ: bắt buộc `refundAmount` trong khoảng từ 0 tới cọc + số đã thu, khoản QR đang chờ bị huỷ; tiền về đúng lúc đó → 409 `ORDER_QR_PAYMENT_NOT_PENDING`.
- **Tạo shipment cho đơn khách tới lấy** bị từ chối (`SHIPMENT_NOT_FOR_PICKUP`). Đơn cũ đã `PICKED_UP` từ trước khi có luồng này vẫn đi tiếp theo luồng giao hàng.
- **Chưa làm:** điểm lấy hàng riêng (hiện khách lấy tại kho đóng gói của đơn); nhắn khách khi hàng sẵn sàng.

Từ Notion v2 (contract để chờ, không tự quyết):
- **Kho dùng để tính tồn** (B-2): theo `sourceLocationId` của dòng hay tổng các kho.
- ~~**QR có cần đối soát không**~~ – **đã chốt 2026-10-06** (C-5): **chờ webhook SePay** báo tiền về rồi mới
  `COMPLETED`; khách không chuyển thì thu tiền mặt (`pay-cash`). Xem §4.
- ~~**`Payment.method` cho tiền QR shipper thu**~~ – **đã chốt 2026-10-06**: `SEPAY`.
- **Khách chuyển thiếu tiền QR** (C-5): **chờ họp** – hiện chỉ ghi log, khoản vẫn chờ, đơn ở `RECEIVED`.
- **Giao qua ĐVVC ngoài ở Phase 1** (C-5, chốt 2026-10-06 theo hành trình): không bấm tay được "đã giao";
  đơn `EXTERNAL` ở `SHIPPING` cho tới khi có webhook hãng (C-4, Phase 2).
- **Thiếu ở chi nhánh, đặt xưởng về kho** (B-4): danh sách tính thiếu theo `sourceLocationId` của dòng
  đơn, nên YCSX giao về kho không trừ vào số thiếu của chi nhánh. Chọn: (a) cộng cả YCSX về
  `defaultFulfillmentLocationId` của chi nhánh vào `onOrderQuantity`, hay (b) giữ như hiện tại (chi nhánh
  chỉ hết thiếu khi phiếu chuyển kho về tới).

Của riêng contract:
- **Lưu tình trạng tồn kho trên order item:** hành trình gợi ý lưu "tình trạng lúc kiểm tra". Contract
  này **tính lúc đọc** (`stockCheck`) vì không giữ hàng thì con số lưu lại sai ngay khi đơn khác ship.
  Cần ảnh chụp lịch sử thì thêm sau.
- ~~**Sửa đơn sau khi đã cọc theo %**~~ – **chốt 2026-10-06 (A-8)**: chặn bằng `ORDER_DEPOSIT_CHANGED`, người dùng chọn giữ nguyên số tiền cọc; thu thêm / trả bớt khi sửa đơn chờ E-5.

## 9. Bảng đối chiếu Task Notion v2 ↔ hành trình ↔ contract

| Mã | Phần | Bước hành trình | Mục contract |
|---|---|---|---|
| P0-1 | BE | nền dữ liệu | §6 (migration gốc) |
| P0-2 | BE | toàn flow | §0, §2 trạng thái, §5 trạng thái |
| P0-3 | BE | bảng phân quyền | §6 |
| P0-4 | BE | khung module | – |
| P0-5 | BE | GĐ1–4, 6; GĐ2–3A | §1 |
| P0-6 | BE/FE/Docs | toàn flow | cả file |
| P0-7 | FE | menu | – |
| P0-8 | BE | GĐ1–1, 4, 6, 7 | §6 Schema |
| A-1 | BE | GĐ1–1→7, 3; GĐ2 | §2 `assertTransition` |
| A-2 | BE | GĐ1–1; GĐ2–3B | §2 `POST /orders`, `CreateOrderDto`, tiền cọc |
| A-3 | BE | GĐ1–2 (Phase 2) | §2 `POST /orders/:id/confirm` |
| A-4 | BE | GĐ1–1, 2 | §2 `PUT …/customization` |
| A-5 | BE | nhánh hủy GĐ1 | §2 `POST /orders/:id/cancel`, §8 |
| A-8 | BE | GĐ1–1→6, 3 | §2 `PATCH /orders/:id`, `/assignee`, `/priority` |
| A-9 | BE | GĐ1–3, 7; GĐ2 | §2 `GET /orders`, `GET /orders/:id` |
| A-10 | BE | GĐ1–7, 8 | §2 `confirm-remittance`, §4 kết quả `deliver` |
| B-1 | BE/FE | GĐ1–4 | §3 phiếu nhập NCC / xưởng |
| B-2 | BE | GĐ1–3 | §2 `StockCheck`, §3 cách tính |
| B-3 | BE | GĐ1–3, 4 | §3 cảnh báo thiếu hàng |
| B-4 | BE | GĐ1–4 | §3 `GET /production-list` |
| B-5 | BE | GĐ1–4 | §3 `receive`, `history`, phiếu nhập |
| B-6 | FE | GĐ1–4 | §3 `GET /production-list`, `history` |
| B-7 | FE | GĐ1–4 | §3 `receive`, phiếu nhập |
| C-1 | BE | GĐ1–5 | §2 `POST /orders/:id/pack` |
| C-2 | BE | GĐ1–6 | §4 `POST /shipments`, §2 `POST /orders/:id/ship` |
| C-3 | BE | GĐ1–6, 7 | §4 `GET /shipments*`, `events`, `fail` |
| C-4 | BE | GĐ1–6b (Phase 2) | §4 webhook |
| C-5 | BE | GĐ1–6a, 7 | §4 `mine`, `deliver` |
| C-6 | FE | GĐ1–5 | §2 `pack` |
| C-7 | FE | GĐ1–6a, 7 | §4 `mine`, `deliver` |
| C-8 | BE | GĐ1–6a | §4 `driverId` trong `POST /shipments`, `PATCH /shipments/:id/driver` |
| C-9 | FE | GĐ1–6 | §4, §2 `ship` |
| D-1 | FE | GĐ1–1→8; GĐ2 | §2 `GET /orders` |
| D-2 | FE | GĐ1–1; GĐ2–3B | §2 `POST /orders`, customization |
| D-3 | FE | GĐ1–2, 3, 7 | §2 `GET /orders/:id`, `confirm` |
| D-4 | FE | GĐ2–3B; GĐ1–4 | §3 hàng hỏng |
| D-5 | BE | GĐ2–1→3 | §5 |
| D-6 | FE | GĐ2–1, 2 | §5 |
| D-7 | FE | GĐ1–3 | §2 `PATCH /orders/:id`, `/assignee`, `/priority` |
| D-8 | FE | GĐ1–2 (Phase 2) | §2 customization |
| D-9 | FE | GĐ1–7 | §2 `confirm-remittance` |
| D-10 | BE | GĐ2–3B | §5 `replacement-order` |
| D-11 | FE | GĐ2–3B | §5 `replacement-order` |
| E-1 | BE | GĐ1–1 Shopee (Phase 2) | – |
| E-2 | BE | GĐ1–1 Shopee (Phase 2) | §2 `PENDING_CONFIRMATION` |
| E-3 | BE | hủy đơn Shopee (Phase 2) | – |
| E-4 | FE | GĐ1–1, 3 Shopee (Phase 2) | – |
| E-5 | BE | GĐ1–1, 7 | §2 tiền cọc, legacy; §4 `Payment` khi `deliver` |
| E-6 | FE | GĐ1–1, 7 | §2 `OrderDetail.deposit/collection`, legacy |
| E-7 | BE/FE | báo cáo | – |
| E-8 | BE | GĐ1–6b, 7 Shopee (Phase 2) | §4 webhook |
| E-9 | BE | GĐ2–1 Shopee (Phase 2) | §5 ghi chú |
| F-1 | BE | GĐ1–1→8; GĐ2 | cả file |
| F-2 | Docs | – | – |
| F-3 | BE/FE | theo track | cả file |
