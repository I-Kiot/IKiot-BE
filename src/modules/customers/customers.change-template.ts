import {
  ChangeAction,
  ChangeResource,
} from '../../common/constants/change-feed';
import type {
  ChangeExtractContext,
  ChangeSpec,
  ChangeTarget,
} from '../../common/realtime/change-feed.types';
import { isRecord } from '../../common/realtime/change-ref';

/** Nội dung feed `entity:changed` của khách hàng. */

/** Thu nợ: chủ thể là khách (`:id`), kèm các đơn vừa được phân bổ tiền. */
function debtPaidTarget({ body, params }: ChangeExtractContext): ChangeTarget {
  const allocations =
    isRecord(body) && Array.isArray(body.allocations) ? body.allocations : [];
  const orderIds = allocations.map((a: unknown) =>
    isRecord(a) && typeof a.orderId === 'string' ? a.orderId : null,
  );
  return {
    subjectId: params.id ?? null,
    code: null,
    related: { [ChangeResource.ORDERS]: orderIds },
  };
}

export const CustomerChanges = {
  debtPaid: {
    action: ChangeAction.CUSTOMER_DEBT_PAID,
    subject: ChangeResource.CUSTOMERS,
    also: [ChangeResource.ORDERS],
    extract: debtPaidTarget,
    summary: ({ actor }) => `${actor} vừa thu nợ một khách hàng`,
  } satisfies ChangeSpec,
};
