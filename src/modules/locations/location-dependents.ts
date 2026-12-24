import type { PrismaService } from '../../prisma/prisma.service';
import { LocationStatus } from '../../common/constants/location-status';
import { UserStatus } from '../../common/constants/user-status';
import { FINAL_ORDER_STATUSES } from '../../common/constants/order-status';
import { FulfillmentStatus } from '../../common/constants/fulfillment-status';
import { OPEN_PRODUCTION_REQUEST_STATUSES } from '../../common/constants/production-request-status';
import { OrderReturnStatus } from '../../common/constants/return-status';
import { OPEN_MOVEMENT_STATUSES } from '../stock-movement-requests/stock-movement.constants';

/** Một loại dữ liệu còn gắn với địa điểm và đang chặn việc xoá. */
export interface LocationBlocker {
  key: string;
  /** Câu tiếng Việt hiển thị nguyên văn, vd. "đơn hàng chưa hoàn tất". */
  label: string;
  count: number;
}

/**
 * Những gì còn "sống" ở một chi nhánh/kho. Chỉ đếm dữ liệu đang vận hành
 * (tồn kho, phiếu/đơn chưa xong, ca két đang mở, lịch ca sắp tới...), không đếm lịch sử
 * đã đóng: xoá mềm giữ nguyên các dòng lịch sử nên chúng không phải lý do để chặn.
 * Một query count mỗi loại, chạy song song.
 */
export async function findLocationBlockers(
  prisma: PrismaService,
  tenantId: string,
  locationId: string,
): Promise<LocationBlocker[]> {
  const now = new Date();
  const [
    staff,
    inventory,
    movements,
    orders,
    fulfillments,
    productionRequests,
    returns,
    drawers,
    schedules,
    channels,
    servedLocations,
  ] = await Promise.all([
    prisma.user.count({
      where: {
        tenantId,
        locationId,
        status: { not: UserStatus.DELETED },
      },
    }),
    prisma.inventory.count({
      where: {
        tenantId,
        locationId,
        OR: [{ stock: { gt: 0 } }, { lockedStock: { gt: 0 } }],
      },
    }),
    prisma.stockMovementRequest.count({
      where: {
        tenantId,
        status: { in: [...OPEN_MOVEMENT_STATUSES] },
        OR: [{ fromLocationId: locationId }, { toLocationId: locationId }],
      },
    }),
    prisma.order.count({
      where: {
        tenantId,
        status: { notIn: [...FINAL_ORDER_STATUSES] },
        OR: [
          { branchId: locationId },
          { items: { some: { sourceLocationId: locationId } } },
        ],
      },
    }),
    prisma.fulfillment.count({
      where: {
        tenantId,
        locationId,
        status: {
          notIn: [FulfillmentStatus.HANDED_OVER, FulfillmentStatus.CANCELLED],
        },
      },
    }),
    prisma.productionRequest.count({
      where: {
        tenantId,
        locationId,
        status: { in: [...OPEN_PRODUCTION_REQUEST_STATUSES] },
      },
    }),
    prisma.orderReturn.count({
      where: {
        tenantId,
        status: {
          in: [OrderReturnStatus.REQUESTED, OrderReturnStatus.INSPECTING],
        },
        items: { some: { locationId } },
      },
    }),
    prisma.cashDrawerSession.count({
      where: { tenantId, branchId: locationId, status: 'OPEN' },
    }),
    prisma.workingSchedule.count({
      where: {
        tenantId,
        locationId,
        status: 'SCHEDULED',
        endAt: { gte: now },
      },
    }),
    prisma.salesChannel.count({
      where: {
        tenantId,
        status: { not: 'DISCONNECTED' },
        OR: [{ branchId: locationId }, { locationId }],
      },
    }),
    prisma.location.count({
      where: {
        tenantId,
        defaultFulfillmentLocationId: locationId,
        status: { not: LocationStatus.DELETED },
      },
    }),
  ]);

  const all: LocationBlocker[] = [
    { key: 'STAFF', label: 'nhân viên đang làm việc tại đây', count: staff },
    {
      key: 'INVENTORY',
      label: 'mặt hàng còn tồn kho (kể cả hàng đã đóng gói chờ giao)',
      count: inventory,
    },
    {
      key: 'STOCK_MOVEMENTS',
      label: 'phiếu nhập/xuất/chuyển/kiểm kho chưa hoàn tất',
      count: movements,
    },
    { key: 'ORDERS', label: 'đơn hàng chưa hoàn tất', count: orders },
    {
      key: 'FULFILLMENTS',
      label: 'phiếu xuất kho chưa hoàn tất',
      count: fulfillments,
    },
    {
      key: 'PRODUCTION_REQUESTS',
      label: 'yêu cầu sản xuất chưa hoàn tất',
      count: productionRequests,
    },
    {
      key: 'ORDER_RETURNS',
      label: 'phiếu trả hàng chưa xử lý xong',
      count: returns,
    },
    { key: 'CASH_DRAWERS', label: 'ca két đang mở', count: drawers },
    {
      key: 'WORKING_SCHEDULES',
      label: 'ca làm việc chưa kết thúc',
      count: schedules,
    },
    {
      key: 'SALES_CHANNELS',
      label: 'gian hàng sàn đang liên kết',
      count: channels,
    },
    {
      key: 'SERVED_LOCATIONS',
      label: 'địa điểm khác đang đặt nơi này làm nơi xuất hàng mặc định',
      count: servedLocations,
    },
  ];
  return all.filter((b) => b.count > 0);
}
