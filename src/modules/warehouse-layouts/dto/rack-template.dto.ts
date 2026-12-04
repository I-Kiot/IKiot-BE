import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { RackType } from '../../../common/constants/storage-node';
import { RACK_LIMITS } from '../rack-generator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateRackTemplateDto {
  @IsString()
  @Transform(trim)
  @IsNotEmpty({ message: 'Tên mẫu kệ là bắt buộc' })
  @MaxLength(100)
  name: string;

  @IsIn(Object.values(RackType))
  rackType: RackType;

  @IsInt()
  @Min(1)
  @Max(RACK_LIMITS.bays)
  bays: number;

  @IsInt()
  @Min(1)
  @Max(RACK_LIMITS.levels)
  levels: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(RACK_LIMITS.slotsPerBay)
  slotsPerBay?: number;

  @IsNumber()
  @Min(0.01)
  bayWidth: number;

  @IsNumber()
  @Min(0.01)
  depth: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(RACK_LIMITS.levels)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  @Min(0.01, { each: true })
  levelHeights: number[];

  @IsOptional()
  @IsInt()
  @IsIn([1, 2])
  sides?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  binCapacity?: number | null;

  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color phải dạng #RRGGBB' })
  color?: string | null;
}

/** PATCH: mọi trường tuỳ chọn; thông số được kiểm lại sau khi gộp với bản cũ. */
export class UpdateRackTemplateDto {
  @IsOptional()
  @IsString()
  @Transform(trim)
  @IsNotEmpty({ message: 'Tên mẫu kệ là bắt buộc' })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(Object.values(RackType))
  rackType?: RackType;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(RACK_LIMITS.bays)
  bays?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(RACK_LIMITS.levels)
  levels?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(RACK_LIMITS.slotsPerBay)
  slotsPerBay?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  bayWidth?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  depth?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(RACK_LIMITS.levels)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  @Min(0.01, { each: true })
  levelHeights?: number[];

  @IsOptional()
  @IsInt()
  @IsIn([1, 2])
  sides?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  binCapacity?: number | null;

  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color phải dạng #RRGGBB' })
  color?: string | null;
}
