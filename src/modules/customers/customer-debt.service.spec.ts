import { BadRequestException, ConflictException } from '@nestjs/common';
import { ErrorCode } from '../../common/errors/error-codes';
import { CustomerDebtService, refundableFor } from './customer-debt.service';

const actor = { source: 'SYSTEM' } as const;

type Row = Record<string, unknown>;

/** Tx giả: chỉ giữ những gì service gọi. */
function makeTx(opts: {
  order?: Row;
  sale?: number | null;
  chargeExists?: boolean;
  orders?: Row[];
  customerDebt?: number;
}) {
  const state = { customerDebt: opts.customerDebt ?? 0 };
  const entries: Row[] = [];
  const payments: Row[] = [];
  const orderUpdates: { id: string; data: Row }[] = [];
  const orders = opts.orders ?? [];
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'x' }]),
    order: {
      findUnique: jest.fn().mockResolvedValue(opts.order ?? null),
      findMany: jest.fn().mockImplementation((args: { select: Row }) => {
        return Promise.resolve(
          args.select.code ? orders : orders.map((o) => ({ id: o.id })),
        );
      }),
      update: jest
        .fn()
        .mockImplementation((a: { where: { id: string }; data: Row }) => {
          orderUpdates.push({ id: a.where.id, data: a.data });
          return Promise.resolve({});
        }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        grandTotal: 0,
        depositAmount: 0,
        paymentStatus: 'UNPAID',
        payments: [],
      }),
    },
    salesJournalEntry: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          opts.sale == null ? null : { totalAmount: opts.sale },
        ),
    },
    customerDebtEntry: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.chargeExists ? { id: 'e' } : null),
      create: jest.fn().mockImplementation((a: { data: Row }) => {
        entries.push(a.data);
        return Promise.resolve({});
      }),
    },
    customer: {
      findFirst: jest.fn().mockResolvedValue({ id: 'c1' }),
      update: jest
        .fn()
        .mockImplementation(
          (a: { data: { outstandingDebt: Record<string, number> } }) => {
            const d = a.data.outstandingDebt;
            state.customerDebt += d.increment ?? -(d.decrement ?? 0);
            return Promise.resolve({ outstandingDebt: state.customerDebt });
          },
        ),
      updateMany: jest
        .fn()
        .mockImplementation(
          (a: {
            where: { outstandingDebt: { gte: number } };
            data: { outstandingDebt: { decrement: number } };
          }) => {
            if (state.customerDebt < a.where.outstandingDebt.gte)
              return Promise.resolve({ count: 0 });
            state.customerDebt -= a.data.outstandingDebt.decrement;
            return Promise.resolve({ count: 1 });
          },
        ),
      findUniqueOrThrow: jest
        .fn()
        .mockImplementation(() =>
          Promise.resolve({ outstandingDebt: state.customerDebt }),
        ),
    },
    payment: {
      create: jest.fn().mockImplementation((a: { data: Row }) => {
        const p = { ...a.data, id: `pay${payments.length + 1}` };
        payments.push(p);
        return Promise.resolve(p);
      }),
    },
    cashFlow: {
      create: jest
        .fn()
        .mockImplementation((a: { data: Row }) =>
          Promise.resolve({ id: `cf${payments.length}`, ...a.data }),
        ),
    },
    orderEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  return { tx, state, entries, payments, orderUpdates };
}

const creditOrder = (extra: Row = {}): Row => ({
  id: 'o1',
  tenantId: 't1',
  code: 'ORD1',
  branchId: 'b1',
  customerId: 'c1',
  paymentTerms: 'CREDIT',
  grandTotal: 1000,
  depositAmount: 0,
  debtOutstanding: 0,
  payments: [],
  ...extra,
});

const service = new CustomerDebtService({} as never);

describe('CustomerDebtService.charge', () => {
  it('charges SALE total minus money received', async () => {
    const m = makeTx({
      order: creditOrder({
        payments: [{ kind: 'DEPOSIT', status: 'PAID', amount: 800 }],
      }),
      sale: 1000,
    });
    const r = await service.charge(m.tx as never, { orderId: 'o1', actor });
    expect(r.charged).toBe(200);
    expect(m.orderUpdates[0].data).toEqual({
      debtAmount: 200,
      debtOutstanding: 200,
    });
    expect(m.entries).toHaveLength(1);
    expect(m.entries[0]).toMatchObject({
      entryType: 'CHARGE',
      amount: 200,
      balanceAfter: 200,
      branchId: 'b1',
      referenceCode: 'ORD1',
    });
    expect(m.tx.orderEvent.create).toHaveBeenCalledTimes(1);
  });

  it('is idempotent when a CHARGE already exists', async () => {
    const m = makeTx({ order: creditOrder(), sale: 1000, chargeExists: true });
    const r = await service.charge(m.tx as never, { orderId: 'o1', actor });
    expect(r.charged).toBe(0);
    expect(m.entries).toHaveLength(0);
    expect(m.state.customerDebt).toBe(0);
  });

  it('skips normal orders, orders without SALE and fully paid orders', async () => {
    const normal = makeTx({
      order: creditOrder({ paymentTerms: 'NORMAL' }),
      sale: 1000,
    });
    expect(
      (await service.charge(normal.tx as never, { orderId: 'o1', actor }))
        .charged,
    ).toBe(0);
    const noSale = makeTx({ order: creditOrder(), sale: null });
    expect(
      (await service.charge(noSale.tx as never, { orderId: 'o1', actor }))
        .charged,
    ).toBe(0);
    const paid = makeTx({
      order: creditOrder({
        payments: [{ kind: 'FULL', status: 'PAID', amount: 1000 }],
      }),
      sale: 1000,
    });
    expect(
      (await service.charge(paid.tx as never, { orderId: 'o1', actor }))
        .charged,
    ).toBe(0);
    expect(paid.entries).toHaveLength(0);
  });
});

describe('CustomerDebtService.recordReturn', () => {
  it('offsets the whole return when debt is larger', async () => {
    const m = makeTx({
      order: creditOrder({ debtOutstanding: 200 }),
      customerDebt: 200,
    });
    const r = await service.recordReturn(m.tx as never, {
      orderId: 'o1',
      orderReturnId: 'r1',
      returnTotal: -100,
      actor,
    });
    expect(r.debtOffset).toBe(100);
    expect(m.entries[0]).toMatchObject({
      entryType: 'RETURN',
      amount: -100,
      balanceAfter: 100,
      orderReturnId: 'r1',
    });
  });

  it('offsets at most the remaining debt (example C)', async () => {
    const m = makeTx({
      order: creditOrder({ debtOutstanding: 2 }),
      customerDebt: 2,
    });
    const r = await service.recordReturn(m.tx as never, {
      orderId: 'o1',
      orderReturnId: 'r1',
      returnTotal: -5,
      actor,
    });
    expect(r.debtOffset).toBe(2);
    expect(m.state.customerDebt).toBe(0);
  });

  it('does nothing when there is no debt left', async () => {
    const m = makeTx({ order: creditOrder({ debtOutstanding: 0 }) });
    const r = await service.recordReturn(m.tx as never, {
      orderId: 'o1',
      orderReturnId: null,
      returnTotal: -5,
      actor,
    });
    expect(r.debtOffset).toBe(0);
    expect(m.entries).toHaveLength(0);
  });
});

describe('CustomerDebtService.collectInTx', () => {
  const owed = [
    { id: 'o1', code: 'ORD1', branchId: 'b1', debtOutstanding: 300 },
    { id: 'o2', code: 'ORD2', branchId: 'b1', debtOutstanding: 500 },
  ];
  const base = {
    tenantId: 't1',
    customerId: 'c1',
    method: 'CASH' as const,
    actor,
  };

  it('allocates FIFO across two orders', async () => {
    const m = makeTx({ orders: owed, customerDebt: 800 });
    const r = await service.collectInTx(m.tx as never, {
      ...base,
      amount: 400,
    });
    expect(r.allocations.map((a) => [a.orderId, a.amount])).toEqual([
      ['o1', 300],
      ['o2', 100],
    ]);
    expect(r.customer.outstandingDebt).toBe(400);
    expect(m.entries.map((e) => e.balanceAfter)).toEqual([500, 400]);
    expect(m.payments[0]).toMatchObject({ kind: 'DEBT', status: 'PAID' });
    expect(m.entries[0].paymentId).toBe('pay1');
  });

  it('collects for one chosen order', async () => {
    const m = makeTx({ orders: [owed[1]], customerDebt: 800 });
    const r = await service.collectInTx(m.tx as never, {
      ...base,
      amount: 200,
      orderId: 'o2',
    });
    expect(r.allocations).toHaveLength(1);
    expect(r.allocations[0]).toMatchObject({ orderId: 'o2', amount: 200 });
  });

  it('rejects an order that is not owed', async () => {
    const m = makeTx({ orders: [], customerDebt: 800 });
    await expect(
      service.collectInTx(m.tx as never, { ...base, amount: 1, orderId: 'o9' }),
    ).rejects.toMatchObject({
      response: { code: ErrorCode.CUSTOMER_DEBT_ORDER_NOT_OWED },
    });
    await expect(
      service.collectInTx(m.tx as never, { ...base, amount: 1, orderId: 'o9' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects more than the debt with max', async () => {
    const m = makeTx({ orders: owed, customerDebt: 800 });
    const err = await service
      .collectInTx(m.tx as never, { ...base, amount: 801 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      code: ErrorCode.CUSTOMER_DEBT_PAYMENT_EXCEEDS_DEBT,
      max: 800,
    });
    expect(m.payments).toHaveLength(0);
  });
});

describe('refundableFor (plan 3.4)', () => {
  it('A/B: customer still owes, nothing to refund', () => {
    expect(
      refundableFor({ paymentTerms: 'CREDIT', net: 800, netRevenue: 900 }),
    ).toBe(0);
  });

  it('C: overpaid part of 10tr order with 8tr received, 5tr returned', () => {
    expect(
      refundableFor({ paymentTerms: 'CREDIT', net: 8, netRevenue: 5 }),
    ).toBe(3);
  });

  it('is null for normal orders', () => {
    expect(
      refundableFor({ paymentTerms: 'NORMAL', net: 8, netRevenue: 5 }),
    ).toBeNull();
  });
});
