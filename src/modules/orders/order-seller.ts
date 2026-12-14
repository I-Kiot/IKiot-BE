import { BadRequestException } from '@nestjs/common';
import { SystemRole } from '../../common/constants/system-role';
import { UserStatus } from '../../common/constants/user-status';
import { ErrorCode } from '../../common/errors/error-codes';
import type { Prisma } from '../../../generated/prisma/client';

type UserReader = Pick<Prisma.TransactionClient, 'user'>;

/**
 * Ai được ghi là nhân viên bán hàng của đơn: tài khoản còn hoạt động của shop (chủ shop hoặc nhân viên),
 * không ràng buộc nơi làm việc. Một định nghĩa cho cả danh sách chọn và lần kiểm khi ghi, của đơn tay lẫn quầy.
 */
export function sellerWhere(tenantId: string): Prisma.UserWhereInput {
  return {
    tenantId,
    status: UserStatus.ACTIVE,
    systemRole: { in: [SystemRole.TENANT_OWNER, SystemRole.STAFF] },
  };
}

export async function assertSeller(
  db: UserReader,
  tenantId: string,
  sellerId: string,
): Promise<void> {
  const seller = await db.user.findFirst({
    where: { ...sellerWhere(tenantId), id: sellerId },
    select: { id: true },
  });
  if (!seller) {
    throw new BadRequestException({
      code: ErrorCode.ORDER_SELLER_INVALID,
      message: 'The sales person is not an active account of this shop',
    });
  }
}

/**
 * Danh sách nhân viên bán hàng, chỉ tên: thu ngân không có `users:read` vẫn chọn được người bán,
 * và không lộ hồ sơ nhân sự (cùng lý do với `cash-drawer-sessions/eligible-staff`).
 */
export async function listSellers(db: UserReader, tenantId: string) {
  const rows = await db.user.findMany({
    where: sellerWhere(tenantId),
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
