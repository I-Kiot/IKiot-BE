import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/** Khai báo SKU để ở một ô: số lượng không bắt buộc (null = không ghi), isDefault = ô mặc định của SKU. */
export class UpsertPlacementDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  quantity?: number | null;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

/** Từ khoá tìm trong sơ đồ: serial, SKU, mã hàng hoặc tên. */
export class SearchLayoutDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  q!: string;
}
