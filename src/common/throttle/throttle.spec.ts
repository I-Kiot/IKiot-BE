import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from '../errors/error-codes';
import { AppThrottlerGuard, limitPerMinute, THROTTLE_TTL_MS } from './throttle';

// Truy cập hai hàm protected để kiểm trực tiếp, không cần dựng cả Nest.
type Exposed = {
  getTracker(req: Record<string, unknown>): Promise<string>;
  throwThrottlingException(): Promise<void>;
};
const guard = Object.create(AppThrottlerGuard.prototype) as Exposed;

describe('AppThrottlerGuard', () => {
  it('counts a signed-in user by user id, so staff sharing a shop IP do not block each other', async () => {
    await expect(
      guard.getTracker({ user: { userId: 'U1' }, ip: '1.2.3.4' }),
    ).resolves.toBe('u:U1');
  });

  it('counts an anonymous caller by the client IP behind the proxy, else the socket IP', async () => {
    await expect(
      guard.getTracker({ ips: ['9.9.9.9', '10.0.0.1'], ip: '10.0.0.1' }),
    ).resolves.toBe('ip:9.9.9.9');
    await expect(guard.getTracker({ ips: [], ip: '1.2.3.4' })).resolves.toBe(
      'ip:1.2.3.4',
    );
  });

  it('answers 429 with a stable error code', () => {
    try {
      void guard.throwThrottlingException();
      fail('expected a throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const http = error as HttpException;
      expect(http.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(http.getResponse()).toMatchObject({
        code: ErrorCode.TOO_MANY_REQUESTS,
      });
    }
  });
});

describe('limitPerMinute', () => {
  it('builds a one-minute window for the default throttler', () => {
    expect(limitPerMinute(5)).toEqual({
      default: { limit: 5, ttl: THROTTLE_TTL_MS },
    });
  });
});
