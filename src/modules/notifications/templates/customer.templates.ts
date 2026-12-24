import type { NotificationContent } from '../notification-content.type';

const vnd = (amount: number) => `${amount.toLocaleString('vi-VN')} VNĐ`;

export const CustomerNotificationTemplates = {
  /** Thu nợ khách: báo chủ shop khi người khác thu. */
  debtCollected: (
    customerName: string,
    amount: number,
    remainingDebt: number,
  ): NotificationContent => ({
    type: 'SYSTEM',
    title: 'Thu công nợ khách hàng',
    description: `Đã thu của khách ${customerName} ${vnd(amount)}. Còn nợ ${vnd(remainingDebt)}.`,
    link: '/customers',
  }),
};
