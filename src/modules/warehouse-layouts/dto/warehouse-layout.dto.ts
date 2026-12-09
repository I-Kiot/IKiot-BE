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
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RackType } from '../../../common/constants/storage-node';
import { RACK_LIMITS } from '../rack-generator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Mã vị trí: không rỗng, không chứa '#' (dành cho hậu tố khi xoá mềm). */
const CODE_RE = /^[^#]+$/;

/** Các loại vị trí tạo tay được (kệ đi qua route racks, tầng / ô do generator sinh). */
export const MANUAL_NODE_TYPES = [
  'AREA',
  'AISLE',
  'FLOOR_ZONE',
  'DISPLAY_ZONE',
] as const;

export class UpsertLayoutDto {
  @IsNumber()
  @Min(0.5)
  @Max(1000)
  width: number;

  @IsNumber()
  @Min(0.5)
  @Max(1000)
  depth: number;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(100)
  height?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.05)
  @Max(10)
  gridStep?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class ArrangementNodeDto {
  @IsUUID()
  id: string;

  @IsNumber()
  posX: number;

  @IsNumber()
  posY: number;

  @IsOptional()
  @IsNumber()
  rotation?: number;

  /** Không gửi = giữ nguyên cha; null = đưa về gốc mặt bằng. */
  @IsOptional()
  @IsUUID()
  parentId?: string | null;
}

export class SaveArrangementDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => ArrangementNodeDto)
  nodes: ArrangementNodeDto[];
}

export class CreateNodeDto {
  @IsIn(MANUAL_NODE_TYPES)
  type: (typeof MANUAL_NODE_TYPES)[number];

  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @IsString()
  @Transform(trim)
  @IsNotEmpty({ message: 'Mã vị trí là bắt buộc' })
  @MaxLength(64)
  @Matches(CODE_RE, { message: 'Mã vị trí không được chứa ký tự #' })
  code: string;

  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(200)
  name?: string | null;

  @IsNumber()
  posX: number;

  @IsNumber()
  posY: number;

  @IsNumber()
  @Min(0.01)
  width: number;

  @IsNumber()
  @Min(0.01)
  depth: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  height?: number;

  @IsOptional()
  @IsNumber()
  rotation?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number | null;
}

/** Thông số kệ gửi kèm khi tạo kệ / dựng lại kệ. */
export class RackSpecDto {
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

  @IsInt()
  @Min(1)
  @Max(RACK_LIMITS.slotsPerBay)
  slotsPerBay: number;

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

  @IsInt()
  @IsIn([1, 2])
  sides: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  binCapacity?: number | null;
}

export class CreateRackDto {
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @IsString()
  @Transform(trim)
  @IsNotEmpty({ message: 'Mã kệ là bắt buộc' })
  @MaxLength(64)
  @Matches(CODE_RE, { message: 'Mã kệ không được chứa ký tự #' })
  code: string;

  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(200)
  name?: string | null;

  @IsNumber()
  posX: number;

  @IsNumber()
  posY: number;

  @IsOptional()
  @IsNumber()
  rotation?: number;

  @IsOptional()
  @IsUUID()
  templateId?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => RackSpecDto)
  spec?: RackSpecDto;
}

export class SetRackSpecDto {
  @ValidateNested()
  @Type(() => RackSpecDto)
  spec: RackSpecDto;
}

export class SetLevelHeightsDto {
  /** Chiều cao từng tầng, từ dưới lên; đủ số tầng hiện có của kệ. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(RACK_LIMITS.levels)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  @Min(0.01, { each: true })
  levelHeights: number[];
}

export class UpdateNodeDto {
  @IsOptional()
  @IsString()
  @Transform(trim)
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(CODE_RE, { message: 'Mã vị trí không được chứa ký tự #' })
  code?: string;

  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(200)
  name?: string | null;

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';

  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number | null;

  @IsOptional()
  @IsInt()
  pickSequence?: number | null;

  @IsOptional()
  @IsNumber()
  posX?: number;

  @IsOptional()
  @IsNumber()
  posY?: number;

  @IsOptional()
  @IsNumber()
  posZ?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  width?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  depth?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  height?: number;

  @IsOptional()
  @IsNumber()
  rotation?: number;
}
