/** Loại vị trí kho; thêm loại cần migration tạo lại CHECK `storage_nodes_type_check`. */
export const StorageNodeType = {
  AREA: 'AREA',
  AISLE: 'AISLE',
  RACK: 'RACK',
  LEVEL: 'LEVEL',
  BIN: 'BIN',
  FLOOR_ZONE: 'FLOOR_ZONE',
  DISPLAY_ZONE: 'DISPLAY_ZONE',
} as const;
export type StorageNodeType =
  (typeof StorageNodeType)[keyof typeof StorageNodeType];

/** Loại vị trí chứa hàng được (chiếc / hàng đặt chỉ gắn vào các loại này). */
export const STOCK_HOLDING_TYPES: readonly StorageNodeType[] = [
  StorageNodeType.BIN,
  StorageNodeType.FLOOR_ZONE,
  StorageNodeType.DISPLAY_ZONE,
];

/** Kiểu kệ của mẫu kệ; đổi giá trị cần migration tạo lại CHECK `rack_templates_rack_type_check`. */
export const RackType = {
  SELECTIVE_PALLET: 'SELECTIVE_PALLET',
  SHELVING: 'SHELVING',
  CANTILEVER: 'CANTILEVER',
} as const;
export type RackType = (typeof RackType)[keyof typeof RackType];
