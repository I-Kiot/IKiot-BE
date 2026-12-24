import { IsIn, IsISO8601, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { PriceChangeField } from '../../../common/constants/price-change';

const FIELDS: readonly string[] = Object.values(PriceChangeField);

/** Query của `GET /products/items/:itemId/price-history`. */
export class QueryPriceHistoryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(FIELDS, { message: `field phải là ${FIELDS.join(', ')}` })
  field?: string;

  /** Khoảng ngày đổi giá; `YYYY-MM-DD` là cả ngày theo giờ Việt Nam, như các báo cáo (`parseBoundary`). */
  @IsOptional()
  @IsISO8601({ strict: false }, { message: 'fromDate không hợp lệ' })
  fromDate?: string;

  @IsOptional()
  @IsISO8601({ strict: false }, { message: 'toDate không hợp lệ' })
  toDate?: string;
}
