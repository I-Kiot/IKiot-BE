import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { CustomerDebtEntryType } from '../../../common/constants/customer-debt';
import { PaymentMethod } from '../../../common/constants/payment-method';

const COLLECT_METHODS: readonly string[] = [
  PaymentMethod.CASH,
  PaymentMethod.BANK_TRANSFER,
];
const ENTRY_TYPES: readonly string[] = Object.values(CustomerDebtEntryType);

/** Body của `POST /customers/:id/debt-payments`. */
export class CollectCustomerDebtDto {
  /** Số tiền thu, đồng nguyên dương. */
  @Type(() => Number)
  @IsInt({ message: 'Số tiền phải là số nguyên đồng' })
  @Min(1, { message: 'Số tiền thu phải từ 1 đồng' })
  amount: number;

  @IsIn(COLLECT_METHODS, {
    message: `method phải là ${COLLECT_METHODS.join(', ')}`,
  })
  method: 'CASH' | 'BANK_TRANSFER';

  /** Thu cho một đơn; bỏ trống thì thu theo thứ tự đơn giao sớm nhất. */
  @IsOptional()
  @IsUUID()
  orderId?: string;

  /** Két nhận tiền mặt; bỏ trống thì tiền mặt vào quỹ chủ. */
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Query của `GET /customers/:id/debt-entries`. */
export class QueryCustomerDebtEntryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(ENTRY_TYPES, { message: `entryType phải là ${ENTRY_TYPES.join(', ')}` })
  entryType?: string;
}
