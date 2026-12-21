import { addDays, getBillingDays } from './subscription.constants';
import { SubscriptionStatus } from './subscription-status';

export interface PaidTerm {
  /** Ngày bắt đầu kỳ của gói sau khi trả tiền (giữ nguyên khi gia hạn nối tiếp). */
  startDate: Date;
  /** Ngày bắt đầu của phần vừa mua: hôm trả tiền, hoặc `endDate` cũ khi nối tiếp. */
  periodStart: Date;
  endDate: Date;
  /** true khi phần vừa mua được cộng vào sau `endDate` cũ. */
  extended: boolean;
}

/**
 * Kỳ mới của gói sau khi một hoá đơn được trả.
 *
 * Gia hạn đúng gói đang dùng khi gói còn hạn thì cộng nối vào `endDate` cũ:
 * trước đây mọi lần trả tiền đều tính lại từ hôm trả, nên shop gia hạn sớm
 * mất những ngày còn lại. Đổi sang gói khác (nâng cấp, hay từ dùng thử) vẫn
 * bắt đầu từ hôm trả, vì ngày còn lại của gói cũ có giá khác và không quy đổi.
 */
export function paidTermFor(
  subscription: {
    planId: string | null;
    status: string;
    startDate: Date;
    endDate: Date;
  },
  plan: { id: string; billingCycle: string | null },
  paidAt: Date,
): PaidTerm {
  const days = getBillingDays(plan.billingCycle);
  const stillRunning =
    subscription.planId === plan.id &&
    subscription.status === SubscriptionStatus.ACTIVE &&
    subscription.endDate.getTime() > paidAt.getTime();

  if (stillRunning) {
    return {
      startDate: subscription.startDate,
      periodStart: subscription.endDate,
      endDate: addDays(subscription.endDate, days),
      extended: true,
    };
  }
  return {
    startDate: paidAt,
    periodStart: paidAt,
    endDate: addDays(paidAt, days),
    extended: false,
  };
}
