import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OrderService } from './orders.service';
import { lockOrder } from './order-lock';
import { recordOrderEvent } from './order-events';
import { returnLineStock } from './order-line-units';
import { postPosReturn, postSale } from './sales-journal';
import { recordPosPayments } from './pos-payments';
import { recordRefund, resolveRefund } from './order-refund';

// Các hàm ghi sổ/ghi sự kiện đã có spec riêng; ở đây chỉ kiểm điều phối của OrderService.
jest.mock('./order-lock', () => ({
  lockOrder: jest.fn().mockResolvedValue(true),
}));
jest.mock('./order-events', () => ({
  ...jest.requireActual('./order-events'),
  recordOrderEvent: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./order-line-units', () => ({
  ...jest.requireActual('./order-line-units'),
  returnLineStock: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./sales-journal', () => ({
  ...jest.requireActual('./sales-journal'),
  postSale: jest.fn().mockResolvedValue(undefined),
  postPosReturn: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./pos-payments', () => ({
  ...jest.requireActual('./pos-payments'),
  recordPosPayments: jest.fn(),
}));
jest.mock('./order-refund', () => ({
  ...jest.requireActual('./order-refund'),
  recordRefund: jest.fn(),
  resolveRefund: jest.fn(),
}));
jest.mock('./payment-cancel', () => ({
  ...jest.requireActual('./payment-cancel'),
  cancelCounterQr: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./payment-status', () => ({
  ...jest.requireActual('./payment-status'),
  syncOrderPaymentStatus: jest.fn().mockResolvedValue(undefined),
}));

const codeOf = (error: unknown) =>
  (error as ConflictException).getResponse() as {
    code: string;
    message: string;
  };

// Sheet Excel "Orders" - updateStatus (UTC025-UTC034) và payOffline (UTC035-UTC041).
describe('Excel sheet Orders - updateStatus / payOffline', () => {
  const TENANT = 'T1';
  const owner = { userId: 'U2', systemRole: 'TENANT_OWNER' } as never;
  const cashier = {
    userId: 'U1',
    branchId: 'BR-01',
    systemRole: 'STAFF',
    permissions: new Set(),
  } as never;

  let prisma: any;
  let tx: any;
  let inventory: { adjustStock: jest.Mock };
  let invoices: Record<string, jest.Mock>;
  let realtime: { emitToRoom: jest.Mock; emitToRoomExcept: jest.Mock };
  let service: OrderService;

  const order = (over: Record<string, unknown> = {}) => ({
    id: 'O1',
    code: 'ORD1A2B3C',
    tenantId: TENANT,
    branchId: 'BR-01',
    userId: 'U1',
    status: 'PENDING',
    fulfillmentType: 'TAKEAWAY',
    paymentMethod: 'CASH',
    paymentStatus: 'UNPAID',
    paymentReference: 'ORD1A2B3C',
    grandTotal: 200000,
    depositAmount: 0,
    customerPay: null,
    change: null,
    discountValue: 0,
    items: [
      {
        id: 'L1',
        lineType: 'PRODUCT',
        productItemId: 'PI-01',
        quantity: 3,
        unitPrice: 1,
        discountAmount: 0,
      },
      {
        id: 'L2',
        lineType: 'PRODUCT',
        productItemId: 'PI-02',
        quantity: 1,
        unitPrice: 1,
        discountAmount: 0,
      },
    ],
    payments: [],
    appliedPromotions: [],
    ...over,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (lockOrder as jest.Mock).mockResolvedValue(true);
    (recordPosPayments as jest.Mock).mockResolvedValue({
      paymentId: 'PAY1',
      change: 0,
      changePaymentId: null,
    });
    tx = {
      order: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn(),
      },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    prisma = {
      order: { findFirst: jest.fn() },
      $transaction: jest.fn().mockImplementation((fn) => fn(tx)),
    };
    inventory = { adjustStock: jest.fn().mockResolvedValue(undefined) };
    invoices = {
      ensurePending: jest.fn().mockResolvedValue(undefined),
      issueForOrder: jest.fn().mockResolvedValue(undefined),
      voidPending: jest.fn().mockResolvedValue(undefined),
      adjustForReturn: jest.fn().mockResolvedValue(undefined),
    };
    realtime = { emitToRoom: jest.fn(), emitToRoomExcept: jest.fn() };
    service = new OrderService(
      prisma,
      inventory as never,
      {} as never,
      realtime as never,
      {} as never,
      {} as never,
      invoices as never,
      { serialItemIds: jest.fn().mockResolvedValue(new Set()) } as never,
    );
  });

  /** Đơn đọc lần đầu là `before`, đọc lại trong transaction là `after`. */
  const given = (before: Record<string, unknown>, after = before) => {
    prisma.order.findFirst.mockResolvedValue(order(before));
    tx.order.findUniqueOrThrow.mockResolvedValue(order(after));
  };

  describe('updateStatus', () => {
    it('UTC025: a pending SePay sale cannot be completed by changing its status', async () => {
      given({ status: 'PENDING', paymentMethod: 'SEPAY' });
      const run = service.updateStatus(owner, TENANT, 'O1', 'COMPLETED');
      await expect(run).rejects.toThrow(ConflictException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_USE_PAY_OFFLINE');
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(postSale).not.toHaveBeenCalled();
    });

    it('UTC026: PENDING to CANCELLED returns the stock of every line and writes no refund', async () => {
      given({ status: 'PENDING' }, { status: 'CANCELLED' });
      const res = await service.updateStatus(owner, TENANT, 'O1', 'CANCELLED');
      expect(res.status).toBe('CANCELLED');
      expect(returnLineStock).toHaveBeenCalledTimes(2);
      expect(returnLineStock).toHaveBeenCalledWith(
        tx,
        inventory,
        expect.anything(),
        expect.objectContaining({
          productItemId: 'PI-01',
          toLocationId: 'BR-01',
          quantity: 3,
          eventType: 'SALE_REVERSAL',
        }),
      );
      expect(returnLineStock).toHaveBeenCalledWith(
        tx,
        inventory,
        expect.anything(),
        expect.objectContaining({ productItemId: 'PI-02', quantity: 1 }),
      );
      expect(invoices.voidPending).toHaveBeenCalledWith(tx, 'O1');
      expect(recordRefund).not.toHaveBeenCalled();
    });

    it('UTC027: COMPLETED to RETURNED returns the stock and posts a refund of the grand total', async () => {
      given(
        { status: 'COMPLETED', grandTotal: 500000 },
        { status: 'RETURNED', grandTotal: 500000 },
      );
      (resolveRefund as jest.Mock).mockReturnValue({
        held: 500000,
        amount: 500000,
        method: 'CASH',
        refundOfPaymentId: 'PAY1',
      });
      (recordRefund as jest.Mock).mockResolvedValue({ paymentId: 'REF1' });
      const res = await service.updateStatus(owner, TENANT, 'O1', 'RETURNED');
      expect(res.status).toBe('RETURNED');
      expect(returnLineStock).toHaveBeenCalledTimes(2);
      expect(recordRefund).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          amount: 500000,
          method: 'CASH',
          reason: 'POS_RETURN',
          description: 'Trả hàng đơn ORD1A2B3C',
        }),
      );
      expect(invoices.adjustForReturn).toHaveBeenCalledWith(
        tx,
        'O1',
        'Trả hàng đơn ORD1A2B3C',
        'U2',
      );
      expect(postPosReturn).toHaveBeenCalledTimes(1);
      expect(recordOrderEvent).toHaveBeenCalledWith(
        tx,
        expect.anything(),
        expect.objectContaining({
          type: 'STATUS_CHANGED',
          fromStatus: 'COMPLETED',
          toStatus: 'RETURNED',
          metadata: { refundAmount: 500000, paymentId: 'REF1' },
        }),
      );
    });

    it.each([
      ['UTC028', 'PENDING', 'RETURNED'],
      ['UTC029', 'COMPLETED', 'CANCELLED'],
      ['UTC030', 'CANCELLED', 'COMPLETED'],
      ['UTC031', 'RETURNED', 'COMPLETED'],
    ])('%s: %s to %s is not an allowed transition', async (_id, from, to) => {
      given({ status: from });
      const run = service.updateStatus(owner, TENANT, 'O1', to);
      await expect(run).rejects.toThrow(ConflictException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_STATUS_TRANSITION_INVALID');
        expect(codeOf(error).message).toBe(
          `An order cannot move from ${from} to ${to}`,
        );
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('UTC032: unknown order id', async () => {
      prisma.order.findFirst.mockResolvedValue(null);
      const run = service.updateStatus(owner, TENANT, 'nope', 'COMPLETED');
      await expect(run).rejects.toThrow(NotFoundException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_NOT_FOUND');
        expect(codeOf(error).message).toBe('Order not found');
      });
    });

    it('UTC033: an order of another branch is refused for a branch-scoped cashier', async () => {
      given({ status: 'PENDING', branchId: 'BR-02' });
      const run = service.updateStatus(cashier, TENANT, 'O1', 'CANCELLED');
      await expect(run).rejects.toThrow(ForbiddenException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_BRANCH_DENIED');
        expect(codeOf(error).message).toBe(
          'This order does not belong to your branch',
        );
      });
    });

    it('UTC034: a concurrent status change applies no side effect', async () => {
      given({ status: 'PENDING' });
      tx.order.updateMany.mockResolvedValue({ count: 0 });
      const run = service.updateStatus(owner, TENANT, 'O1', 'CANCELLED');
      await expect(run).rejects.toThrow(ConflictException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_STATUS_CONFLICT');
        expect(codeOf(error).message).toBe(
          'The order status has just changed, please reload',
        );
      });
      expect(returnLineStock).not.toHaveBeenCalled();
      expect(recordRefund).not.toHaveBeenCalled();
      expect(invoices.voidPending).not.toHaveBeenCalled();
    });
  });

  describe('payOffline', () => {
    const pending = { status: 'PENDING', paymentMethod: 'SEPAY' };
    const pay = (dto: Record<string, unknown> = {}) =>
      service.payOffline(owner, TENANT, 'O1', 'U2', dto);

    /** Lần đọc đầu trong transaction là số liệu hiện tại, lần sau là đơn trả về. */
    const givenPending = (after: Record<string, unknown> = pending) => {
      prisma.order.findFirst.mockResolvedValue(order(pending));
      tx.order.findUniqueOrThrow
        .mockResolvedValueOnce(order(pending))
        .mockResolvedValue(order(after));
    };

    it('UTC035: without customerPay the order is settled in cash for exactly the total', async () => {
      givenPending({ ...pending, status: 'COMPLETED' });
      const res = await pay();
      expect(tx.order.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'O1',
          tenantId: TENANT,
          status: 'PENDING',
          paymentMethod: 'SEPAY',
        },
        data: expect.objectContaining({
          status: 'COMPLETED',
          paymentMethod: 'CASH',
          customerPay: 200000,
          change: 0,
        }),
      });
      expect(recordPosPayments).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          method: 'CASH',
          amountDue: 200000,
          customerPay: 200000,
          kind: 'FULL',
          actorId: 'U2',
        }),
      );
      expect(postSale).toHaveBeenCalledTimes(1);
      expect(invoices.issueForOrder).toHaveBeenCalledWith(tx, 'O1', 'U2');
      expect(realtime.emitToRoom).toHaveBeenCalledWith(
        `tenant:${TENANT}`,
        'order:paid',
        expect.objectContaining({ orderId: 'O1', paymentMethod: 'CASH' }),
      );
      expect(res.status).toBe('COMPLETED');
    });

    it('UTC036: an overpayment returns change', async () => {
      givenPending();
      await pay({ customerPay: 250000, paymentMethod: 'CASH' });
      expect(tx.order.updateMany.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ customerPay: 250000, change: 50000 }),
      );
    });

    it('UTC037: paying exactly the total gives no change', async () => {
      givenPending();
      await pay({ customerPay: 200000 });
      expect(tx.order.updateMany.mock.calls[0][0].data.change).toBe(0);
    });

    it('UTC038: one dong short is refused', async () => {
      givenPending();
      const run = pay({ customerPay: 199999 });
      await expect(run).rejects.toThrow(BadRequestException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_CUSTOMER_PAY_TOO_LOW');
        expect(codeOf(error).message).toBe(
          'The customer paid 199999, which is less than the 200000 due',
        );
      });
      expect(tx.order.updateMany).not.toHaveBeenCalled();
    });

    it('UTC039: an already completed order cannot be settled again', async () => {
      given({ status: 'COMPLETED', paymentMethod: 'SEPAY' });
      const run = pay();
      await expect(run).rejects.toThrow(ConflictException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_NOT_PENDING_SEPAY');
        expect(codeOf(error).message).toBe(
          'This order is no longer awaiting SePay payment',
        );
      });
    });

    it('UTC040: a pending cash order is not a SePay order', async () => {
      given({ status: 'PENDING', paymentMethod: 'CASH' });
      const run = pay();
      await expect(run).rejects.toThrow(ConflictException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_NOT_PENDING_SEPAY');
      });
    });

    it('UTC041: an order paid by the webhook meanwhile is refused', async () => {
      givenPending();
      tx.order.updateMany.mockResolvedValue({ count: 0 });
      const run = pay();
      await expect(run).rejects.toThrow(ConflictException);
      await run.catch((error) => {
        expect(codeOf(error).code).toBe('ORDER_PAYMENT_CONFLICT');
        expect(codeOf(error).message).toBe(
          'This order has just been paid or cancelled, please reload',
        );
      });
      expect(postSale).not.toHaveBeenCalled();
    });
  });
});
