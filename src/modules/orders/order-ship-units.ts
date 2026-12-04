import type { Prisma } from '../../../generated/prisma/client';
import { UnitEventType, UnitStatus } from '../../common/constants/stock-unit';
import { InventoryRefType } from '../../common/constants/inventory-ledger';
import type { LotSlice } from '../inventories/lot-allocation';
import type {
  StockUnitLedger,
  UnitPick,
} from '../stock-units/stock-unit-ledger.service';

/** Chiếc của một dòng đơn sắp xuất: lấy chiếc PACKED của dòng trước, thiếu thì tự chọn từ kệ. */
export async function pickUnitsToShip(
  tx: Prisma.TransactionClient,
  ledger: StockUnitLedger,
  args: {
    tenantId: string;
    productItemId: string;
    locationId: string;
    quantity: number;
    orderItemId: string;
    label: string;
  },
): Promise<{ picks: UnitPick[]; pinnedLots: LotSlice[] }> {
  const { tenantId, productItemId, locationId, orderItemId, label } = args;
  const packed = await tx.stockUnit.count({
    where: {
      tenantId,
      productItemId,
      locationId,
      orderItemId,
      status: UnitStatus.PACKED,
    },
  });
  const fromPacked = Math.min(packed, args.quantity);
  const picks: UnitPick[] = [];
  if (fromPacked > 0) {
    picks.push(
      await ledger.takeUnits(tx, {
        tenantId,
        productItemId,
        locationId,
        quantity: fromPacked,
        pool: 'PACKED',
        orderItemId,
        label,
      }),
    );
  }
  // Đơn đóng gói trước khi bật SERIAL: phần chưa có chiếc PACKED tự chọn từ kệ.
  if (args.quantity > fromPacked) {
    picks.push(
      await ledger.takeUnits(tx, {
        tenantId,
        productItemId,
        locationId,
        quantity: args.quantity - fromPacked,
        pool: 'SHELF',
        orderItemId,
        label,
      }),
    );
  }
  const byLot = new Map<string, number>();
  for (const p of picks) {
    for (const s of p.pinnedLots) {
      byLot.set(s.lotId, (byLot.get(s.lotId) ?? 0) + s.quantity);
    }
  }
  const pinnedLots = [...byLot].map(([lotId, quantity]) => ({
    lotId,
    quantity,
  }));
  return { picks, pinnedLots };
}

/** Các chiếc đã rút rời kho: SHIP -> SOLD gắn với dòng đơn. */
export async function sellPickedUnits(
  tx: Prisma.TransactionClient,
  ledger: StockUnitLedger,
  picks: UnitPick[],
  args: { orderId: string; orderItemId: string; actorId: string },
): Promise<void> {
  for (const pick of picks) {
    await ledger.leave(tx, pick, {
      type: UnitEventType.SHIP,
      toStatus: UnitStatus.SOLD,
      orderItemId: args.orderItemId,
      ref: { type: InventoryRefType.ORDER, id: args.orderId },
      actorId: args.actorId,
    });
  }
}
