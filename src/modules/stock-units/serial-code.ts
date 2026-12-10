import type { Prisma } from '../../../generated/prisma/client';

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
}

type SerialCounterRow = {
  unit_seq: number;
  sku: string | null;
  product_code: string;
};

/** Cấp n số thứ tự liên tiếp cho SKU bằng một câu UPDATE nguyên tử, trả về unitNo và mã tương ứng. */
export async function allocateSerials(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  productItemId: string,
  n: number,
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
  return Array.from({ length: n }, (_, i) => ({
    unitNo: first + i,
    serialCode: formatSerial(prefix, first + i),
  }));
}
