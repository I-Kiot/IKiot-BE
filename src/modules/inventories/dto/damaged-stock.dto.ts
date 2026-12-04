import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

/** Đánh dấu hỏng / sửa xong / huỷ hàng hỏng trên một dòng tồn (2026-11-26). */
export class DamagedStockDto {
  @Type(() => Number)
  @IsInt({ message: 'quantity phải là số nguyên' })
  @Min(1, { message: 'quantity phải lớn hơn 0' })
  quantity: number;

  /** Chiếc may riêng cho dòng đơn này; bỏ trống là hàng dùng chung. */
  @IsOptional()
  @IsUUID()
  orderItemId?: string;

  /** Lý do (trầy, rách đệm, thanh lý...). Ghi vào sổ kho. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  /** Serial từng chiếc (SKU SERIAL); có gửi thì quantity phải bằng số serial, bỏ trống thì hệ thống tự chọn. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serials?: string[];
}
