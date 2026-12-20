import type { NotificationContent } from '../notification-content.type';

const link = (requestId: string) => `/stock-movements/${requestId}`;

/** Tiêu đề và nội dung báo phiếu mới, theo loại phiếu: người đọc cần biết phải làm gì tiếp. */
const CREATED_TEXT: Record<string, { title: string; description: string }> = {
  IMPORT: {
    title: 'Phiếu nhập hàng mới',
    description: 'Có phiếu nhập hàng mới, chờ bạn nhận hàng khi hàng đến.',
  },
  EXPORT: {
    title: 'Phiếu chuyển kho mới',
    description: 'Có phiếu chuyển kho mới, chờ bạn chuẩn bị và gửi hàng.',
  },
  RETURN: {
    title: 'Phiếu trả hàng mới',
    description: 'Có phiếu trả hàng mới, chờ bạn xử lý.',
  },
  ADJUST: {
    title: 'Phiếu kiểm kê mới',
    description: 'Có phiếu kiểm kê mới, chờ bạn duyệt.',
  },
};

/** Dùng khi gặp loại phiếu chưa khai báo ở trên. */
const CREATED_FALLBACK_TEXT = {
  title: 'Phiếu kho mới',
  description: 'Có phiếu kho mới, chờ bạn xử lý.',
};

export const StockMovementNotificationTemplates = {
  created: (requestId: string, movementType: string): NotificationContent => {
    const text = CREATED_TEXT[movementType] ?? CREATED_FALLBACK_TEXT;
    return {
      type: 'STOCK_MOVEMENT_CREATED',
      title: text.title,
      description: text.description,
      link: link(requestId),
    };
  },

  /** Do bên nhận gửi: bên nguồn đang được yêu cầu hàng, không phải được báo về một chuyến đã thống nhất. */
  requested: (requestId: string): NotificationContent => ({
    type: 'STOCK_MOVEMENT_REQUESTED',
    title: 'Yêu cầu nhận hàng mới',
    description:
      'Một chi nhánh vừa tạo yêu cầu xin chuyển hàng từ kho/chi nhánh của bạn, chờ bạn chuẩn bị.',
    link: link(requestId),
  }),

  inTransit: (requestId: string): NotificationContent => ({
    type: 'STOCK_MOVEMENT_IN_TRANSIT',
    title: 'Hàng đang được chuyển tới',
    description:
      'Một phiếu chuyển kho vừa được gửi đi, chờ bạn xác nhận nhận hàng.',
    link: link(requestId),
  }),

  received: (requestId: string): NotificationContent => ({
    type: 'STOCK_MOVEMENT_RECEIVED',
    title: 'Phiếu chuyển kho đã được nhận',
    description:
      'Bên nhận đã xác nhận nhận hàng cho một phiếu liên quan đến bạn.',
    link: link(requestId),
  }),

  cancelled: (requestId: string): NotificationContent => ({
    type: 'STOCK_MOVEMENT_CANCELLED',
    title: 'Phiếu chuyển kho đã bị hủy',
    description: 'Một phiếu chuyển kho liên quan đến bạn đã bị hủy.',
    link: link(requestId),
  }),
};
