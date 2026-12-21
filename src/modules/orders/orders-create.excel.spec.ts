import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OrderService } from './orders.service';
import { OrderPricingService } from './order-pricing.service';
import { requireTenantBanking } from './tenant-banking';
import { openPosQrPayment, recordPosPayments } from './pos-payments';
import { postSale } from './sales-journal';
import {
  decideSepayTransfer,
  rejectLateSepayTransfer,
  SepayClaimLost,
} from './sepay-qr';
import { processSepayTransfer } from './sepay-settlement';

// createPosSale chỉ được kiểm phần điều phối; các hàm ghi sổ có spec riêng.
jest.mock('./tenant-banking', () => ({ requireTenantBanking: jest.fn() }));
jest.mock('./order-combo', () => ({
  ...jest.requireActual('./order-combo'),
  expandCombos: jest.fn().mockResolvedValue([]),
}));
jest.mock('./pos-payments', () => ({
  ...jest.requireActual('./pos-payments'),
  recordPosPayments: jest.fn().mockResolvedValue({
    paymentId: 'PAY1',
    change: 0,
    changePaymentId: null,
  }),
  openPosQrPayment: jest.fn().mockResolvedValue({
    expiresAt: new Date('2030-01-01'),
    createdAt: new Date(),
  }),
}));
jest.mock('./sales-journal', () => ({
  ...jest.requireActual('./sales-journal'),
  postSale: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./order-events', () => ({
  ...jest.requireActual('./order-events'),
  recordOrderEvent: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./sepay-qr', () => ({
  ...jest.requireActual('./sepay-qr'),
  sepayQrView: jest.fn().mockReturnValue({
    qrUrl: 'https://qr.example/x.png',
    expiresAt: new Date('2030-01-01T00:00:00Z'),
  }),
  rejectLateSepayTransfer: jest.fn(),
}));

const bodyOf = (error: unknown) =>
  (error as NotFoundException).getResponse() as {
    code: string;
    message: string;
  };

async function expectRejects(
  run: Promise<unknown>,
  type: new (...args: never[]) => Error,
  message: string,
) {
  let caught: unknown;
  try {
    await run;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(type);
  expect(bodyOf(caught).message).toBe(message);
}

// Sheet Excel "Orders" - createPosSale (UTC001-UTC013).
describe('Excel sheet Orders - createPosSale', () => {
  const T = 'T1';
  const owner = { userId: 'U1', systemRole: 'TENANT_OWNER' } as never;
  const cashier = {
    userId: 'U2',
    branchId: 'BR-01',
    systemRole: 'STAFF',
    permissions: new Set(),
  } as never;
  const BANKING = {
    bankingBankName: 'VCB',
    bankingAccountNumber: '999',
    bankingAccountName: 'IKIOT',
  };

  let prisma: any;
  let tx: any;
  let inventory: Record<string, jest.Mock>;
  let invoices: Record<string, jest.Mock>;
  let service: OrderService;

  const variant = (over: Record<string, unknown> = {}) => ({
    id: 'PI-01',
    sku: 'SKU-01',
    productName: 'Ghế xoay Ergo',
    retailPrice: 199000,
    vat: 0,
    itemType: 'PRODUCT',
    ...over,
  });
  const dto = (over: Record<string, unknown> = {}) =>
    ({
      branchId: 'BR-01',
      paymentMethod: 'CASH',
      items: [{ productItemId: 'PI-01', quantity: 1 }],
      ...over,
    }) as never;
  const created = (over: Record<string, unknown> = {}) => ({
    id: 'O1',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    items: [
      {
        id: 'L1',
        productItemId: 'PI-01',
        lineType: 'PRODUCT',
        quantity: 1,
        sku: 'SKU-01',
      },
    ],
    ...over,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (requireTenantBanking as jest.Mock).mockResolvedValue(BANKING);
    tx = {
      order: {
        create: jest.fn().mockResolvedValue(created()),
        findUniqueOrThrow: jest.fn().mockResolvedValue(created()),
      },
      // Két đang mở, đủ tiền thối (lockOpenDrawer đọc phiên rồi số dư).
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'S1', balance: 1000000 }]),
    };
    prisma = {
      branch: { findFirst: jest.fn().mockResolvedValue({ id: 'BR-01' }) },
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'CUS-1' }) },
      productItem: { findMany: jest.fn().mockResolvedValue([variant()]) },
      $transaction: jest.fn().mockImplementation((fn) => fn(tx)),
    };
    inventory = {
      deductStock: jest.fn().mockResolvedValue({ id: 'INV1' }),
      lowStockCrossing: jest.fn().mockReturnValue(null),
      notifyLowStock: jest.fn().mockResolvedValue(undefined),
    };
    invoices = {
      ensurePending: jest.fn().mockResolvedValue(undefined),
      issueForOrder: jest.fn().mockResolvedValue(undefined),
    };
    const pricing = new OrderPricingService(prisma, {} as never);
    service = new OrderService(
      prisma,
      inventory as never,
      {} as never,
      {} as never,
      {
        generateOrderReference: jest.fn().mockReturnValue('ORD1A2B3C'),
      } as never,
      pricing,
      invoices as never,
      { serialItemIds: jest.fn().mockResolvedValue(new Set()) } as never,
    );
    jest.spyOn(service, 'resolveWalkInCustomer').mockResolvedValue('WALKIN');
    jest.spyOn(service as any, 'toResponse').mockImplementation((o) => o);
  });

  it('UTC001: a cashier restricted to one branch cannot create an order for another', async () => {
    await expectRejects(
      service.createPosSale(cashier, T, dto({ branchId: 'BR-02' })),
      ForbiddenException,
      'You can only create orders for your own branch',
    );
  });

  it('UTC002: an unknown branch is not found', async () => {
    prisma.branch.findFirst.mockResolvedValue(null);
    await expectRejects(
      service.createPosSale(owner, T, dto({ branchId: 'BR-99' })),
      NotFoundException,
      'Branch not found',
    );
  });

  it('UTC003: an unknown customer is not found', async () => {
    prisma.customer.findFirst.mockResolvedValue(null);
    await expectRejects(
      service.createPosSale(owner, T, dto({ customerId: 'CUS-999' })),
      NotFoundException,
      'Customer not found',
    );
  });

  it('UTC004: SePay payment needs the shop bank details', async () => {
    (requireTenantBanking as jest.Mock).mockRejectedValue(
      new BadRequestException({
        code: 'TENANT_BANKING_NOT_CONFIGURED',
        message:
          'This shop has not configured its bank details for SePay payments',
      }),
    );
    await expectRejects(
      service.createPosSale(owner, T, dto({ paymentMethod: 'SEPAY' })),
      BadRequestException,
      'This shop has not configured its bank details for SePay payments',
    );
  });

  it('UTC005: a customer who pays less than the total is refused', async () => {
    await expectRejects(
      service.createPosSale(owner, T, dto({ customerPay: 150000 })),
      BadRequestException,
      'The customer paid 150000, which is less than the 199000 due',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('UTC006: paying exactly the total gives no change', async () => {
    await service.createPosSale(owner, T, dto({ customerPay: 199000 }));
    expect(tx.order.create.mock.calls[0][0].data.change).toBe(0);
  });

  it('UTC007: paying 200000 for 199000 gives 1000 change', async () => {
    await service.createPosSale(owner, T, dto({ customerPay: 200000 }));
    expect(tx.order.create.mock.calls[0][0].data.change).toBe(1000);
  });

  it('UTC008: a SePay sale without customerPay is PENDING with no change', async () => {
    await service.createPosSale(
      owner,
      T,
      dto({ paymentMethod: 'SEPAY', branchId: 'BR-01' }),
    );
    const data = tx.order.create.mock.calls[0][0].data;
    expect(data.status).toBe('PENDING');
    expect(data.change).toBeNull();
  });

  it('UTC009: a cash sale is COMPLETED at once', async () => {
    await service.createPosSale(owner, T, dto({ paymentMethod: 'CASH' }));
    expect(tx.order.create.mock.calls[0][0].data.status).toBe('COMPLETED');
  });

  it('UTC010: a SePay sale waits for the transfer (PENDING)', async () => {
    await service.createPosSale(owner, T, dto({ paymentMethod: 'SEPAY' }));
    expect(tx.order.create.mock.calls[0][0].data.status).toBe('PENDING');
  });

  it('UTC011: selling more than the branch holds is refused', async () => {
    inventory.deductStock.mockRejectedValue(
      new BadRequestException({
        code: 'INSUFFICIENT_STOCK',
        message: 'Not enough stock for PI-02: 5 needed, 2 left',
      }),
    );
    await expectRejects(
      service.createPosSale(
        owner,
        T,
        dto({ items: [{ productItemId: 'PI-01', quantity: 5 }] }),
      ),
      BadRequestException,
      'Not enough stock for PI-02: 5 needed, 2 left',
    );
  });

  it('UTC012: a cash sale records the payment and the sale journal once', async () => {
    await service.createPosSale(owner, T, dto({ paymentMethod: 'CASH' }));
    expect(recordPosPayments).toHaveBeenCalledTimes(1);
    expect(postSale).toHaveBeenCalledTimes(1);
    expect(inventory.deductStock).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ productItemId: 'PI-01', locationId: 'BR-01' }),
    );
    expect(invoices.issueForOrder).toHaveBeenCalledWith(tx, 'O1', 'U1');
  });

  it('UTC013: a SePay sale opens a QR payment and writes no sale journal yet', async () => {
    await service.createPosSale(owner, T, dto({ paymentMethod: 'SEPAY' }));
    expect(recordPosPayments).not.toHaveBeenCalled();
    expect(postSale).not.toHaveBeenCalled();
    expect(openPosQrPayment).toHaveBeenCalledTimes(1);
    expect(invoices.issueForOrder).not.toHaveBeenCalled();
  });
});

// Sheet Excel "Orders" - OrderPricingService (UTC014-UTC024).
describe('Excel sheet Orders - OrderPricingService', () => {
  const T = 'T1';
  let prisma: any;
  let promotions: { calculate: jest.Mock };
  let pricing: OrderPricingService;

  const variant = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    sku: id,
    productName: `Hàng ${id}`,
    retailPrice: 100000,
    vat: 0,
    itemType: 'PRODUCT',
    ...over,
  });

  beforeEach(() => {
    prisma = { productItem: { findMany: jest.fn().mockResolvedValue([]) } };
    promotions = { calculate: jest.fn() };
    pricing = new OrderPricingService(prisma, promotions as never);
  });

  it('UTC014: an unknown product item is refused', async () => {
    await expectRejects(
      pricing.priceLines(T, [{ productItemId: 'PI-INVALID', quantity: 1 }]),
      NotFoundException,
      'Product item not found in this order',
    );
  });

  it('UTC015: a line discount above the line total is refused', async () => {
    prisma.productItem.findMany.mockResolvedValue([variant('PI-03')]);
    await expectRejects(
      pricing.priceLines(T, [
        { productItemId: 'PI-03', quantity: 1, discountAmount: 100001 },
      ]),
      BadRequestException,
      'A discount of 100001 exceeds the line total for PI-03 (100000)',
    );
  });

  it('UTC016: a line discount equal to the line total is accepted and zeroes the line', async () => {
    prisma.productItem.findMany.mockResolvedValue([variant('PI-03')]);
    const [line] = await pricing.priceLines(T, [
      { productItemId: 'PI-03', quantity: 1, discountAmount: 100000 },
    ]);
    expect(pricing.lineTotalOf(line)).toBe(0);
  });

  it('UTC017: an order discount of 0 is refused', async () => {
    prisma.productItem.findMany.mockResolvedValue([variant('PI-01')]);
    await expectRejects(
      pricing.priceOrder(T, {
        branchId: 'BR-01',
        items: [{ productItemId: 'PI-01', quantity: 1 }],
        discountType: 'ORDER',
        discountValue: 0,
      }),
      BadRequestException,
      'An order-level discount needs a discountValue greater than 0',
    );
  });

  it('UTC018: an order discount without a value is refused', async () => {
    prisma.productItem.findMany.mockResolvedValue([variant('PI-01')]);
    await expectRejects(
      pricing.priceOrder(T, {
        branchId: 'BR-01',
        items: [{ productItemId: 'PI-01', quantity: 1 }],
        discountType: 'ORDER',
      }),
      BadRequestException,
      'An order-level discount needs a discountValue greater than 0',
    );
  });

  it('UTC019: an order discount cannot be combined with a promotion', async () => {
    prisma.productItem.findMany.mockResolvedValue([variant('PI-01')]);
    await expectRejects(
      pricing.priceOrder(T, {
        branchId: 'BR-01',
        items: [{ productItemId: 'PI-01', quantity: 1 }],
        appliedPromotions: [{ promotionId: 'PROMO-01' }],
        discountType: 'ORDER',
        discountValue: 5000,
      }),
      BadRequestException,
      'An order cannot carry both an order-level discount and a promotion',
    );
  });

  it('UTC020: a promotion breakdown shorter than the order lines is refused', async () => {
    prisma.productItem.findMany.mockResolvedValue([
      variant('PI-10'),
      variant('PI-11'),
    ]);
    promotions.calculate.mockResolvedValue({
      itemBreakdown: [{ productItemId: 'PI-10', discountAmount: 1000 }],
      appliedPromotions: [],
      totalDiscount: 1000,
    });
    await expectRejects(
      pricing.priceOrder(T, {
        branchId: 'BR-01',
        items: [
          { productItemId: 'PI-10', quantity: 1 },
          { productItemId: 'PI-11', quantity: 2 },
        ],
        appliedPromotions: [{ promotionId: 'PROMO-01' }],
      }),
      BadRequestException,
      'The discount could not be matched to the order lines',
    );
  });

  const lines = [{ quantity: 2, unitPrice: 50000, discountAmount: 20000 }];

  it('UTC021: without an order discount the total is the sum of the lines after line discounts', () => {
    expect(pricing.grandTotalOf(lines, null, 0)).toBe(80000);
  });

  it('UTC022: an order discount larger than the lines is capped so the total is 0', () => {
    expect(pricing.grandTotalOf(lines, 'ORDER', 200000)).toBe(0);
  });

  it('UTC023: a negative order discount is treated as 0', () => {
    expect(pricing.grandTotalOf(lines, 'ORDER', -50000)).toBe(80000);
  });

  it('UTC024: a promotion discount is already inside the lines and is not subtracted twice', () => {
    expect(pricing.grandTotalOf(lines, 'PROMOTION', 15000)).toBe(80000);
  });
});

// Sheet Excel "Orders" - processSepayTransfer (UTC055-UTC059): thay completeSepayOrder cũ.
describe('Excel sheet Orders - SePay transfer settlement', () => {
  const T = 'T1';
  let prisma: any;
  let logger: { warn: jest.Mock };
  const transfer = (amount: number) => ({
    sepayTransactionId: 'TX1',
    dedupeKey: 'id:TX1',
    amount,
    accountNumber: '999',
    content: 'ORD000001',
    bankReferenceCode: 'FT1',
    transactionDate: null,
  });
  const payment = (over: Record<string, any> = {}) => ({
    id: 'PAY1',
    amount: 150000,
    requestedAmount: 150000,
    status: 'PENDING',
    sepayTransactionId: null,
    expiresAt: new Date('2099-01-01'),
    createdAt: new Date('2026-01-01'),
    order: {
      id: 'O1',
      code: 'ORD000001',
      status: 'PENDING',
      fulfillmentType: 'TAKEAWAY',
      paymentStatus: 'UNPAID',
      assigneeId: null,
      branchId: 'BR-01',
      userId: 'U1',
      paymentReference: 'ORD000001',
    },
    ...over,
  });
  const run = (amount: number) =>
    processSepayTransfer(
      {
        prisma,
        notifications: {} as never,
        invoices: {} as never,
        logger: logger as never,
      },
      {
        tenantId: T,
        reference: 'ORD000001',
        transfer: transfer(amount),
        scope: 'DELIVERY',
        now: new Date('2026-01-02'),
      },
    );

  beforeEach(() => {
    jest.clearAllMocks();
    logger = { warn: jest.fn() };
    (rejectLateSepayTransfer as jest.Mock).mockResolvedValue({
      message: 'rejected',
    });
    prisma = {
      sepayTransaction: { findFirst: jest.fn().mockResolvedValue(null) },
      payment: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    };
  });

  it('UTC055: a transfer that is short of the amount due is settled as partial', () => {
    expect(
      decideSepayTransfer({
        expired: false,
        waiting: true,
        amountDue: 150000,
        transferAmount: 149999,
        rejectReason: 'ORDER_NOT_WAITING' as never,
      }),
    ).toEqual({ action: 'SETTLE', late: false, partial: true });
  });

  it('UTC056: no payment carries this reference, so the transfer is not ours', async () => {
    await expect(run(150000)).resolves.toEqual({ kind: 'NOT_OURS' });
  });

  it('UTC057: an order already completed rejects the transfer so it can be refunded', async () => {
    prisma.payment.findFirst.mockResolvedValue(
      payment({ order: { ...payment().order, status: 'COMPLETED' } }),
    );
    const res = await run(150000);
    expect(res).toEqual({ kind: 'REJECTED', message: 'rejected' });
    expect(rejectLateSepayTransfer).toHaveBeenCalledWith(
      prisma,
      expect.anything(),
      logger,
      expect.objectContaining({ reason: 'ALREADY_PAID' }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('UTC058: the lookup is restricted to the caller tenant', async () => {
    await run(150000);
    expect(prisma.payment.findFirst.mock.calls[0][0].where.tenantId).toBe(T);
    expect(
      prisma.sepayTransaction.findFirst.mock.calls[0][0].where.tenantId,
    ).toBe(T);
  });

  it('UTC059: an order completed by another request meanwhile is re-read and rejected', async () => {
    prisma.payment.findFirst
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(
        payment({ order: { ...payment().order, status: 'COMPLETED' } }),
      );
    prisma.$transaction.mockRejectedValueOnce(new SepayClaimLost());
    const res = await run(150000);
    expect(res.kind).toBe('REJECTED');
    expect(prisma.payment.findFirst).toHaveBeenCalledTimes(2);
  });
});
