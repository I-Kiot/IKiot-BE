/** Chế độ theo dõi của SKU; đổi giá trị cần migration tạo lại CHECK `product_items_tracking_mode_check`. */
export const TrackingMode = {
  NONE: 'NONE',
  SERIAL: 'SERIAL',
} as const;
export type TrackingMode = (typeof TrackingMode)[keyof typeof TrackingMode];

/** Trạng thái một chiếc; đổi giá trị cần migration tạo lại CHECK `stock_units_status_check`. */
export const UnitStatus = {
  IN_STOCK: 'IN_STOCK',
  PACKED: 'PACKED',
  IN_TRANSIT: 'IN_TRANSIT',
  SOLD: 'SOLD',
  RETURNED: 'RETURNED',
  WRITTEN_OFF: 'WRITTEN_OFF',
  LOST: 'LOST',
} as const;
export type UnitStatus = (typeof UnitStatus)[keyof typeof UnitStatus];

/** Loại sự kiện của chiếc; thêm loại cần migration tạo lại CHECK `stock_unit_events_type_check`. */
export const UnitEventType = {
  RECEIVE: 'RECEIVE',
  OPENING: 'OPENING',
  PUTAWAY: 'PUTAWAY',
  MOVE_BIN: 'MOVE_BIN',
  TRANSFER_OUT: 'TRANSFER_OUT',
  TRANSFER_IN: 'TRANSFER_IN',
  TRANSFER_CANCELLED: 'TRANSFER_CANCELLED',
  TRANSFER_LOSS: 'TRANSFER_LOSS',
  PACK: 'PACK',
  UNPACK: 'UNPACK',
  SHIP: 'SHIP',
  SALE_REVERSAL: 'SALE_REVERSAL',
  RETURN: 'RETURN',
  MARK_DAMAGED: 'MARK_DAMAGED',
  REPAIR: 'REPAIR',
  WRITE_OFF: 'WRITE_OFF',
  COUNT_FOUND: 'COUNT_FOUND',
  COUNT_MISSING: 'COUNT_MISSING',
  SERIAL_CORRECTED: 'SERIAL_CORRECTED',
} as const;
export type UnitEventType = (typeof UnitEventType)[keyof typeof UnitEventType];

/** Trạng thái còn đang hoạt động: chiếc ở đây thì chưa được tắt theo dõi SKU. */
export const ACTIVE_UNIT_STATUSES: readonly UnitStatus[] = [
  UnitStatus.IN_STOCK,
  UnitStatus.PACKED,
  UnitStatus.IN_TRANSIT,
  UnitStatus.RETURNED,
];

/** Nguồn của `serialCode`: hệ thống tự sinh, hay serial thật của hãng nhập lúc nhận hàng. Đổi giá trị cần migration tạo lại CHECK `stock_units_serial_source_check`. */
export const SerialSource = {
  GENERATED: 'GENERATED',
  MANUFACTURER: 'MANUFACTURER',
} as const;
export type SerialSource = (typeof SerialSource)[keyof typeof SerialSource];
