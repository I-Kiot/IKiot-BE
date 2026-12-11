import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PaymentTerms } from '../../common/constants/customer-debt';
import { WALK_IN_CUSTOMER_CODE } from '../../common/constants/walk-in-customer';
import { ErrorCode } from '../../common/errors/error-codes';
import type { AuthUser } from '../../common/types/auth-user.type';
import { can } from '../../common/utils/permission';

/**
 * Điều kiện để bán nợ: người lập có quyền `orders:sell_on_credit` và khách là khách thật.
 * `customer` null là đơn chưa gắn khách (sẽ rơi vào khách vãng lai); khách có mã `KH_VANGLAI` cũng là vãng lai.
 */
export function assertCanSellOnCredit(
  user: AuthUser,
  customer: { customerCode: string | null } | null,
): void {
  if (!can(user, 'orders', 'sell_on_credit')) {
    throw new ForbiddenException({
      code: ErrorCode.ORDER_CREDIT_DENIED,
      message: 'You are not allowed to sell on credit',
    });
  }
  if (customer === null || customer.customerCode === WALK_IN_CUSTOMER_CODE) {
    throw new BadRequestException({
      code: ErrorCode.ORDER_CREDIT_CUSTOMER_REQUIRED,
      message: 'A credit order needs a real customer, not the walk-in customer',
    });
  }
}

/** Đổi `YYYY-MM-DD` thành Date (ngày hợp lệ) hoặc null; ngày không có thật thì 400. */
export function parseDebtDueDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new BadRequestException({
      code: ErrorCode.VALIDATION_FAILED,
      message: 'debtDueDate is not a valid date',
    });
  return date;
}

/** Hạn trả nợ chỉ lưu cho đơn CREDIT. */
export function debtDueDateFor(
  terms: string,
  value: string | null | undefined,
) {
  return terms === PaymentTerms.CREDIT ? parseDebtDueDate(value) : null;
}
