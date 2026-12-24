import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { SerialSource } from '../../../common/constants/stock-unit';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Query danh sách chiếc; trần limit 500 để in nhãn cả phiếu. */
export class QueryStockUnitsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 20;

  @IsOptional()
  @IsUUID()
  productItemId?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @IsUUID()
  storageNodeId?: string;

  /** Chiếc nhận / chuyển trên phiếu kho này. */
  @IsOptional()
  @IsUUID()
  movementId?: string;

  /** Danh sách trạng thái, cách nhau bởi dấu phẩy. */
  @IsOptional()
  @IsString()
  @Transform(trim)
  status?: string;

  /** Lọc theo nguồn mã: MANUFACTURER = có serial thật của hãng (dùng cho bảo hành). */
  @IsOptional()
  @IsIn(Object.values(SerialSource))
  serialSource?: SerialSource;

  /** Tìm theo mã chiếc (gồm cả serial hãng, vì đó cũng là mã chiếc). */
  @IsOptional()
  @IsString()
  @Transform(trim)
  q?: string;

  /** true: chỉ chiếc IN_STOCK chưa cất vào ô nào. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean()
  unplaced?: boolean;
}
