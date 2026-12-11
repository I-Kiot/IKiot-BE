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
import { DEBT_KINDS, type DebtKind } from '../debt-summary';

const toBool = () =>
  Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  );

/** Bộ lọc báo cáo công nợ theo kỳ; bỏ `fromDate` / `toDate` thì lấy 30 ngày gần nhất. */
export class DebtExportQueryDto {
  @IsOptional()
  @IsISO8601({ strict: false }, { message: 'fromDate không hợp lệ' })
  fromDate?: string;

  @IsOptional()
  @IsISO8601({ strict: false }, { message: 'toDate không hợp lệ' })
  toDate?: string;

  /** Chỉ dùng cho báo cáo khách; người gắn chi nhánh luôn bị khoá về chi nhánh của mình. */
  @IsOptional()
  @IsString()
  branchId?: string;

  /** Tìm theo tên, số điện thoại hoặc mã khách. */
  @IsOptional()
  @IsString()
  search?: string;

  /** Bỏ đối tượng mà cả bốn số bằng 0. */
  @IsOptional()
  @toBool()
  @IsBoolean()
  onlyActive?: boolean;

  /** Chỉ dùng ở `export/debts`. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(DEBT_KINDS, { message: `kind phải là ${DEBT_KINDS.join(' hoặc ')}` })
  kind?: DebtKind;
}

export class DebtSummaryQueryDto extends DebtExportQueryDto {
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
