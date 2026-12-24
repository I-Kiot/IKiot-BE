/**
 * Khoá lạc quan cho sửa hàng hoá / phiên bản (2026-12-02): client gửi `expectedUpdatedAt` = `updatedAt`
 * của bản nó đang xem; lần ghi chỉ chạy khi dòng chưa đổi kể từ đó, như `OrderEditService` chiếm đơn
 * theo `updatedAt`. Hai người cùng xem thì vẫn xem bình thường; ai lưu sau trên bản cũ thì thua (409
 * `PRODUCT_EDIT_STALE`) thay vì âm thầm đè lên thay đổi của người kia.
 *
 * So theo khoảng một mili-giây chứ không bằng tuyệt đối: cột là `timestamptz(6)` nhưng JSON chỉ mang
 * tới mili-giây, nên dòng được ghi bằng SQL `now()` (có micro-giây) sẽ không bao giờ khớp bằng `=`.
 */
export function unchangedSince(expectedUpdatedAt: string): {
  gte: Date;
  lt: Date;
} {
  const at = new Date(expectedUpdatedAt);
  return { gte: at, lt: new Date(at.getTime() + 1) };
}
