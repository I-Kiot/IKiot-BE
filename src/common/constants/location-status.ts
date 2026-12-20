/** Vòng đời Branch/Warehouse. DELETED là xoá mềm, chỉ qua route DELETE. */
export const LocationStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  DELETED: 'DELETED',
} as const;

export type LocationStatus =
  (typeof LocationStatus)[keyof typeof LocationStatus];

export const SETTABLE_LOCATION_STATUSES: readonly string[] = [
  LocationStatus.ACTIVE,
  LocationStatus.INACTIVE,
];

export const FILTERABLE_LOCATION_STATUSES: readonly string[] = [
  LocationStatus.ACTIVE,
  LocationStatus.INACTIVE,
  LocationStatus.DELETED,
];

/**
 * Hậu tố gắn vào tên khi xoá mềm. Tên nằm trong chính dòng `locations` nên mọi nơi
 * lấy tên qua quan hệ (đơn, hoá đơn, phiếu giao, phiếu kho, báo cáo, thông báo) tự hiện
 * "(đã xoá)" mà không phải sửa từng chỗ, và hai nơi cùng tên đã xoá vẫn phân biệt được
 * với nơi đang dùng. Khôi phục (đặt lại ACTIVE/INACTIVE) bỏ hậu tố đi.
 */
export const DELETED_LOCATION_SUFFIX = ' (đã xoá)';

export function markDeletedName(name: string): string {
  return name.endsWith(DELETED_LOCATION_SUFFIX)
    ? name
    : `${name}${DELETED_LOCATION_SUFFIX}`;
}

export function unmarkDeletedName(name: string): string {
  return name.endsWith(DELETED_LOCATION_SUFFIX)
    ? name.slice(0, -DELETED_LOCATION_SUFFIX.length)
    : name;
}
