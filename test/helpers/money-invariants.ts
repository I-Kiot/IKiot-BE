import type { PrismaService } from '../../src/prisma/prisma.service';
import {
  derivePaymentStatus,
  paymentRowsOf,
} from '../../src/modules/orders/payment-status';

/** Kiểm các bất biến của sổ tiền; gọi ở cuối mọi suite đụng tới tiền. */
/** Các kiểm có thể bỏ qua cho suite dựng dữ liệu thẳng vào bảng. */
export interface InvariantOptions {
  skip?: readonly (
    | 'PAID_HAS_CASH_FLOW'
    | 'ORDER_STATUS_DERIVED'
    | 'SEPAY_LEDGER'
    | 'SALES_JOURNAL'
    | 'SUPPLIER_DEBT'
    | 'CUSTOMER_DEBT'
  )[];
}

export async function moneyViolations(
  prisma: PrismaService,
  tenantId: string,
  options: InvariantOptions = {},
): Promise<string[]> {
  const out: string[] = [];
  const skip = new Set(options.skip ?? []);

  // 1. Dòng thu chi của đơn gắn đúng một khoản, cùng số tiền.
  const mismatched = await prisma.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM cash_flows c JOIN payments p ON p.id = c.payment_id
    WHERE c.tenant_id = ${tenantId} AND c.amount <> p.amount`;
  for (const row of mismatched) {
    out.push(`cash_flow ${row.id} amount differs from its payment`);
  }

  // 1b. Hướng thu / chi và quỹ nhất quán (CHECK có sẵn, kiểm lại để thấy rõ khi ai đó nới CHECK).
  const badFund = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM cash_flows
    WHERE tenant_id = ${tenantId}
      AND ((fund = 'BANK') <> (payment_method IS DISTINCT FROM 'CASH'))
      AND NOT (fund = 'OWNER' AND payment_method = 'CASH')`;
  for (const row of badFund)
    out.push(`cash_flow ${row.id} has an inconsistent fund`);

  // 2. Mỗi khoản PAID có đúng một dòng sổ (trừ tiền shipper đang giữ và khoản CHANNEL).
  const unbooked = skip.has('PAID_HAS_CASH_FLOW')
    ? []
    : await prisma.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM payments p
    LEFT JOIN cash_flows c ON c.payment_id = p.id
    WHERE p.tenant_id = ${tenantId} AND p.status = 'PAID' AND p.method <> 'CHANNEL'
      AND c.id IS NULL
      AND NOT (p.method = 'CASH' AND p.kind = 'BALANCE' AND p.remittance_status = 'PENDING')`;
  for (const row of unbooked)
    out.push(`payment ${row.id} is PAID but has no cash flow`);

  // 3. `orders.payment_status` khớp quy tắc suy ra.
  const orders = skip.has('ORDER_STATUS_DERIVED')
    ? []
    : await prisma.order.findMany({
        where: { tenantId },
        select: {
          id: true,
          code: true,
          grandTotal: true,
          depositAmount: true,
          paymentStatus: true,
          payments: { select: { kind: true, status: true, amount: true } },
        },
      });
  for (const order of orders) {
    const derived = derivePaymentStatus(order.grandTotal, paymentRowsOf(order));
    if (derived.status !== order.paymentStatus) {
      out.push(
        `order ${order.code} payment_status ${order.paymentStatus} should be ${derived.status}`,
      );
    }
  }

  // 5. Sổ SePay: dòng đã chốt có khoản PAID, dòng không chốt có đúng một dòng tiền chưa phân bổ.
  if (!skip.has('SEPAY_LEDGER')) {
    const unsettled = await prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM sepay_transactions s
      WHERE s.tenant_id = ${tenantId} AND s.outcome IN ('SETTLED', 'SETTLED_LATE', 'SETTLED_PARTIAL')
        AND NOT EXISTS (
          SELECT 1 FROM payments p
          WHERE p.id = s.payment_id AND p.status = 'PAID' AND p.amount = s.amount)`;
    for (const row of unsettled)
      out.push(
        `sepay ledger ${row.id} is settled but its payment is missing or differs`,
      );
    const unbookedMoney = await prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM sepay_transactions s
      WHERE s.tenant_id = ${tenantId} AND s.outcome IN ('REJECTED', 'UNMATCHED')
        AND (SELECT count(*) FROM cash_flows c
             WHERE c.sepay_ledger_id = s.id AND c.category = 'UNALLOCATED_RECEIPT' AND c.amount = s.amount) <> 1`;
    for (const row of unbookedMoney)
      out.push(
        `sepay ledger ${row.id} carries money that is not booked once as UNALLOCATED_RECEIPT`,
      );
    const settledReceipts = await prisma.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM cash_flows c JOIN sepay_transactions s ON s.id = c.sepay_ledger_id
      WHERE c.tenant_id = ${tenantId} AND c.category = 'UNALLOCATED_RECEIPT' AND s.outcome NOT IN ('REJECTED', 'UNMATCHED')`;
    for (const row of settledReceipts)
      out.push(
        `cash_flow ${row.id} books an already settled transfer as unallocated (counted twice)`,
      );
  }

  // 5b. Sổ SePay nền tảng: ACTIVATED thì hoá đơn PAID đúng số tiền.
  const activatedUnpaid = await prisma.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM platform_sepay_transactions t
    LEFT JOIN subscription_invoices i ON i.id = t.subscription_invoice_id
    WHERE t.tenant_id = ${tenantId} AND t.outcome = 'ACTIVATED'
      AND (i.id IS NULL OR i.status <> 'PAID' OR i.amount_received IS DISTINCT FROM t.amount)`;
  for (const row of activatedUnpaid)
    out.push(
      `platform ledger ${row.id} is ACTIVATED but its invoice is not PAID with that amount`,
    );
  const doubleActivated = await prisma.$queryRaw<{ id: string }[]>`
    SELECT i.id FROM subscription_invoices i
    WHERE i.tenant_id = ${tenantId}
      AND (SELECT count(*) FROM platform_sepay_transactions t
           WHERE t.subscription_invoice_id = i.id AND t.outcome = 'ACTIVATED') > 1`;
  for (const row of doubleActivated)
    out.push(`invoice ${row.id} was activated by more than one transfer`);

  // 5c. Mỗi khoản REFUND trỏ về khoản đã nhận và có người làm.
  const refunds = await prisma.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM payments p
    WHERE p.tenant_id = ${tenantId} AND p.kind = 'REFUND' AND p.status = 'PAID'
      AND (p.refund_of_payment_id IS NULL OR p.created_by IS NULL)`;
  for (const row of refunds)
    out.push(`refund ${row.id} lacks its origin payment or its actor`);

  // 6. Đơn COMPLETED có completed_at (CHECK có sẵn; kiểm lại cho RETURNED, vốn được phép null).
  const noCompletedAt = await prisma.order.count({
    where: { tenantId, status: 'COMPLETED', completedAt: null },
  });
  if (noCompletedAt > 0)
    out.push(`${noCompletedAt} COMPLETED orders lack completed_at`);

  // 6b-8. Sổ doanh thu: đơn COMPLETED có đúng một SALE, tổng dòng khớp bút toán và hoá đơn.
  if (!skip.has('SALES_JOURNAL')) {
    const noSale = await prisma.$queryRaw<{ code: string }[]>`
      SELECT o.code FROM orders o
      WHERE o.tenant_id = ${tenantId} AND o.status = 'COMPLETED'
        AND (SELECT count(*) FROM sales_journal_entries e
             WHERE e.order_id = o.id AND e.entry_type = 'SALE') <> 1`;
    for (const row of noSale)
      out.push(
        `order ${row.code} is COMPLETED without exactly one SALE journal entry`,
      );
    const orphanReturn = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM sales_journal_entries e
      WHERE e.tenant_id = ${tenantId} AND e.entry_type = 'RETURN'
        AND NOT EXISTS (SELECT 1 FROM sales_journal_entries s
                        WHERE s.order_id = e.order_id AND s.entry_type = 'SALE')`;
    for (const row of orphanReturn)
      out.push(`journal RETURN ${row.id} has no SALE for its order`);
    const badLines = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM sales_journal_entries e
      WHERE e.tenant_id = ${tenantId} AND e.entry_type IN ('SALE', 'RETURN')
        AND (e.goods_amount <> COALESCE((SELECT sum(l.amount) FROM sales_journal_lines l WHERE l.entry_id = e.id), 0)
          OR e.cogs_amount <> COALESCE((SELECT sum(l.cogs) FROM sales_journal_lines l WHERE l.entry_id = e.id), 0))`;
    for (const row of badLines)
      out.push(
        `journal entry ${row.id} lines do not add up to its goods / cogs`,
      );
    // VĐ1-a: đơn có delivered_at có đúng một SALE.
    const deliveredNoSale = await prisma.$queryRaw<{ code: string }[]>`
      SELECT o.code FROM orders o
      WHERE o.tenant_id = ${tenantId} AND o.delivered_at IS NOT NULL
        AND (SELECT count(*) FROM sales_journal_entries e
             WHERE e.order_id = o.id AND e.entry_type = 'SALE') <> 1`;
    for (const row of deliveredNoSale)
      out.push(`order ${row.code} has delivered_at without exactly one SALE`);
    // VĐ1-b: đơn có SALE có đúng một hoá đơn bán ISSUED, tổng = SALE total.
    const saleNoInvoice = await prisma.$queryRaw<{ code: string }[]>`
      SELECT o.code FROM orders o
      JOIN sales_journal_entries s ON s.order_id = o.id AND s.entry_type = 'SALE'
      WHERE o.tenant_id = ${tenantId}
        AND (SELECT count(*) FROM invoices i
             WHERE i.order_id = o.id AND i.type = 'SALE' AND i.status = 'ISSUED'
               AND i.total = s.total_amount) <> 1`;
    for (const row of saleNoInvoice)
      out.push(
        `order ${row.code} has a SALE without one ISSUED sale invoice of the same total`,
      );
    // VĐ1-c: ngày ghi SALE = ngày giờ VN của delivered_at.
    const wrongDate = await prisma.$queryRaw<{ code: string }[]>`
      SELECT o.code FROM orders o
      JOIN sales_journal_entries s ON s.order_id = o.id AND s.entry_type = 'SALE'
      WHERE o.tenant_id = ${tenantId} AND o.delivered_at IS NOT NULL
        AND s.business_date <> (o.delivered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;
    for (const row of wrongDate)
      out.push(
        `order ${row.code} SALE business_date differs from delivered_at`,
      );
    const badInvoice = await prisma.$queryRaw<{ id: string }[]>`
      SELECT i.id FROM invoices i
      WHERE i.tenant_id = ${tenantId} AND i.status = 'ISSUED'
        AND i.total <> COALESCE((SELECT sum(l.amount) FROM invoice_lines l WHERE l.invoice_id = i.id), 0)`;
    for (const row of badInvoice)
      out.push(`invoice ${row.id} lines do not add up to its total`);
  }

  // 9. Công nợ NCC = tổng sổ công nợ; mỗi lần trả nợ có dòng thu chi tương ứng.
  if (!skip.has('SUPPLIER_DEBT')) {
    const drift = await prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM suppliers s
      WHERE s.tenant_id = ${tenantId}
        AND s.outstanding_debt <> COALESCE((SELECT sum(e.amount) FROM supplier_debt_entries e WHERE e.supplier_id = s.id), 0)`;
    for (const row of drift)
      out.push(`supplier ${row.id} outstanding_debt differs from its ledger`);
    const badBalance = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM supplier_debt_entries e
      WHERE e.tenant_id = ${tenantId}
        AND e.balance_after <> (SELECT sum(p.amount) FROM supplier_debt_entries p
                                WHERE p.supplier_id = e.supplier_id
                                  AND (p.created_at, p.id) <= (e.created_at, e.id))`;
    for (const row of badBalance)
      out.push(`debt entry ${row.id} balance_after is not the running total`);
    const badPayment = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM supplier_debt_entries e
      LEFT JOIN cash_flows c ON c.id = e.cash_flow_id
      WHERE e.tenant_id = ${tenantId} AND e.entry_type = 'PAYMENT'
        AND (c.id IS NULL OR c.category <> 'SUPPLIER_PAYMENT' OR c.amount <> -e.amount)`;
    for (const row of badPayment)
      out.push(
        `debt payment ${row.id} has no matching SUPPLIER_PAYMENT cash flow`,
      );
  }

  // 9b. Công nợ khách (VĐ2): trường trên đơn / khách khớp nhau và khớp sổ phát sinh.
  if (!skip.has('CUSTOMER_DEBT')) {
    // VĐ2-a: đơn thường không có nợ, không có dòng sổ.
    const normalDebt = await prisma.$queryRaw<{ code: string }[]>`
      SELECT o.code FROM orders o
      WHERE o.tenant_id = ${tenantId} AND o.payment_terms = 'NORMAL'
        AND (o.debt_amount <> 0 OR o.debt_paid <> 0 OR o.debt_returned <> 0 OR o.debt_outstanding <> 0
             OR EXISTS (SELECT 1 FROM customer_debt_entries e WHERE e.order_id = o.id))`;
    for (const row of normalDebt)
      out.push(`NORMAL order ${row.code} has debt fields or debt ledger rows`);
    // VĐ2-b: đơn CREDIT đã giao: nợ còn = max(0, doanh thu ròng - tiền thực nhận) = Σ sổ; các trường khớp từng loại dòng.
    const creditDrift = await prisma.$queryRaw<{ code: string }[]>`
      SELECT o.code FROM orders o
      WHERE o.tenant_id = ${tenantId} AND o.payment_terms = 'CREDIT' AND o.delivered_at IS NOT NULL
        AND (o.debt_outstanding <> GREATEST(0,
               COALESCE((SELECT sum(j.total_amount) FROM sales_journal_entries j
                         WHERE j.order_id = o.id AND j.entry_type IN ('SALE', 'RETURN')), 0)
               - COALESCE((SELECT sum(CASE WHEN p.kind IN ('FULL', 'DEPOSIT', 'BALANCE', 'DEBT') THEN p.amount
                                           WHEN p.kind IN ('REFUND', 'CHANGE') THEN -p.amount ELSE 0 END)
                           FROM payments p WHERE p.order_id = o.id AND p.status = 'PAID'), 0))
          OR o.debt_outstanding <> COALESCE((SELECT sum(e.amount) FROM customer_debt_entries e WHERE e.order_id = o.id), 0)
          OR o.debt_amount <> COALESCE((SELECT sum(e.amount) FROM customer_debt_entries e
                                        WHERE e.order_id = o.id AND e.entry_type = 'CHARGE'), 0)
          OR o.debt_paid <> -COALESCE((SELECT sum(e.amount) FROM customer_debt_entries e
                                       WHERE e.order_id = o.id AND e.entry_type = 'PAYMENT'), 0)
          OR o.debt_returned <> -COALESCE((SELECT sum(e.amount) FROM customer_debt_entries e
                                           WHERE e.order_id = o.id AND e.entry_type = 'RETURN'), 0))`;
    for (const row of creditDrift)
      out.push(
        `CREDIT order ${row.code} debt differs from revenue - received or its ledger`,
      );
    // VĐ2-c: nợ khách = Σ nợ các đơn = Σ sổ; balance_after là tổng luỹ kế.
    const customerDrift = await prisma.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM customers c
      WHERE c.tenant_id = ${tenantId}
        AND (c.outstanding_debt <> COALESCE((SELECT sum(o.debt_outstanding) FROM orders o WHERE o.customer_id = c.id), 0)
          OR c.outstanding_debt <> COALESCE((SELECT sum(e.amount) FROM customer_debt_entries e WHERE e.customer_id = c.id), 0))`;
    for (const row of customerDrift)
      out.push(
        `customer ${row.id} outstanding_debt differs from its orders or ledger`,
      );
    const badCustomerBalance = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM customer_debt_entries e
      WHERE e.tenant_id = ${tenantId}
        AND e.balance_after <> (SELECT sum(p.amount) FROM customer_debt_entries p
                                WHERE p.customer_id = e.customer_id
                                  AND (p.created_at, p.id) <= (e.created_at, e.id))`;
    for (const row of badCustomerBalance)
      out.push(
        `customer debt entry ${row.id} balance_after is not the running total`,
      );
    // VĐ2-d: mỗi dòng PAYMENT có khoản DEBT PAID cùng số tiền và dòng thu chi ORDER_PAYMENT.
    const badCustomerPayment = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM customer_debt_entries e
      LEFT JOIN payments p ON p.id = e.payment_id
      LEFT JOIN cash_flows c ON c.id = e.cash_flow_id
      WHERE e.tenant_id = ${tenantId} AND e.entry_type = 'PAYMENT'
        AND (p.id IS NULL OR p.kind <> 'DEBT' OR p.status <> 'PAID' OR p.amount <> -e.amount
             OR c.id IS NULL OR c.category <> 'ORDER_PAYMENT' OR c.payment_id <> p.id OR c.amount <> p.amount)`;
    for (const row of badCustomerPayment)
      out.push(
        `customer debt payment ${row.id} has no matching DEBT payment and ORDER_PAYMENT cash flow`,
      );
    const debtWithoutEntry = await prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM payments p
      WHERE p.tenant_id = ${tenantId} AND p.kind = 'DEBT' AND p.status = 'PAID'
        AND NOT EXISTS (SELECT 1 FROM customer_debt_entries e WHERE e.payment_id = p.id)`;
    for (const row of debtWithoutEntry)
      out.push(`DEBT payment ${row.id} has no customer debt ledger entry`);
  }

  // 11. Người làm / lúc làm do đúng bước sở hữu chúng ghi.
  const received = await prisma.stockMovementRequest.count({
    where: {
      tenantId,
      status: 'RECEIVED',
      OR: [{ receivedById: null }, { receivedAt: null }],
    },
  });
  if (received > 0)
    out.push(`${received} RECEIVED stock movements lack receiver / time`);
  const cancelled = await prisma.stockMovementRequest.count({
    where: {
      tenantId,
      status: 'CANCELLED',
      OR: [{ cancelledById: null }, { cancelledAt: null }],
    },
  });
  if (cancelled > 0)
    out.push(`${cancelled} CANCELLED stock movements lack canceller / time`);
  const closedDrawer = await prisma.cashDrawerSession.count({
    where: { tenantId, status: 'CLOSED', closedAt: null },
  });
  if (closedDrawer > 0)
    out.push(`${closedDrawer} CLOSED drawer sessions lack closed_at`);

  return out;
}

export async function assertMoneyInvariants(
  prisma: PrismaService,
  tenantId: string,
  options: InvariantOptions = {},
): Promise<void> {
  const violations = await moneyViolations(prisma, tenantId, options);
  if (violations.length > 0) {
    throw new Error(
      `Money invariants violated:\n - ${violations.join('\n - ')}`,
    );
  }
}
