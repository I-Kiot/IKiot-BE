import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  PaymentKind,
  PaymentMethod,
  PaymentRecordStatus,
} from '../../common/constants/payment-method';
import { withNestedProfile } from '../../common/utils/user-profile';
import { effectiveQrStatus, sepayQrView } from '../orders/sepay-qr';
import { businessDayRange } from '../cash-drawer-sessions/business-date';
import { VIETNAM_TIMEZONE } from '../../common/constants/timezone';
import { type MoneyLike } from '../../common/utils/money';
import { derivePaymentStatus, paymentRowsOf } from '../orders/payment-status';
import { PaymentTerms } from '../../common/constants/customer-debt';

// Dạng `Shipment` trả về.

/** Một người trong payload: `{ id, phoneNumber, profile }` như mọi chỗ khác (`withNestedProfile`). */
export const PERSON_SELECT = {
  id: true,
  phoneNumber: true,
  profileFirstName: true,
  profileLastName: true,
  profileAvatarUrl: true,
} as const;

export const SHIPMENT_SUMMARY_INCLUDE = {
  order: {
    select: {
      id: true,
      code: true,
      status: true,
      grandTotal: true,
      depositAmount: true,
      paymentTerms: true,
      payments: { select: { kind: true, status: true, amount: true } },
      customer: { select: { name: true } },
    },
  },
  driver: { select: PERSON_SELECT },
} as const satisfies Prisma.ShipmentInclude;

// Chi tiết thêm cho người giao: hàng trong kiện, tiền và ghi chú của đơn. Không có giá vốn, chiết khấu từng dòng,
// người phụ trách - shipper không cần, và `orders:read` (nơi có những thứ đó) cố ý không cấp cho họ.
const SHIPMENT_DETAIL_INCLUDE = {
  ...SHIPMENT_SUMMARY_INCLUDE,
  order: {
    select: {
      ...SHIPMENT_SUMMARY_INCLUDE.order.select,
      shippingFee: true,
      note: true,
    },
  },
  // Theo kiện, không theo đơn: một đơn có thể giao nhiều đợt, kiện này chở gì thì shipper đối chiếu đúng cái đó.
  fulfillment: {
    select: {
      items: {
        orderBy: { orderItemId: 'asc' },
        select: {
          quantity: true,
          orderItem: {
            select: {
              id: true,
              productName: true,
              sku: true,
              variantLabel: true,
              isCustom: true,
              parentItem: { select: { productName: true, sku: true } },
              customization: {
                select: {
                  note: true,
                  specs: {
                    orderBy: { position: 'asc' },
                    select: { name: true, value: true, unit: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  events: {
    orderBy: { occurredAt: 'asc' },
    include: { createdBy: { select: PERSON_SELECT } },
  },
} as const satisfies Prisma.ShipmentInclude;

type ShipmentSummaryRow = Prisma.ShipmentGetPayload<{
  include: typeof SHIPMENT_SUMMARY_INCLUDE;
}>;

type OrderMoney = {
  grandTotal: unknown;
  depositAmount: unknown;
  payments: readonly { kind: string; status: string; amount: unknown }[];
};

/** Số còn phải thu của đơn. */
export function amountStillDueOf(order: OrderMoney): number {
  return orderPaymentOf(order).due;
}

/** Số shipper phải thu khi giao: đơn công nợ (CREDIT) là 0, còn lại là số còn phải thu. */
export function collectionDueOf(
  order: OrderMoney & { paymentTerms?: string },
): number {
  return order.paymentTerms === PaymentTerms.CREDIT
    ? 0
    : amountStillDueOf(order);
}

/** Tình trạng thanh toán của đơn. */
function orderPaymentOf(order: OrderMoney) {
  return derivePaymentStatus(
    order.grandTotal as MoneyLike,
    paymentRowsOf({
      depositAmount: order.depositAmount as MoneyLike,
      payments: order.payments as {
        kind: string;
        status: string;
        amount: MoneyLike;
      }[],
    }),
  );
}

export function toSummary(row: ShipmentSummaryRow) {
  const { order, driver, ...rest } = row;
  return {
    ...rest,
    shippingCost: rest.shippingCost === null ? null : Number(rest.shippingCost),
    order: {
      id: order.id,
      code: order.code,
      status: order.status,
      customerName: order.customer.name,
      amountDue: collectionDueOf(order),
      // Đơn công nợ: shipper không thu (`amountDue` = 0) vì phần chưa trả thành công nợ, không phải vì đã cọc đủ.
      paymentTerms: order.paymentTerms,
    },
    driver: driver ? withNestedProfile(driver) : null,
  };
}

/** Khoản thu QR lúc giao; hết hạn thì `qrUrl` null. */
export interface ShipmentQrPayment {
  reference: string;
  amount: number;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  qrUrl: string | null;
  expiresAt: string;
  expired: boolean;
}

/** Chi tiết một lần giao. */
export async function loadShipmentDetail(
  prisma: Pick<PrismaService, 'shipment' | 'payment' | 'tenant'>,
  tenantId: string,
  id: string,
) {
  const { events, fulfillment, ...row } =
    await prisma.shipment.findFirstOrThrow({
      where: { id, tenantId },
      include: SHIPMENT_DETAIL_INCLUDE,
    });

  const qrPayment = await prisma.payment.findFirst({
    where: {
      tenantId,
      orderId: row.orderId,
      kind: PaymentKind.BALANCE,
      method: PaymentMethod.SEPAY,
    },
    orderBy: { createdAt: 'desc' },
    select: {
      paymentReference: true,
      amount: true,
      status: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  let payment: ShipmentQrPayment | null = null;
  if (qrPayment?.paymentReference) {
    const now = new Date();
    // Hiển thị PENDING đã quá hạn là EXPIRED, không chờ cron.
    const status = effectiveQrStatus(qrPayment, now);
    // Chỉ đọc tài khoản ngân hàng khi còn dựng được mã (khoản còn chờ và chưa hết hạn).
    const banking =
      status === PaymentRecordStatus.PENDING
        ? await prisma.tenant.findUniqueOrThrow({
            where: { id: tenantId },
            select: {
              bankingBankName: true,
              bankingAccountNumber: true,
              bankingAccountName: true,
            },
          })
        : null;
    const view = sepayQrView(
      banking,
      {
        amount: Number(qrPayment.amount),
        reference: qrPayment.paymentReference,
        expiresAt: qrPayment.expiresAt,
        createdAt: qrPayment.createdAt,
      },
      'read',
      now,
    );
    payment = {
      reference: qrPayment.paymentReference,
      amount: Number(qrPayment.amount),
      status: status as ShipmentQrPayment['status'],
      qrUrl: view.qrUrl,
      expiresAt: view.expiresAt.toISOString(),
      expired: view.expired,
    };
  }

  const summary = toSummary(row);
  const { net } = orderPaymentOf(row.order);

  return {
    ...summary,
    order: {
      ...summary.order,
      grandTotal: Number(row.order.grandTotal),
      shippingFee: Number(row.order.shippingFee),
      // Khách đã trả (cọc + các khoản đã nhận, trừ hoàn) - để shipper giải thích vì sao còn thu số `amountDue`.
      paidAmount: Math.max(0, net),
      note: row.order.note,
    },
    items: fulfillment.items.map(({ quantity, orderItem }) => ({
      orderItemId: orderItem.id,
      productName: orderItem.productName,
      sku: orderItem.sku,
      variantLabel: orderItem.variantLabel,
      quantity,
      // Món trong combo: tên combo để shipper biết nó thuộc bộ nào.
      comboName: orderItem.parentItem?.productName ?? null,
      isCustom: orderItem.isCustom,
      customization: orderItem.customization
        ? {
            note: orderItem.customization.note,
            specs: orderItem.customization.specs,
          }
        : null,
    })),
    events: events.map(({ createdBy, ...event }) => ({
      ...event,
      createdBy: createdBy ? withNestedProfile(createdBy) : null,
    })),
    payment,
  };
}

/** Khoảng ngày `from`/`to` theo giờ Việt Nam. */
export function localDayWindow(
  from: string | undefined,
  to: string | undefined,
): { gte?: Date; lt?: Date } | undefined {
  if (!from && !to) return undefined;
  const day = (value: string) =>
    businessDayRange(new Date(`${value}T00:00:00Z`), VIETNAM_TIMEZONE);
  return {
    ...(from ? { gte: day(from).start } : {}),
    ...(to ? { lt: day(to).end } : {}),
  };
}

export function shipmentSearchWhere(search: string): Prisma.ShipmentWhereInput {
  const contains = { contains: search, mode: 'insensitive' as const };
  return {
    OR: [
      { order: { code: contains } },
      { trackingCode: contains },
      { recipientName: contains },
      { recipientPhone: contains },
    ],
  };
}
