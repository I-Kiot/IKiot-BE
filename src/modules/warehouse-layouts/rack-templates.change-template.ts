import {
  ChangeAction,
  ChangeResource,
} from '../../common/constants/change-feed';
import type {
  ChangeExtractContext,
  ChangeSpec,
  ChangeTarget,
} from '../../common/realtime/change-feed.types';
import { readRef } from '../../common/realtime/change-ref';

/** Đọc mẫu kệ từ body (tên làm mã hiển thị). */
export function rackTemplateTarget({
  body,
  params,
}: ChangeExtractContext): ChangeTarget {
  const ref = readRef(body);
  const name =
    typeof (body as { name?: unknown } | null)?.name === 'string'
      ? (body as { name: string }).name
      : null;
  return { subjectId: params.id ?? ref?.id ?? null, code: name };
}

/** Feed `entity:changed` của mẫu kệ: chỉ tải lại, không hiện toast. */
export const RackTemplateChanges = {
  changed: {
    action: ChangeAction.RACK_TEMPLATE_CHANGED,
    subject: ChangeResource.WAREHOUSE_LAYOUTS,
    quiet: true,
    extract: rackTemplateTarget,
    summary: ({ actor, code }) =>
      `${actor} vừa cập nhật mẫu kệ${code ? ` ${code}` : ''}`,
  },
} satisfies Record<string, ChangeSpec>;
