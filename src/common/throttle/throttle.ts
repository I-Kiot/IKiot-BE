import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { AuthUser } from '../types/auth-user.type';
import { ErrorCode } from '../errors/error-codes';

/** Cửa sổ đếm mặc định: 1 phút. */
export const THROTTLE_TTL_MS = 60_000;

/** Mức chung cho mọi route: rộng để quầy, nhập Excel, app shipper và màn QR (gọi lại 15 giây) không bị chặn. */
export const DEFAULT_LIMIT = 600;

/** Mức riêng theo route, số lần mỗi phút; đặt bằng @Throttle(limitPerMinute(...)). */
export const ROUTE_LIMITS = {
  /** Đăng nhập, xác minh OTP: chống dò mật khẩu / mã. */
  login: 10,
  /** Gửi OTP, đăng ký, quên mật khẩu: chống spam email. */
  sendOtp: 5,
  /** Kiểm tra SĐT / email đã dùng: chống dò tài khoản. */
  lookup: 20,
  /** Đổi refresh token. */
  refresh: 30,
  /** Trợ lý AI: mỗi lần gọi tốn chi phí Gemini. */
  aiChat: 20,
  /** Upload ảnh. */
  upload: 60,
  /** Route thử Sentry công khai. */
  debug: 3,
} as const;

/** Tham số @Throttle cho N lần mỗi phút. */
export function limitPerMinute(limit: number) {
  return { default: { limit, ttl: THROTTLE_TTL_MS } };
}

/** Đếm theo user khi đã đăng nhập (nhân viên dùng chung IP cửa hàng không chặn lẫn nhau), chưa đăng nhập thì theo IP. */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as AuthUser | undefined;
    if (user?.userId) return Promise.resolve(`u:${user.userId}`);
    const ips = req.ips as string[] | undefined;
    const ip = (ips && ips.length > 0 ? ips[0] : (req.ip as string)) ?? '';
    return Promise.resolve(`ip:${ip}`);
  }

  /** Trả 429 có `code` ổn định để client hiện câu báo riêng. */
  protected throwThrottlingException(): Promise<void> {
    throw new HttpException(
      {
        code: ErrorCode.TOO_MANY_REQUESTS,
        message: 'Too many requests, please try again in a minute',
        error: 'Too Many Requests',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
