import { createHmac, timingSafeEqual } from 'crypto';
import { accessTokenSecret } from '../../common/config/env';

/**
 * Link xem hoá đơn điện tử không cần đăng nhập: `<invoiceId>.<chữ ký>`.
 * Chữ ký là HMAC của id với khoá bí mật của server, nên không cần thêm cột nào mà vẫn không đoán được
 * link của hoá đơn khác. Tiền tố `invoice-view:` giữ chữ ký này không dùng lẫn được với token khác ký cùng khoá.
 */
const SIGNATURE_LENGTH = 22;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function signature(invoiceId: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`invoice-view:${invoiceId}`)
    .digest('base64url')
    .slice(0, SIGNATURE_LENGTH);
}

export function invoiceViewToken(
  invoiceId: string,
  secret: string = accessTokenSecret(),
): string {
  return `${invoiceId}.${signature(invoiceId, secret)}`;
}

/** Id hoá đơn nếu token đúng chữ ký, ngược lại `null` (token hỏng, bị sửa hay ký bằng khoá khác). */
export function readInvoiceViewToken(
  token: string,
  secret: string = accessTokenSecret(),
): string | null {
  const dot = token.lastIndexOf('.');
  if (dot < 0) return null;
  const invoiceId = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  if (!UUID.test(invoiceId)) return null;
  const expected = Buffer.from(signature(invoiceId, secret));
  if (given.length !== expected.length) return null;
  return timingSafeEqual(given, expected) ? invoiceId : null;
}

/**
 * Địa chỉ trang xem hoá đơn trên FE; `null` khi chưa đặt `FRONTEND_URL` (khi đó không có link để gửi).
 * `FRONTEND_URL` có thể liệt kê nhiều origin, lấy cái đầu.
 */
export function invoiceViewUrl(invoiceId: string): string | null {
  const base = process.env.FRONTEND_URL?.split(',')[0]
    ?.trim()
    .replace(/\/+$/, '');
  if (!base) return null;
  return `${base}/invoice/${invoiceViewToken(invoiceId)}`;
}
