import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  FINANCIAL_GRANULARITIES,
  type FinancialGranularity,
} from '../financial-statement';

/** Báo cáo tài chính nhiều kỳ: `periods` kỳ liên tiếp kết thúc ở `endPeriod` (mặc định kỳ hiện tại). */
export class FinancialStatementQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(FINANCIAL_GRANULARITIES, {
    message: `granularity phải là ${FINANCIAL_GRANULARITIES.join(', ')}`,
  })
  granularity?: FinancialGranularity;

  /** Số cột; mặc định 6 tháng / 4 quý / 3 năm, trần 24 / 12 / 5 (kiểm trong service vì tuỳ `granularity`). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  periods?: number;

  /** Kỳ cuối cùng (cột phải nhất): `2026-12`, `2026-Q4` hoặc `2026`, đúng dạng của `granularity`. */
  @IsOptional()
  @Matches(/^\d{4}(-(0[1-9]|1[0-2]|Q[1-4]))?$/, {
    message: 'endPeriod phải có dạng YYYY-MM, YYYY-Qn hoặc YYYY',
  })
  endPeriod?: string;

  /** Người gắn chi nhánh luôn bị khoá về chi nhánh của mình. */
  @IsOptional()
  @IsString()
  branchId?: string;
}
