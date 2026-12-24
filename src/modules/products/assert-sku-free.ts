import { ConflictException } from '@nestjs/common';
import { ErrorCode } from '../../common/errors/error-codes';
import type { Prisma } from '../../../generated/prisma/client';

/**
 * SKU do người dùng tự đặt cho phiên bản mới: SKU và mã hàng đều là duy nhất trong shop, và SKU mới ghi cả hai cột,
 * nên kiểm tra cả hai để lỗi trả về là 409 có mã rõ ràng thay vì P2002 từ chỉ mục.
 */
export async function assertSkuFree(
  tx: Prisma.TransactionClient,
  tenantId: string,
  code: string,
): Promise<void> {
  const clash = await tx.productItem.findFirst({
    where: {
      tenantId,
      OR: [
        { sku: { equals: code, mode: 'insensitive' } },
        { productCode: { equals: code, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
  });
  if (clash) {
    throw new ConflictException({
      code: ErrorCode.SKU_TAKEN,
      message: `SKU ${code} is already used in this shop`,
    });
  }
}
