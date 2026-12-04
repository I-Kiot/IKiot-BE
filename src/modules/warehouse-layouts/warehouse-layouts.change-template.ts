import {
  ChangeAction,
  ChangeResource,
} from '../../common/constants/change-feed';
import type {
  ChangeExtractContext,
  ChangeSpec,
  ChangeTarget,
} from '../../common/realtime/change-feed.types';
import {
  readRef,
  readRefOf,
  readString,
} from '../../common/realtime/change-ref';

/** Sơ đồ của một địa điểm: chủ thể là id địa điểm trên đường dẫn. */
export function layoutTarget({ params }: ChangeExtractContext): ChangeTarget {
  return { subjectId: params.locationId ?? null, code: null };
}

/** Vị trí vừa tạo / sửa: đọc id và mã từ node hoặc từ `rack` của kết quả dựng kệ. */
export function nodeTarget({
  body,
  params,
}: ChangeExtractContext): ChangeTarget {
  const ref = readRefOf(body, 'rack') ?? readRef(body);
  return { subjectId: params.id ?? ref?.id ?? null, code: ref?.code ?? null };
}

/** Vị trí vừa xoá: id trên đường dẫn, mã gốc lấy từ kết quả. */
export function deletedNodeTarget({
  body,
  params,
}: ChangeExtractContext): ChangeTarget {
  return { subjectId: params.id ?? null, code: readString(body, 'code') };
}

const where = (code: string | null) => (code ? ` ${code}` : '');

/** Feed `entity:changed` của sơ đồ kho. */
export const WarehouseLayoutChanges = {
  layoutUpdated: {
    action: ChangeAction.WAREHOUSE_LAYOUT_UPDATED,
    subject: ChangeResource.WAREHOUSE_LAYOUTS,
    extract: layoutTarget,
    summary: ({ actor }) => `${actor} vừa cập nhật sơ đồ kho`,
  },
  arrangementSaved: {
    action: ChangeAction.WAREHOUSE_LAYOUT_UPDATED,
    subject: ChangeResource.WAREHOUSE_LAYOUTS,
    quiet: true,
    extract: layoutTarget,
    summary: ({ actor }) => `${actor} vừa lưu cách sắp xếp sơ đồ kho`,
  },
  nodeCreated: {
    action: ChangeAction.STORAGE_NODE_CREATED,
    subject: ChangeResource.WAREHOUSE_LAYOUTS,
    quiet: true,
    extract: nodeTarget,
    summary: ({ actor, code }) => `${actor} vừa thêm vị trí kho${where(code)}`,
  },
  nodeUpdated: {
    action: ChangeAction.STORAGE_NODE_UPDATED,
    subject: ChangeResource.WAREHOUSE_LAYOUTS,
    quiet: true,
    extract: nodeTarget,
    summary: ({ actor, code }) => `${actor} vừa sửa vị trí kho${where(code)}`,
  },
  nodeDeleted: {
    action: ChangeAction.STORAGE_NODE_DELETED,
    subject: ChangeResource.WAREHOUSE_LAYOUTS,
    quiet: true,
    extract: deletedNodeTarget,
    summary: ({ actor, code }) => `${actor} vừa xoá vị trí kho${where(code)}`,
  },
  placementChanged: {
    action: ChangeAction.STORAGE_PLACEMENT_CHANGED,
    subject: ChangeResource.WAREHOUSE_LAYOUTS,
    quiet: true,
    extract: ({ params }) => ({ subjectId: params.id ?? null, code: null }),
    summary: ({ actor }) => `${actor} vừa sửa nơi để hàng trong sơ đồ kho`,
  },
} satisfies Record<string, ChangeSpec>;
