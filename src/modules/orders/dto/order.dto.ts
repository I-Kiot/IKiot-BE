import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  DEPOSIT_METHODS,
  PAYMENT_METHODS,
} from '../../../common/constants/payment-method';
import {
  OFFLINE_PAYMENT_METHODS,
  ORDER_STATUSES,
  SETTABLE_ORDER_STATUSES,
} from '../order.constants';

/** Serial quét ở quầy cho một thành phần (SKU lá) của combo. */
export class PosComponentSerialsDto {
  @IsUUID()
  productItemId: string;

  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  serials: string[];
}

export class OrderItemDto {
  @IsUUID()
  productItemId: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1, { message: 'Số lượng phải từ 1 trở lên' })
  quantity: number;

  /** Giá thoả thuận với khách, bỏ trống thì lấy giá bán lẻ. Không dùng chung với khuyến mãi. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'Đơn giá không được âm' })
  unitPrice?: number;

  /** Giảm tay trên dòng, bị bỏ qua khi đơn có khuyến mãi. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'Số tiền giảm không được âm' })
  discountAmount?: number;

  /** Serial quét cho dòng SKU theo dõi từng chiếc; không bắt buộc, chiếc chưa quét hệ thống tự gán. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  serials?: string[];

  /** Dòng COMBO: serial quét cho từng thành phần theo dõi từng chiếc; không bắt buộc. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PosComponentSerialsDto)
  componentSerials?: PosComponentSerialsDto[];
}

/** Khuyến mãi được chọn, chỉ gửi id. */
export class AppliedPromotionDto {
  @IsUUID()
  promotionId: string;
}

/** Body bán tại quầy; tổng tiền do server tính. */
export class CreatePosOrderDto {
  @IsUUID()
  branchId: string;

  /** Bỏ trống = khách vãng lai, tạo một lần cho mỗi tenant khi dùng lần đầu. */
  @IsOptional()
  @IsUUID()
  customerId?: string;

  /** Nhân viên bán hàng (ai được tính doanh số), bỏ trống là người thu ngân. Xem `order-seller.ts`. */
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @IsIn(PAYMENT_METHODS, {
    message: `paymentMethod phải là ${PAYMENT_METHODS.join(', ')}`,
  })
  paymentMethod: string;

  @IsArray()
  @ArrayNotEmpty({ message: 'Đơn hàng phải có ít nhất một mặt hàng' })
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  customerPay?: number;

  @IsOptional()
  @IsString()
  note?: string;

  /** Loại giảm giá cả đơn; PROMOTION do server tự đặt. */
  @IsOptional()
  @IsIn(['ORDER'], {
    message:
      'discountType chỉ nhận ORDER - giảm giá khuyến mãi do máy chủ tự tính từ appliedPromotions',
  })
  discountType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'Giá trị giảm không được âm' })
  discountValue?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AppliedPromotionDto)
  appliedPromotions?: AppliedPromotionDto[];
}

/** Gợi ý serial ở quầy: chiếc bán được tại chi nhánh, lọc theo SKU và chữ đang gõ. */
export class PosSerialQueryDto {
  @IsUUID()
  branchId: string;

  @IsOptional()
  @IsUUID()
  productItemId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

/** Tra một serial ở quầy. */
export class PosSerialLookupQueryDto {
  @IsUUID()
  branchId: string;
}

export class QueryOrderDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: string;

  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  search?: string;

  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @IsOptional()
  @IsDateString()
  toDate?: string;
}

export class UpdateOrderStatusDto {
  @IsIn(SETTABLE_ORDER_STATUSES, {
    message: `status phải là ${SETTABLE_ORDER_STATUSES.join(', ')}`,
  })
  status: string;
}

/** Huỷ đơn quầy đang chờ QR (`POST /orders/pos/:id/cancel`). Không có lý do thì dùng câu mặc định. */
export class CancelPosSaleDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  /** Phần tiền đã trả hoàn cho khách (0 = shop giữ hết). */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'Số tiền hoàn không được âm' })
  refundAmount?: number;

  /** Hình thức hoàn tiền. Bỏ trống = theo cách đã thu. */
  @IsOptional()
  @IsIn(DEPOSIT_METHODS, {
    message: `refundMethod phải là ${DEPOSIT_METHODS.join(', ')}`,
  })
  refundMethod?: string;
}

/** Chốt đơn SePay mà khách đã trả bằng cách khác. */
export class PayOfflineOrderDto {
  @IsOptional()
  @IsIn(OFFLINE_PAYMENT_METHODS, {
    message: `paymentMethod phải là ${OFFLINE_PAYMENT_METHODS.join(', ')}`,
  })
  paymentMethod?: string = 'CASH';

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'Số tiền khách đưa không được âm' })
  customerPay?: number;

  @IsOptional()
  @IsString()
  note?: string;
}
