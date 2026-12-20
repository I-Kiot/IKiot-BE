import type { NotificationContent } from '../notification-content.type';
import { OrderReturnReason } from '../../../common/constants/return-status';

/** Nội dung thông báo của luồng hoàn hàng. */
export const OrderReturnNotificationTemplates = {
  /** Báo có đơn hoàn mới; lời nhắn khác nhau giữa khách trả hàng và giao thất bại. */
  created: (args: {
    reason: string;
    returnCode: string;
    orderCode: string;
  }): NotificationContent => {
    const type = 'ORDER_RETURN_CREATED';
    // Trang Hoàn hàng lọc sẵn theo mã nhờ `?search=`.
    const link = `/order-returns?search=${encodeURIComponent(args.returnCode)}`;

    if (args.reason === OrderReturnReason.DELIVERY_FAILED) {
      return {
        type,
        title: 'Hoàn hàng do giao thất bại',
        description: `Đơn ${args.orderCode} giao thất bại, đã tạo đơn hoàn ${args.returnCode}.`,
        link,
      };
    }
    return {
      type,
      title: 'Đơn hoàn hàng mới',
      description: `Đơn hoàn ${args.returnCode} vừa được tạo cho đơn ${args.orderCode}.`,
      link,
    };
  },
};
