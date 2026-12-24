import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import {
  CustomerDebtEntryType,
  PaymentTerms,
} from '../../common/constants/customer-debt';
import { OrderEventType } from '../../common/constants/order-event-type';
import {
  PaymentKind,
  PaymentMethod,
  PaymentRecordStatus,
} from '../../common/constants/payment-method';
import { SalesJournalEntryType } from '../../common/constants/sales-journal';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDong } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CashFlowCategory,
  writePaymentCashFlow,
} from '../orders/order-cash-flow';
import { recordOrderEvent, type OrderEventActor } from '../orders/order-events';
import { lockOrder } from '../orders/order-lock';
import {
  derivePaymentStatus,
  paymentRowsOf,
  syncOrderPaymentStatus,
} from '../orders/payment-status';

type Tx = Prisma.TransactionClient;

/** Người thực hiện: dùng cho sự kiện đơn và cột `created_by` của sổ nợ. */
export type DebtActor = OrderEventActor;

export interface CollectDebtInput {
  tenantId: string;
  customerId: string;
  /** Số tiền thu (đồng, nguyên dương). */
  amount: number;
  method: typeof PaymentMethod.CASH | typeof PaymentMethod.BANK_TRANSFER;
  /** Thu cho một đơn; bỏ trống thì phân bổ FIFO theo `deliveredAt` sớm nhất. */
  orderId?: string;
  /** Két nhận tiền mặt; không có thì tiền mặt vào quỹ chủ. */
  locationId?: string | null;
  note?: string | null;
  actor: DebtActor;
}

export interface CollectDebtResult {
  customer: { id: string; outstandingDebt: number };
  allocations: {
    orderId: string;
    code: string;
    amount: number;
    paymentId: string;
  }[];
}

const actorUserId = (actor: DebtActor): string | null =>
  actor.source === 'USER' ? actor.userId : null;

/**
 * Phần đơn CREDIT được hoàn: tiền thực nhận vượt doanh thu ròng (SALE + RETURN âm).
 * Trả null với đơn thường: dùng quy tắc hoàn cũ.
 */
export function refundableFor(order: {
  paymentTerms: string;
  /** Tiền thực nhận ròng của đơn (`net` của `derivePaymentStatus`). */
  net: number;
  /** Doanh thu ròng của đơn: Σ total của SALE và RETURN. */
  netRevenue: number;
}): number | null {
  if (order.paymentTerms !== PaymentTerms.CREDIT) return null;
  return Math.max(0, order.net - order.netRevenue);
}

/** Công nợ khách: sổ phát sinh (`customer_debt_entries`) + trường tổng hợp trên đơn và khách. */
@Injectable()
export class CustomerDebtService {
  constructor(private readonly prisma: PrismaService) {}

  /** Doanh thu ròng của đơn: Σ total của SALE và RETURN (RETURN âm). */
  async netRevenueOf(tx: Tx, orderId: string): Promise<number> {
    const sum = await tx.salesJournalEntry.aggregate({
      where: {
        orderId,
        entryType: {
          in: [SalesJournalEntryType.SALE, SalesJournalEntryType.RETURN],
        },
      },
      _sum: { totalAmount: true },
    });
    return toDong(sum._sum.totalAmount ?? 0);
  }

  /** Phần được hoàn của đơn (xem `refundableFor`); null với đơn thường. */
  async refundableOf(tx: Tx, orderId: string): Promise<number | null> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        paymentTerms: true,
        grandTotal: true,
        depositAmount: true,
        payments: { select: { kind: true, status: true, amount: true } },
      },
    });
    if (order.paymentTerms !== PaymentTerms.CREDIT) return null;
    const { net } = derivePaymentStatus(order.grandTotal, paymentRowsOf(order));
    return refundableFor({
      paymentTerms: order.paymentTerms,
      net,
      netRevenue: await this.netRevenueOf(tx, orderId),
    });
  }

  /**
   * Ghi nợ lúc giao đơn CREDIT (gọi sau `postSale`, caller đã khoá đơn): nợ = SALE total − tiền thực nhận.
   * Gọi lại không ghi trùng. Trả số nợ vừa ghi (0 nếu không có).
   */
  async charge(
    tx: Tx,
    input: { orderId: string; actor: DebtActor },
  ): Promise<{ charged: number }> {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        tenantId: true,
        code: true,
        branchId: true,
        customerId: true,
        paymentTerms: true,
        grandTotal: true,
        depositAmount: true,
        payments: { select: { kind: true, status: true, amount: true } },
      },
    });
    if (
      !order ||
      order.paymentTerms !== PaymentTerms.CREDIT ||
      !order.customerId
    ) {
      return { charged: 0 };
    }
    const existing = await tx.customerDebtEntry.findFirst({
      where: {
        orderId: order.id,
        entryType: CustomerDebtEntryType.CHARGE,
      },
      select: { id: true },
    });
    if (existing) return { charged: 0 };
    const sale = await tx.salesJournalEntry.findFirst({
      where: {
        orderId: order.id,
        entryType: SalesJournalEntryType.SALE,
      },
      select: { totalAmount: true },
    });
    if (!sale) return { charged: 0 };

    const { net } = derivePaymentStatus(order.grandTotal, paymentRowsOf(order));
    const debt = Math.max(0, toDong(sale.totalAmount) - net);
    if (debt <= 0) return { charged: 0 };

    await tx.order.update({
      where: { id: order.id },
      data: { debtAmount: debt, debtOutstanding: debt },
    });
    const customer = await tx.customer.update({
      where: { id: order.customerId },
      data: { outstandingDebt: { increment: debt } },
      select: { outstandingDebt: true },
    });
    await tx.customerDebtEntry.create({
      data: {
        tenantId: order.tenantId,
        customerId: order.customerId,
        orderId: order.id,
        branchId: order.branchId,
        entryType: CustomerDebtEntryType.CHARGE,
        amount: debt,
        balanceAfter: customer.outstandingDebt,
        referenceCode: order.code,
        createdById: actorUserId(input.actor),
      },
    });
    await recordOrderEvent(tx, input.actor, {
      tenantId: order.tenantId,
      orderId: order.id,
      type: OrderEventType.DEBT_CHARGED,
      metadata: { amount: debt },
    });
    return { charged: debt };
  }

  /**
   * Trả hàng giảm nợ trước (caller đã khoá đơn).
   * `returnTotal` là tổng âm của bút toán RETURN; nợ giảm tối đa bằng nợ còn của đơn.
   */
  async recordReturn(
    tx: Tx,
    input: {
      orderId: string;
      orderReturnId: string | null;
      returnTotal: number;
      actor: DebtActor;
    },
  ): Promise<{ debtOffset: number }> {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        tenantId: true,
        code: true,
        branchId: true,
        customerId: true,
        paymentTerms: true,
        debtOutstanding: true,
      },
    });
    if (
      !order ||
      order.paymentTerms !== PaymentTerms.CREDIT ||
      !order.customerId
    ) {
      return { debtOffset: 0 };
    }
    const offset = Math.min(
      Math.abs(toDong(input.returnTotal)),
      toDong(order.debtOutstanding),
    );
    if (offset <= 0) return { debtOffset: 0 };

    await tx.order.update({
      where: { id: order.id },
      data: {
        debtReturned: { increment: offset },
        debtOutstanding: { decrement: offset },
      },
    });
    const customer = await tx.customer.update({
      where: { id: order.customerId },
      data: { outstandingDebt: { decrement: offset } },
      select: { outstandingDebt: true },
    });
    await tx.customerDebtEntry.create({
      data: {
        tenantId: order.tenantId,
        customerId: order.customerId,
        orderId: order.id,
        orderReturnId: input.orderReturnId,
        branchId: order.branchId,
        entryType: CustomerDebtEntryType.RETURN,
        amount: -offset,
        balanceAfter: customer.outstandingDebt,
        referenceCode: order.code,
        createdById: actorUserId(input.actor),
      },
    });
    return { debtOffset: offset };
  }

  /** Thu nợ trong transaction riêng (route `POST /customers/:id/debt-payments`). */
  collect(input: CollectDebtInput): Promise<CollectDebtResult> {
    return this.prisma.$transaction((tx) => this.collectInTx(tx, input));
  }

  /**
   * Thu nợ trong transaction của caller. Khoá đơn (theo id tăng dần) trước khi trừ nợ khách,
   * cùng thứ tự với `charge` / `recordReturn`, nên hai người thu cùng lúc không bế tắc và không thu trùng.
   */
  async collectInTx(
    tx: Tx,
    input: CollectDebtInput,
  ): Promise<CollectDebtResult> {
    const { tenantId, customerId } = input;
    const amount = toDong(input.amount);
    if (!Number.isInteger(amount) || amount < 1) {
      throw new BadRequestException({
        code: ErrorCode.CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT,
        message: 'The payment must be at least 1 dong',
        max: 0,
      });
    }
    const customer = await tx.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { id: true },
    });
    if (!customer) {
      throw new NotFoundException({
        code: ErrorCode.CUSTOMER_NOT_FOUND,
        message: 'Customer not found',
      });
    }

    // Đơn còn nợ của khách (chưa khoá) để biết cần khoá những đơn nào.
    const candidateIds = await tx.order.findMany({
      where: {
        tenantId,
        customerId,
        paymentTerms: PaymentTerms.CREDIT,
        debtOutstanding: { gt: 0 },
        ...(input.orderId ? { id: input.orderId } : {}),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (input.orderId && candidateIds.length === 0) {
      throw new ConflictException({
        code: ErrorCode.CUSTOMER_DEBT_ORDER_NOT_OWED,
        message: 'The order has no outstanding debt for this customer',
      });
    }
    for (const row of candidateIds) await lockOrder(tx, tenantId, row.id);

    // Đọc lại sau khi khoá: số nợ còn của từng đơn, đơn giao sớm nhất trước.
    const owed = await tx.order.findMany({
      where: {
        id: { in: candidateIds.map((r) => r.id) },
        debtOutstanding: { gt: 0 },
      },
      select: {
        id: true,
        code: true,
        branchId: true,
        debtOutstanding: true,
      },
      orderBy: [{ deliveredAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    });
    if (input.orderId && owed.length === 0) {
      throw new ConflictException({
        code: ErrorCode.CUSTOMER_DEBT_ORDER_NOT_OWED,
        message: 'The order has no outstanding debt for this customer',
      });
    }
    const max = owed.reduce((s, o) => s + toDong(o.debtOutstanding), 0);
    if (amount > max) {
      throw new BadRequestException({
        code: ErrorCode.CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT,
        message: 'The payment exceeds the outstanding debt',
        max,
      });
    }

    const now = new Date();
    const userId = actorUserId(input.actor);
    const allocations: CollectDebtResult['allocations'] = [];
    let remaining = amount;
    let balance = 0;
    for (const order of owed) {
      if (remaining <= 0) break;
      const part = Math.min(remaining, toDong(order.debtOutstanding));
      remaining -= part;

      // Trừ nợ khách có điều kiện: thua tranh chấp thì báo vượt nợ.
      const decremented = await tx.customer.updateMany({
        where: { id: customerId, tenantId, outstandingDebt: { gte: part } },
        data: { outstandingDebt: { decrement: part } },
      });
      if (decremented.count === 0) {
        const fresh = await tx.customer.findUniqueOrThrow({
          where: { id: customerId },
          select: { outstandingDebt: true },
        });
        throw new BadRequestException({
          code: ErrorCode.CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT,
          message: 'The payment exceeds the outstanding debt',
          max: toDong(fresh.outstandingDebt),
        });
      }
      const updated = await tx.customer.findUniqueOrThrow({
        where: { id: customerId },
        select: { outstandingDebt: true },
      });
      balance = toDong(updated.outstandingDebt);

      const cashLocationId =
        input.method === PaymentMethod.CASH && input.locationId
          ? input.locationId
          : null;
      const payment = await tx.payment.create({
        data: {
          tenantId,
          orderId: order.id,
          kind: PaymentKind.DEBT,
          method: input.method,
          amount: part,
          status: PaymentRecordStatus.PAID,
          paidAt: now,
          locationId: input.locationId ?? null,
          collectedById: userId,
          createdById: userId,
          note: input.note ?? null,
        },
        select: { id: true, amount: true, method: true },
      });
      const cashFlow = await writePaymentCashFlow(tx, {
        tenantId,
        payment,
        category: CashFlowCategory.ORDER_PAYMENT,
        orderId: order.id,
        orderCode: order.code,
        locationId: cashLocationId ?? order.branchId,
        createdById: userId,
        // Tiền mặt không chỉ định két: chủ shop giữ.
        handedToOwner: input.method === PaymentMethod.CASH && !cashLocationId,
        description: `Thu nợ đơn ${order.code}`,
      });
      await tx.order.update({
        where: { id: order.id },
        data: {
          debtPaid: { increment: part },
          debtOutstanding: { decrement: part },
        },
      });
      await tx.customerDebtEntry.create({
        data: {
          tenantId,
          customerId,
          orderId: order.id,
          branchId: order.branchId,
          entryType: CustomerDebtEntryType.PAYMENT,
          amount: -part,
          balanceAfter: updated.outstandingDebt,
          paymentId: payment.id,
          cashFlowId: cashFlow.id,
          referenceCode: order.code,
          note: input.note ?? null,
          createdById: userId,
        },
      });
      await syncOrderPaymentStatus(tx, order.id);
      await recordOrderEvent(tx, input.actor, {
        tenantId,
        orderId: order.id,
        type: OrderEventType.DEBT_PAID,
        metadata: {
          amount: part,
          method: input.method,
          paymentId: payment.id,
        },
      });
      allocations.push({
        orderId: order.id,
        code: order.code,
        amount: part,
        paymentId: payment.id,
      });
    }

    return {
      customer: { id: customerId, outstandingDebt: balance },
      allocations,
    };
  }

  // TODO(B7b): assertCreditHeadroom dùng lại `crossedCreditWarning` (suppliers/credit-warning.ts) cho hạn mức.
}
