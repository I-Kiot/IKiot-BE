import { StockMovementNotificationTemplates } from './stock-movement.templates';

describe('StockMovementNotificationTemplates.created', () => {
  it.each([
    [
      'IMPORT',
      'Phiếu nhập hàng mới',
      'Có phiếu nhập hàng mới, chờ bạn nhận hàng khi hàng đến.',
    ],
    [
      'EXPORT',
      'Phiếu chuyển kho mới',
      'Có phiếu chuyển kho mới, chờ bạn chuẩn bị và gửi hàng.',
    ],
    ['RETURN', 'Phiếu trả hàng mới', 'Có phiếu trả hàng mới, chờ bạn xử lý.'],
    ['ADJUST', 'Phiếu kiểm kê mới', 'Có phiếu kiểm kê mới, chờ bạn duyệt.'],
    // Loại chưa khai báo thì dùng câu chung, không lộ mã.
    ['SOMETHING_ELSE', 'Phiếu kho mới', 'Có phiếu kho mới, chờ bạn xử lý.'],
  ])('words a new %s request in Vietnamese', (type, title, description) => {
    const content = StockMovementNotificationTemplates.created('req-1', type);

    expect(content).toMatchObject({ title, description });
  });
});
