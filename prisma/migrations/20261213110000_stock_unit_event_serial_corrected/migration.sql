-- Thêm loại sự kiện SERIAL_CORRECTED (sửa serial hãng nhập sai): tạo lại CHECK của stock_unit_events.type.
ALTER TABLE "stock_unit_events" DROP CONSTRAINT "stock_unit_events_type_check";
ALTER TABLE "stock_unit_events" ADD CONSTRAINT "stock_unit_events_type_check" CHECK ("type" IN (
  'RECEIVE','OPENING','PUTAWAY','MOVE_BIN','TRANSFER_OUT','TRANSFER_IN','TRANSFER_CANCELLED','TRANSFER_LOSS',
  'PACK','UNPACK','SHIP','SALE_REVERSAL','RETURN','MARK_DAMAGED','REPAIR','WRITE_OFF','COUNT_FOUND','COUNT_MISSING',
  'SERIAL_CORRECTED'));
