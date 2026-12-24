import { BadRequestException } from '@nestjs/common';
import { SystemRole } from '../../common/constants/system-role';
import { UserStatus } from '../../common/constants/user-status';
import { ErrorCode } from '../../common/errors/error-codes';
import type { Prisma } from '../../../generated/prisma/client';

type UserReader = Pick<Prisma.TransactionClient, 'user'>;

/**
 * Ai được ghi là nhân viên bán hàng của đơn: chủ shop, hoặc nhân viên đang làm tại nơi bán; tài khoản còn hoạt động.
 * Một định nghĩa cho cả danh sách chọn và lần kiểm khi ghi, của đơn tay, đơn nhập Excel lẫn quầy.
 */
export function sellerWhere(
  tenantId: string,
  placeId: string,
): Prisma.UserWhereInput {
  return {
    tenantId,
    status: UserStatus.ACTIVE,
    OR: [
      { systemRole: SystemRole.TENANT_OWNER },
      { systemRole: SystemRole.STAFF, locationId: placeId },
    ],
  };
}

export async function assertSeller(
  db: UserReader,
  tenantId: string,
  sellerId: string,
  placeId: string,
): Promise<void> {
  const seller = await db.user.findFirst({
    where: { ...sellerWhere(tenantId, placeId), id: sellerId },
    select: { id: true },
  });
  if (!seller) {
    throw new BadRequestException({
      code: ErrorCode.ORDER_SELLER_INVALID,
      message:
        'The sales person must be the owner or active staff of the selling place',
    });
  }
}

/**
 * Danh sách nhân viên bán hàng, chỉ tên: thu ngân không có `users:read` vẫn chọn được người bán,
 * và không lộ hồ sơ nhân sự (cùng lý do với `cash-drawer-sessions/eligible-staff`).
 */
export async function listSellers(
  db: UserReader,
  tenantId: string,
  placeId: string,
) {
  const rows = await db.user.findMany({
    where: sellerWhere(tenantId, placeId),
    select: {
      id: true,
      phoneNumber: true,
      systemRole: true,
      profileFirstName: true,
      profileLastName: true,
    },
    orderBy: [{ profileFirstName: 'asc' }, { phoneNumber: 'asc' }],
  });
  // Số điện thoại là nhãn dự phòng cho tài khoản chưa có tên (chủ shop thường vậy).
  return rows.map((row) => ({
    id: row.id,
    systemRole: row.systemRole,
    phoneNumber: row.phoneNumber,
    profile: { firstName: row.profileFirstName, lastName: row.profileLastName },
  }));
}
