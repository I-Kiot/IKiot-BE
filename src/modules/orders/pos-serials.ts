import { BadRequestException } from '@nestjs/common';
import { ErrorCode } from '../../common/errors/error-codes';
import { OrderLineType } from '../../common/constants/order-status';
import { UnitStatus } from '../../common/constants/stock-unit';

/** Serial quét ở quầy cho một dòng giỏ: dòng thường gửi `serials`, dòng combo gửi `componentSerials`. */
export interface PosSerialInput {
  serials?: readonly string[];
  componentSerials?: readonly {
    productItemId: string;
    serials: readonly string[];
  }[];
}

/** Dòng đơn sắp tạo (`buildOrderItemRows`), đúng thứ tự: dòng gốc theo giỏ, dòng con ngay sau cha. */
export interface PosSerialRow {
  id: string;
  productItemId: string;
  lineType: string;
  parentItemId?: string | null;
  quantity: number;
}

const fail = (code: string, message: string) =>
  new BadRequestException({ code, message });

const clean = (codes: readonly string[] | undefined) =>
  (codes ?? []).map((s) => s.trim()).filter(Boolean);

/**
 * Ghép serial quét ở quầy vào dòng đơn sẽ trừ kho: `items[i]` là dòng gốc thứ i, thành phần combo tìm theo
 * (dòng cha, SKU) - cùng cách `componentCustomizations` trỏ tới dòng con, vì id dòng con chỉ có khi tạo đơn.
 * Trả id dòng → serial đã quét. Không quét gì là hợp lệ: chiếc còn thiếu hệ thống tự gán.
 */
export function posSerialPlan(
  items: readonly PosSerialInput[],
  rows: readonly PosSerialRow[],
  serialItemIds: ReadonlySet<string>,
): Map<string, string[]> {
  const topLevel = rows.filter((row) => !row.parentItemId);
  const plan = new Map<string, string[]>();
  const owner = new Map<string, string>();

  const assign = (row: PosSerialRow, codes: string[], label: string) => {
    if (codes.length === 0) return;
    const stocked =
      row.lineType === OrderLineType.PRODUCT ||
      row.lineType === OrderLineType.COMBO_COMPONENT;
    if (!stocked || !serialItemIds.has(row.productItemId)) {
      throw fail(
        ErrorCode.BAD_REQUEST,
        `${label} is not a serial-tracked line`,
      );
    }
    if (codes.length > row.quantity) {
      throw fail(
        ErrorCode.STOCK_UNIT_COUNT_EXCEEDS,
        `More than ${row.quantity} serials for ${label}`,
      );
    }
    for (const code of codes) {
      if (owner.has(code)) {
        throw fail(
          ErrorCode.STOCK_UNIT_DUPLICATE_IN_REQUEST,
          `Serial ${code} is scanned more than once`,
        );
      }
      owner.set(code, row.id);
    }
    plan.set(row.id, codes);
  };

  items.forEach((item, index) => {
    const row = topLevel[index];
    if (!row) return;
    const label = `line ${index + 1}`;
    assign(row, clean(item.serials), label);

    const parts = item.componentSerials ?? [];
    if (parts.length === 0) return;
    if (row.lineType !== OrderLineType.COMBO) {
      throw fail(
        ErrorCode.BAD_REQUEST,
        `Only a COMBO line takes component serials (${label})`,
      );
    }
    const seen = new Set<string>();
    for (const part of parts) {
      if (seen.has(part.productItemId)) {
        throw fail(
          ErrorCode.BAD_REQUEST,
          `Component ${part.productItemId} is listed twice on ${label}`,
        );
      }
      seen.add(part.productItemId);
      const child = rows.find(
        (r) =>
          r.parentItemId === row.id && r.productItemId === part.productItemId,
      );
      if (!child) {
        throw fail(
          ErrorCode.BAD_REQUEST,
          `${part.productItemId} is not part of the combo on ${label}`,
        );
      }
      assign(
        child,
        clean(part.serials),
        `${label} component ${part.productItemId}`,
      );
    }
  });
  return plan;
}

/** Mọi serial đã quét trong đơn, trừ của dòng `rowId`: phần tự gán của dòng đó phải chừa chúng ra. */
export function serialsReservedElsewhere(
  plan: ReadonlyMap<string, readonly string[]>,
  rowId: string,
): string[] {
  return [...plan].flatMap(([id, codes]) => (id === rowId ? [] : codes));
}

/** Vì sao một chiếc không bán được ở quầy này; null là bán được. */
export const PosUnitProblem = {
  NOT_IN_STOCK: 'NOT_IN_STOCK',
  OTHER_BRANCH: 'OTHER_BRANCH',
  DAMAGED: 'DAMAGED',
  MADE_FOR_ORDER: 'MADE_FOR_ORDER',
} as const;
export type PosUnitProblem =
  (typeof PosUnitProblem)[keyof typeof PosUnitProblem];

export interface PosUnitView {
  status: string;
  locationId: string | null;
  lot: { isSellable: boolean; orderItemId: string | null };
}

/**
 * Chiếc có bán được ở chi nhánh này không, theo đúng điều kiện `takeUnits` (pool SHELF) dùng khi bán:
 * IN_STOCK, ở nơi bán, thuộc lô bán được, và không phải lô làm riêng (dòng quầy chưa có id nên lô làm
 * riêng nào cũng bị loại). `posUnitWhere` là dạng `where` của cùng quy tắc, cho danh sách gợi ý.
 */
export function posUnitProblem(
  unit: PosUnitView,
  branchId: string,
): PosUnitProblem | null {
  if (unit.status !== UnitStatus.IN_STOCK) return PosUnitProblem.NOT_IN_STOCK;
  if (unit.locationId !== branchId) return PosUnitProblem.OTHER_BRANCH;
  if (!unit.lot.isSellable) return PosUnitProblem.DAMAGED;
  if (unit.lot.orderItemId) return PosUnitProblem.MADE_FOR_ORDER;
  return null;
}

export function posUnitWhere(branchId: string) {
  return {
    status: UnitStatus.IN_STOCK,
    locationId: branchId,
    lot: { isSellable: true, orderItemId: null },
  };
}
