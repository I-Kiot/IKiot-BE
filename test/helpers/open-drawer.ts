import type { PrismaService } from './../../src/prisma/prisma.service';
import { businessDate } from './../../src/modules/cash-drawer-sessions/business-date';

/**
 * Mở sẵn một két có tiền cho chi nhánh: chi tiền mặt (hoàn tiền, trả NCC, tiền thối) cần két đang mở và đủ tiền
 * (2026-12-20). Ghi thẳng phiên, không ghi dòng chuyển quỹ, nên không làm lệch số sổ quỹ mà test đang đếm.
 */
export function seedOpenDrawer(
  prisma: PrismaService,
  input: {
    tenantId: string;
    branchId: string;
    userId: string;
    amount?: number;
  },
) {
  return prisma.cashDrawerSession.create({
    data: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      businessDate: businessDate(),
      openingAmount: input.amount ?? 1_000_000_000,
      openedById: input.userId,
      currentStaffId: input.userId,
    },
  });
}

/** Xoá két của tenant; gọi sau khi xoá `cash_flows`, trước khi xoá chi nhánh và người dùng. */
export async function clearDrawers(
  prisma: PrismaService,
  tenantId: string,
): Promise<void> {
  await prisma.cashDrawerShiftLog.deleteMany({
    where: { session: { tenantId } },
  });
  await prisma.cashDrawerSession.deleteMany({ where: { tenantId } });
}
