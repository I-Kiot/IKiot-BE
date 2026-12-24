import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { UnitEventType, UnitStatus } from '../../common/constants/stock-unit';
import { ErrorCode } from '../../common/errors/error-codes';
import type {
  InventoryService,
  LotTrace,
} from '../inventories/inventories.service';
import type { StockUnitLedger } from '../stock-units/stock-unit-ledger.service';
import { groupPinnedLots } from '../stock-units/unit-allocation';

type ReturnDrawnArgs = Parameters<InventoryService['returnDrawn']>[1];

export interface ReturnLineStockArgs extends Omit<
  ReturnDrawnArgs,
  'pinnedOrigins' | 'trace' | 'drawnBy'
> {
  orderItemId: string;
  /** SKU đang theo dõi từng chiếc; false thì chỉ trả lô như trước. */
  serial: boolean;
  /** Serial kiểm hàng gửi lên: chiếc SOLD của dòng được ưu tiên. */
  serials?: readonly string[];
  eventType: UnitEventType;
  ref: { type: string; id: string };
  actorId?: string | null;
}

/** Trả hàng của một dòng đơn về kho: SKU SERIAL thì chiếc SOLD của dòng đi theo lô gốc, phần thiếu sinh chiếc mới. */
export async function returnLineStock(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  units: StockUnitLedger,
  args: ReturnLineStockArgs,
): Promise<void> {
  const { orderItemId, serial, serials, eventType, ref, actorId, ...rest } =
    args;
  if (!serial) {
    await inventory.returnDrawn(tx, { ...rest, drawnBy: { orderItemId } });
    return;
  }

  // Chiếc SOLD của dòng đơn, serial quét trước rồi theo số thứ tự.
  const sold = await tx.stockUnit.findMany({
    where: {
      tenantId: rest.tenantId,
      productItemId: rest.productItemId,
      orderItemId,
      status: UnitStatus.SOLD,
    },
    orderBy: { unitNo: 'asc' },
    select: { id: true, lotId: true, serialCode: true },
  });
  const wanted = (serials ?? []).map((s) => s.trim()).filter(Boolean);
  const bySerial = new Map(sold.map((u) => [u.serialCode, u]));
  const chosen: typeof sold = [];
  for (const code of wanted) {
    const unit = bySerial.get(code);
    if (!unit) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_UNIT_NOT_AVAILABLE,
        message: `Serial ${code} is not a sold unit of this order line`,
      });
    }
    if (chosen.some((c) => c.id === unit.id)) {
      throw new BadRequestException({
        code: ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
        message: `Duplicate serial ${code}`,
      });
    }
    chosen.push(unit);
  }
  if (chosen.length > rest.quantity) {
    throw new BadRequestException({
      code: ErrorCode.STOCK_UNIT_COUNT_EXCEEDS,
      message: `More than ${rest.quantity} serials for this line`,
    });
  }
  for (const unit of sold) {
    if (chosen.length >= rest.quantity) break;
    if (!chosen.some((c) => c.id === unit.id)) chosen.push(unit);
  }

  const trace: LotTrace = { placed: [] };
  await inventory.returnDrawn(tx, {
    ...rest,
    drawnBy: { orderItemId },
    pinnedOrigins: groupPinnedLots(chosen),
    trace,
  });
  await units.restore(tx, {
    tenantId: rest.tenantId,
    productItemId: rest.productItemId,
    candidates: chosen,
    trace,
    toLocationId: rest.toLocationId,
    isSellable: rest.isSellable ?? true,
    type: eventType,
    ref,
    actorId,
  });
}
