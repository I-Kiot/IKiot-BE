import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/** Serial đã quét cho một dòng đơn lúc đóng gói. */
export class PackUnitsDto {
  @IsString()
  orderItemId!: string;

  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  serials!: string[];
}

export class PackOrderDto {
  /** Ghi chú lúc đóng gói (vd. "thùng 2 móp góc"), lưu vào `Fulfillment.exceptionNote`. */
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Ghi chú tối đa 500 ký tự' })
  note?: string;

  /** Serial đã quét theo dòng đơn (SKU theo dõi từng chiếc); thiếu thì hệ thống tự chọn. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PackUnitsDto)
  units?: PackUnitsDto[];
}
