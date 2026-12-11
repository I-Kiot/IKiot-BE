import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { MOVEMENT_POOLS, MovementPool } from '../inventory-movement';

export const MOVEMENT_GROUP_BY = {
  ITEM: 'ITEM',
  ITEM_LOCATION: 'ITEM_LOCATION',
} as const;
export type MovementGroupBy =
  (typeof MOVEMENT_GROUP_BY)[keyof typeof MOVEMENT_GROUP_BY];

const upper = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  );

const toBool = () =>
  Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  );

/** Bộ lọc của báo cáo Nhập - Xuất - Tồn; bỏ `fromDate` là chế độ "Tồn tại ngày". */
export class InventoryMovementExportQueryDto {
  @IsOptional()
  @IsISO8601({ strict: false }, { message: 'fromDate không hợp lệ' })
  fromDate?: string;

  @IsOptional()
  @IsISO8601({ strict: false }, { message: 'toDate không hợp lệ' })
  toDate?: string;

  @IsOptional()
  @IsString()
  branchId?: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;

  @IsOptional()
  @upper()
  @IsIn(Object.values(MOVEMENT_GROUP_BY), {
    message: `groupBy phải là ${Object.values(MOVEMENT_GROUP_BY).join(' hoặc ')}`,
  })
  groupBy: MovementGroupBy = MOVEMENT_GROUP_BY.ITEM;

  @IsOptional()
  @upper()
  @IsIn(MOVEMENT_POOLS, {
    message: `pool phải là ${MOVEMENT_POOLS.join(' hoặc ')}`,
  })
  pool: MovementPool = MovementPool.SELLABLE;

  /** Tìm theo SKU, mã hàng hoặc tên. */
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  /** Chỉ hàng có phát sinh trong kỳ. */
  @IsOptional()
  @toBool()
  @IsBoolean()
  onlyMoving?: boolean;
}

export class InventoryMovementQueryDto extends InventoryMovementExportQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit: number = 50;
}
