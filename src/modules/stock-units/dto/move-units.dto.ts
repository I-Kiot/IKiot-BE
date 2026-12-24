import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';

/** Trần số chiếc trong một lần cất / chuyển ô. */
export const MAX_MOVE_UNITS = 500;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Cất hàng / chuyển ô: truyền serial hoặc id chiếc, ô đích null = lấy khỏi ô. */
export class MoveUnitsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MOVE_UNITS)
  @IsString({ each: true })
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v))
      : value,
  )
  serials?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MOVE_UNITS)
  @IsUUID('all', { each: true })
  unitIds?: string[];

  /** Ô đích; null = lấy chiếc khỏi ô hiện tại. */
  @ValidateIf((o: MoveUnitsDto) => o.toStorageNodeId !== null)
  @IsUUID()
  toStorageNodeId!: string | null;

  /** Cho phép vượt sức chứa của ô (sau khi người dùng xác nhận). */
  @IsOptional()
  @IsBoolean()
  allowOverCapacity?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(trim)
  note?: string;
}
