import { ConflictException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  CashFlowCategory,
  CashFlowFund,
} from '../../common/constants/cash-flow-category';
import { PaymentMethod } from '../../common/constants/payment-method';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDong } from '../../common/utils/money';
import { FlowType } from '../stats/stats.constants';
import { CashDrawerStatus } from './cash-drawer.constants';

/**
 * Số tiền đang có trong két và luật "két còn bao nhiêu chỉ chi được bấy nhiêu" (2026-12-20).
 *
 * Số dư = lần đếm gần nhất (tiền đầu ca nếu chưa ai đếm) + thu − chi tiền mặt qua két + tiền nạp thêm, tính từ lần
 * đếm đó. Cùng cách chia với đoạn cuối của `reconcileSession`, nên khớp `currentBalance` trên màn két.
 */

export interface OpenDrawer {
  sessionId: string;
  balance: number;
}

/** Khoá phiên két đang mở của chi nhánh và tính số dư; `null` khi không có két nào mở. */
export async function lockOpenDrawer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
): Promise<OpenDrawer | null> {
  // Khoá dòng phiên: hai khoản chi cùng lúc, hoặc một khoản chi và lần chốt két, phải chờ nhau.
  const [session] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM cash_drawer_sessions
    WHERE tenant_id = ${tenantId} AND branch_id = ${branchId}
      AND status = ${CashDrawerStatus.OPEN}
    FOR UPDATE
  `;
  if (!session) return null;

  // Mốc thời gian so trong SQL: cột có micro giây, còn Date của JS chỉ tới mili giây.
  const [row] = await tx.$queryRaw<{ balance: Prisma.Decimal }[]>`
    WITH last_count AS (
      SELECT amount, logged_at FROM cash_drawer_shift_logs
      WHERE session_id = ${session.id}
      ORDER BY logged_at DESC, id DESC
      LIMIT 1
    )
    SELECT COALESCE((SELECT amount FROM last_count), s.opening_amount)
         + COALESCE(SUM(CASE WHEN c.flow_type = ${FlowType.INCOME} THEN c.amount ELSE -c.amount END), 0) AS "balance"
    FROM cash_drawer_sessions s
    LEFT JOIN cash_flows c
      ON c.tenant_id = s.tenant_id
     AND c.location_id = s.branch_id
     AND c.payment_method = ${PaymentMethod.CASH}
     AND c.fund = ${CashFlowFund.DRAWER}
     AND (c.cash_drawer_session_id IS NULL OR ${topUpRowSql('c', 's')})
     AND c.created_at >= COALESCE((SELECT logged_at FROM last_count), s.created_at)
    WHERE s.id = ${session.id}
    GROUP BY s.id
  `;
  return { sessionId: session.id, balance: toDong(row.balance) };
}

/**
 * Dòng nạp thêm tiền giữa ca của phiên: vế thu ở quỹ Két, ghi sau lúc mở. Tiền lẻ chủ đưa lúc mở két cũng là
 * FUND_TRANSFER_IN nhưng ghi đúng thời điểm mở và đã nằm trong `opening_amount`.
 */
export function topUpRowSql(flow: string, session: string): Prisma.Sql {
  const f = Prisma.raw(flow);
  const s = Prisma.raw(session);
  return Prisma.sql`(${f}.cash_drawer_session_id = ${s}.id AND ${f}.category = ${CashFlowCategory.FUND_TRANSFER_IN} AND ${f}.fund = ${CashFlowFund.DRAWER} AND ${f}.created_at > ${s}.created_at)`;
}

/**
 * Chặn chi tiền mặt quá số đang có trong két. Gọi trong transaction ghi khoản chi, TRƯỚC khi đụng tới tồn kho: mọi
 * luồng khoá két rồi mới khoá tồn thì không khoá chéo nhau. Gọi lại trong cùng transaction không hại gì.
 */
export async function assertDrawerCovers(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; branchId: string; amount: number },
): Promise<void> {
  const required = toDong(input.amount);
  if (required <= 0) return;
  const drawer = await lockOpenDrawer(tx, input.tenantId, input.branchId);
  if (!drawer) {
    throw new ConflictException({
      code: ErrorCode.CASH_DRAWER_NONE_OPEN,
      message: `No cash drawer is open at this branch, so ${required} in cash cannot be paid out`,
      branchId: input.branchId,
      required,
    });
  }
  if (required > drawer.balance) {
    throw new ConflictException({
      code: ErrorCode.CASH_DRAWER_INSUFFICIENT,
      message: `The drawer holds ${drawer.balance}, which does not cover ${required}`,
      branchId: input.branchId,
      sessionId: drawer.sessionId,
      balance: drawer.balance,
      required,
      shortfall: required - drawer.balance,
    });
  }
}
