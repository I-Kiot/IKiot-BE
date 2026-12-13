import { ConflictException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { UnitStatus } from '../../common/constants/stock-unit';
import { ErrorCode } from '../../common/errors/error-codes';

/** Số chỗ một ô đang dùng: chiếc đã cất (còn trong kho) và tổng số ghi sẵn ở «Hàng hay để ở đây». */
export interface NodeUsage {
  current: number;
  declared: number;
}

/**
 * Đọc số chỗ ô đang dùng — cất hàng và ghi sẵn dùng chung để luôn tính giống nhau và giống độ đầy của sơ đồ.
 * Gọi SAU khi đã khoá ô (assertActiveNodeTree) để số đọc được không bị đổi giữa chừng.
 * `exceptProductItemId`: bỏ số ghi sẵn của mặt hàng đang được sửa (số cũ sẽ bị thay bằng số mới).
 */
export async function readNodeUsage(
  tx: Prisma.TransactionClient,
  tenantId: string,
  nodeId: string,
  exceptProductItemId?: string,
): Promise<NodeUsage> {
  const current = await tx.stockUnit.count({
    where: { tenantId, storageNodeId: nodeId, status: UnitStatus.IN_STOCK },
  });

  const placementWhere: Prisma.SkuPlacementWhereInput = {
    tenantId,
    storageNodeId: nodeId,
  };
  if (exceptProductItemId) {
    placementWhere.productItemId = { not: exceptProductItemId };
  }
  const declaredSum = await tx.skuPlacement.aggregate({
    where: placementWhere,
    _sum: { quantity: true },
  });

  return { current, declared: declaredSum._sum.quantity ?? 0 };
}

/** Không cất hoặc ghi hàng vào vị trí nếu chính nó hay vị trí cha đã ngừng hoạt động. */
export async function assertActiveNodeTree(
  tx: Prisma.TransactionClient,
  tenantId: string,
  locationId: string,
  nodeId: string,
) {
  const rows = await tx.storageNode.findMany({
    where: { tenantId, locationId },
    select: { id: true, parentId: true, status: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = byId.get(nodeId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }

  // Khoá cả đường đi theo cùng thứ tự để tránh chạy đua với lần ngừng kệ.
  const lockIds = [...chain].sort();
  await tx.$queryRaw`SELECT id FROM storage_nodes WHERE id = ANY(${lockIds}::text[]) ORDER BY id FOR UPDATE`;
  const locked = await tx.storageNode.findMany({
    where: { id: { in: chain }, tenantId, locationId },
    select: { status: true },
  });
  if (locked.some((row) => row.status !== 'ACTIVE')) {
    throw new ConflictException({
      code: ErrorCode.STORAGE_NODE_NOT_HOLDING,
      message: 'The storage node or one of its parents is not active',
    });
  }
}
