import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { SerialSource } from '../../common/constants/stock-unit';
import { ErrorCode } from '../../common/errors/error-codes';

/** Mã chiếc: `<tiền tố>-U<stt>`, không đệm số. */
export function formatSerial(prefix: string, seq: number): string {
  return `${prefix}-U${seq}`;
}

/** Tiền tố mã chiếc: SKU, trống thì dùng mã hàng. */
export function serialPrefix(
  sku: string | null | undefined,
  productCode: string,
): string {
  const trimmed = sku?.trim();
  return trimmed ? trimmed : productCode;
}

export interface AllocatedSerial {
  unitNo: number;
  serialCode: string;
  serialSource: SerialSource;
}

/** Độ dài tối đa của serial hãng (khớp ô in QR và nhãn). */
export const MANUFACTURER_SERIAL_MAX_LENGTH = 64;

/** Serial hãng nhập tay hoặc quét hay dính khoảng trắng và xuống dòng; bỏ hết, giữ nguyên hoa/thường. */
export function normalizeSerial(raw: string): string {
  return raw.replace(/\s+/g, '');
}

/**
 * Chuẩn hoá danh sách serial hãng của một dòng: bỏ mục trống (dán danh sách hay dư dòng), cắt khoảng trắng,
 * chặn mã quá dài và mã lặp trong danh sách (không phân biệt hoa/thường). Trả về danh sách đã chuẩn hoá.
 */
export function parseManufacturerSerials(
  raw: readonly string[] | undefined,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const entry of raw ?? []) {
    const serial = normalizeSerial(entry);
    if (serial === '') continue;
    if (serial.length > MANUFACTURER_SERIAL_MAX_LENGTH) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_UNIT_SERIAL_INVALID,
        message: `Serial ${serial.slice(0, 20)}… is longer than ${MANUFACTURER_SERIAL_MAX_LENGTH} characters`,
      });
    }
    const key = serial.toLowerCase();
    if (seen.has(key)) duplicates.add(serial);
    seen.add(key);
    out.push(serial);
  }
  if (duplicates.size > 0) {
    throw new BadRequestException({
      code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
      message: `Duplicate serials: ${[...duplicates].join(', ')}`,
      duplicates: [...duplicates],
    });
  }
  return out;
}

/** Chặn serial hãng đã có trên chiếc khác trong shop (không phân biệt hoa/thường), gồm cả mã tự sinh. */
export async function assertSerialsFree(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  tenantId: string,
  serials: readonly string[],
): Promise<void> {
  if (serials.length === 0) return;
  const lowered = serials.map((s) => s.toLowerCase());
  const taken = await tx.$queryRaw<{ serial_code: string }[]>`
    SELECT serial_code FROM stock_units
    WHERE tenant_id = ${tenantId} AND lower(serial_code) = ANY(${lowered}::text[])`;
  if (taken.length > 0) {
    const codes = taken.map((r) => r.serial_code);
    throw new ConflictException({
      code: ErrorCode.STOCK_UNIT_SERIAL_TAKEN,
      message: `Serial already in use: ${codes.join(', ')}`,
      serials: codes,
    });
  }
}

type SerialCounterRow = {
  unit_seq: number;
  sku: string | null;
  product_code: string;
};

/**
 * Cấp n số thứ tự liên tiếp cho SKU bằng một câu UPDATE nguyên tử, trả về unitNo và mã tương ứng.
 * `given` là serial hãng đã chuẩn hoá cho các chiếc đầu; các chiếc còn lại dùng mã tự sinh. Mọi chiếc đều
 * nhận unitNo, nên thứ tự và `@@unique([productItemId, unitNo])` không đổi dù mã là của hãng.
 */
export async function allocateSerials(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  productItemId: string,
  n: number,
  given: readonly string[] = [],
): Promise<AllocatedSerial[]> {
  if (!Number.isInteger(n) || n <= 0) return [];
  const rows = await tx.$queryRaw<SerialCounterRow[]>`
    UPDATE product_items
    SET unit_seq = unit_seq + ${n}
    WHERE id = ${productItemId}
    RETURNING unit_seq, sku, product_code`;
  const row = rows[0];
  if (!row) {
    throw new Error(`Product item ${productItemId} not found`);
  }
  const prefix = serialPrefix(row.sku, row.product_code);
  const first = row.unit_seq - n + 1;
  return Array.from({ length: n }, (_, i) => {
    const own = given[i];
    return {
      unitNo: first + i,
      serialCode: own ?? formatSerial(prefix, first + i),
      serialSource: own ? SerialSource.MANUFACTURER : SerialSource.GENERATED,
    };
  });
}
