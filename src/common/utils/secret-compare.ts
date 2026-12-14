import { createHash, timingSafeEqual } from 'crypto';

/** So sánh hai chuỗi bí mật với thời gian không phụ thuộc nội dung; chuỗi rỗng không bao giờ khớp. */
export function secretEquals(received: string, expected: string): boolean {
  if (!received || !expected) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(received), digest(expected));
}
