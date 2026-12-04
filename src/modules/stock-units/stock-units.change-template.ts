import {
  ChangeAction,
  ChangeResource,
} from '../../common/constants/change-feed';
import type {
  ChangeExtractContext,
  ChangeSpec,
  ChangeTarget,
} from '../../common/realtime/change-feed.types';
import { readRef, readString } from '../../common/realtime/change-ref';

/** Đọc SKU vừa đổi chế độ theo dõi từ param và body. */
export function trackingTarget({
  body,
  params,
}: ChangeExtractContext): ChangeTarget {
  return {
    subjectId: params.productItemId ?? readRef(body)?.id ?? null,
    code: readString(body, 'sku'),
  };
}

/** Feed `entity:changed` của theo dõi từng chiếc. */
export const StockUnitChanges = {
  trackingChanged: {
    action: ChangeAction.STOCK_UNIT_TRACKING_CHANGED,
    subject: ChangeResource.STOCK_UNITS,
    also: [ChangeResource.INVENTORIES],
    extract: trackingTarget,
    summary: ({ actor, code }) =>
      `${actor} vừa đổi chế độ theo dõi từng chiếc${code ? ` của ${code}` : ''}`,
  },
} satisfies Record<string, ChangeSpec>;
