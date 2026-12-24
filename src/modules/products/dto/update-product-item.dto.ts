import { OmitType, PartialType } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';
import { CreateProductItemDto } from './product-item.dto';

/** Body sửa phiên bản; NCC và loại sửa ở chỗ khác. */
export class UpdateProductItemDto extends PartialType(
  OmitType(CreateProductItemDto, ['supplierIds', 'itemType'] as const),
) {
  /** `updatedAt` của phiên bản lúc client mở; khác bản hiện tại thì 409 `PRODUCT_EDIT_STALE`. Không gửi = không kiểm. */
  @IsOptional()
  @IsISO8601({ strict: false }, { message: 'expectedUpdatedAt không hợp lệ' })
  expectedUpdatedAt?: string;
}
