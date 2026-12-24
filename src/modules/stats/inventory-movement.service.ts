import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginate, skipFor } from '../../common/utils/pagination';
import { requireTenantId } from '../../common/utils/tenant-scope';
import type { AuthUser } from '../../common/types/auth-user.type';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  InventoryRefType,
  InventoryTxType,
} from '../../common/constants/inventory-ledger';
import { ProductItemType } from '../../common/constants/product-status';
import { inventoryMovementWorkbook } from './export/inventory-movement-sheet';
import { locationScope } from './stats-scope';
import { parseBoundary, vietnamDateOf } from './stats-math';
import {
  MOVEMENT_GROUP_BY,
  type InventoryMovementExportQueryDto,
  type InventoryMovementQueryDto,
} from './dto/inventory-movement-query.dto';
import {
  MovementPool,
  buildFigures,
  type MovementFigures,
  type MovementGroup,
  type QtyValue,
} from './inventory-movement';

/** Số dòng tối đa của file Excel. */
const EXPORT_LIMIT = 20000;

interface GroupRow {
  itemId: string;
  locationId: string | null;
  type: string;
  source: string | null;
  beforePeriod: boolean;
  quantity: number;
  value: Prisma.Decimal;
}

interface KeyRow {
  itemId: string;
  locationId: string | null;
  sku: string | null;
  productName: string;
  productCode: string;
}

/** Số liệu một dòng; chế độ "Tồn tại ngày" chỉ có `closing`. */
export type MovementRowFigures = Partial<MovementFigures> & {
  closing: QtyValue;
};

export interface InventoryMovementResult {
  data: (MovementRowFigures & {
    productItemId: string;
    sku: string | null;
    productCode: string;
    productName: string;
    locationId?: string | null;
    locationName?: string | null;
    locationType?: string | null;
  })[];
  pagination: ReturnType<typeof paginate>['pagination'];
  totals: MovementRowFigures;
  period: {
    mode: 'PERIOD' | 'AT_DATE';
    fromDate: string | null;
    toDate: string;
    pool: MovementPool;
    groupBy: string;
  };
  ledgerStartsAt: Date | null;
  ledgerIncomplete: boolean;
  inTransit: InTransit | null;
}

interface InTransit {
  quantity: number;
  value: number;
  items: (QtyValue & {
    productItemId: string;
    sku: string | null;
    productName: string;
  })[];
}

/** Báo cáo Nhập - Xuất - Tồn theo kỳ và Tồn tại ngày, đọc thẳng từ sổ kho theo lô. */
@Injectable()
export class InventoryMovementService {
  constructor(private readonly prisma: PrismaService) {}

  /** Báo cáo có phân trang cho trang web. */
  async getReport(user: AuthUser, query: InventoryMovementQueryDto) {
    return this.run(user, query, { page: query.page, limit: query.limit });
  }

  /** Toàn bộ dòng khớp bộ lọc, dùng cho file Excel. */
  async getReportForExport(
    user: AuthUser,
    query: InventoryMovementExportQueryDto,
  ) {
    return this.run(user, query, { page: 1, limit: EXPORT_LIMIT });
  }

  /** File Excel "Nhập xuất tồn" cùng bộ lọc với màn hình, không phân trang. */
  async exportExcel(
    user: AuthUser,
    query: InventoryMovementExportQueryDto,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const report = await this.getReportForExport(user, query);
    const locationId = locationScope(user, query.branchId, query.warehouseId);
    const id = locationId.branchId ?? locationId.warehouseId;
    const place = id
      ? ((
          await this.prisma.location.findFirst({
            where: { id, tenantId: user.tenantId ?? undefined },
            select: { name: true },
          })
        )?.name ?? 'Toàn cửa hàng')
      : 'Toàn cửa hàng';
    const { period } = report;
    return {
      buffer: await inventoryMovementWorkbook(report, place),
      filename:
        period.mode === 'AT_DATE'
          ? `ton-kho-tai-ngay_${period.toDate}.xlsx`
          : `nhap-xuat-ton_${period.fromDate}_${period.toDate}.xlsx`,
    };
  }

  private async run(
    user: AuthUser,
    query: InventoryMovementExportQueryDto,
    paging: { page: number; limit: number },
  ): Promise<InventoryMovementResult> {
    const tenantId = requireTenantId(user);
    const scope = locationScope(user, query.branchId, query.warehouseId);
    // Id chi nhánh và kho đều là Location id.
    const locationId = scope.branchId ?? scope.warehouseId;
    const pool = query.pool ?? MovementPool.SELLABLE;
    const byLocation = query.groupBy === MOVEMENT_GROUP_BY.ITEM_LOCATION;

    const toDate = parseBoundary(
      query.toDate ?? vietnamDateOf(new Date()),
      true,
    );
    const hasPeriod = !!query.fromDate;
    const fromDate = query.fromDate
      ? parseBoundary(query.fromDate, false)
      : null;
    if (fromDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException({
        code: ErrorCode.DATE_RANGE_INVALID,
        message: 'fromDate must not be after toDate',
      });
    }
    // Không có kỳ: mọi dòng đều là "trước kỳ", tồn đầu = tồn cuối.
    const periodStart = fromDate ?? new Date(toDate.getTime() + 1);
    const onlyMoving = hasPeriod && query.onlyMoving === true;

    const locSel = byLocation
      ? Prisma.sql`t.location_id AS location_id,`
      : Prisma.sql`NULL::text AS location_id,`;
    const search = query.search?.trim();
    const filters = Prisma.sql`
      ${locationId ? Prisma.sql`AND t.location_id = ${locationId}` : Prisma.empty}
      ${query.categoryId ? Prisma.sql`AND p.category_id = ${query.categoryId}` : Prisma.empty}
      ${
        search
          ? Prisma.sql`AND (pi.sku ILIKE ${`%${search}%`} OR pi.product_name ILIKE ${`%${search}%`} OR pi.product_code ILIKE ${`%${search}%`})`
          : Prisma.empty
      }`;

    // Mọi dòng sổ tới `toDate` của đúng nhóm hàng (bán được / hỏng), bỏ COMBO / SERVICE và `TRANSFER_LOSS`.
    const base = Prisma.sql`
      base AS (
        SELECT t.product_item_id AS item_id,
               ${locSel}
               t.type,
               t.quantity,
               (t.created_at < ${periodStart}) AS before_period,
               lot.source_type,
               (t.quantity * lot.unit_cost) AS value
        FROM inventory_transactions t
        JOIN inventory_lots lot ON lot.id = t.lot_id
        JOIN product_items pi ON pi.id = t.product_item_id
        JOIN products p ON p.id = pi.product_id
        WHERE t.tenant_id = ${tenantId}
          AND t.created_at <= ${toDate}
          AND lot.is_sellable = ${pool === MovementPool.SELLABLE}
          AND t.type <> ${InventoryTxType.TRANSFER_LOSS}
          AND pi.item_type = ${ProductItemType.PRODUCT}
          ${filters}
      ),
      per_key AS (
        SELECT item_id, location_id,
               COALESCE(SUM(quantity) FILTER (WHERE before_period), 0) AS open_qty,
               SUM(quantity) AS close_qty,
               COUNT(*) FILTER (WHERE NOT before_period) AS moves
        FROM base
        GROUP BY item_id, location_id
      ),
      kept AS (
        SELECT pk.item_id, pk.location_id, pi.sku, pi.product_name, pi.product_code
        FROM per_key pk
        JOIN product_items pi ON pi.id = pk.item_id
        WHERE ${
          onlyMoving
            ? Prisma.sql`pk.moves > 0`
            : Prisma.sql`(pk.close_qty <> 0 OR pk.open_qty <> 0 OR pk.moves > 0)`
        }
      )`;

    const groupSelect = Prisma.sql`
      SELECT b.item_id AS "itemId", b.location_id AS "locationId", b.type,
             b.source_type AS source, b.before_period AS "beforePeriod",
             SUM(b.quantity)::int AS quantity, SUM(b.value) AS value
      FROM base b`;

    const [countRows, keys, totalGroups, transit, ledgerRows] =
      await Promise.all([
        this.prisma.$queryRaw<{ total: number }[]>`
          WITH ${base} SELECT COUNT(*)::int AS total FROM kept`,
        this.prisma.$queryRaw<KeyRow[]>`
          WITH ${base}
          SELECT item_id AS "itemId", location_id AS "locationId", sku,
                 product_name AS "productName", product_code AS "productCode"
          FROM kept
          ORDER BY sku ASC NULLS LAST, product_name ASC, item_id ASC, location_id ASC NULLS LAST
          LIMIT ${paging.limit} OFFSET ${skipFor(paging.page, paging.limit)}`,
        this.prisma.$queryRaw<GroupRow[]>`
          WITH ${base}
          SELECT NULL::text AS "itemId", NULL::text AS "locationId", b.type,
                 b.source_type AS source, b.before_period AS "beforePeriod",
                 SUM(b.quantity)::int AS quantity, SUM(b.value) AS value
          FROM base b
          JOIN kept k ON k.item_id = b.item_id
            AND k.location_id IS NOT DISTINCT FROM b.location_id
          GROUP BY b.type, b.source_type, b.before_period, (b.quantity > 0)`,
        // Hàng của phiếu chuyển đã xuất, chưa nhận: chỉ có nghĩa khi xem cả cửa hàng.
        !locationId && pool === MovementPool.SELLABLE
          ? this.inTransit(tenantId, toDate, filters)
          : Promise.resolve(null),
        this.prisma.$queryRaw<{ first: Date | null }[]>`
          SELECT MIN(created_at) AS first FROM inventory_transactions
          WHERE tenant_id = ${tenantId}`,
      ]);

    const total = countRows[0]?.total ?? 0;
    const itemIds = [...new Set(keys.map((k) => k.itemId))];
    const groupRows =
      keys.length === 0
        ? []
        : await this.prisma.$queryRaw<GroupRow[]>`
          WITH ${base}
          ${groupSelect}
          WHERE b.item_id = ANY(${itemIds}::text[])
          GROUP BY b.item_id, b.location_id, b.type, b.source_type, b.before_period, (b.quantity > 0)`;

    const groupsOf = new Map<string, MovementGroup[]>();
    for (const row of groupRows) {
      const key = `${row.itemId}|${row.locationId ?? ''}`;
      const list = groupsOf.get(key) ?? [];
      list.push(toGroup(row));
      groupsOf.set(key, list);
    }
    const locationIds = [
      ...new Set(keys.map((k) => k.locationId).filter((x): x is string => !!x)),
    ];
    const locations = locationIds.length
      ? await this.prisma.location.findMany({
          where: { id: { in: locationIds } },
          select: { id: true, name: true, type: true },
        })
      : [];
    const locationOf = new Map(locations.map((l) => [l.id, l]));

    const shape = (figures: MovementFigures) =>
      hasPeriod ? figures : { closing: figures.closing };
    const data = keys.map((key) => {
      const figures = buildFigures(
        groupsOf.get(`${key.itemId}|${key.locationId ?? ''}`) ?? [],
        pool,
      );
      const location = key.locationId ? locationOf.get(key.locationId) : null;
      return {
        productItemId: key.itemId,
        sku: key.sku,
        productCode: key.productCode,
        productName: key.productName,
        ...(byLocation
          ? {
              locationId: key.locationId,
              locationName: location?.name ?? null,
              locationType: location?.type ?? null,
            }
          : {}),
        ...shape(figures),
      };
    });

    const totals = buildFigures(totalGroups.map(toGroup), pool);
    const ledgerStartsAt = ledgerRows[0]?.first ?? null;

    return {
      ...paginate(data, total, paging.page, paging.limit),
      totals: shape(totals),
      period: {
        mode: hasPeriod ? 'PERIOD' : 'AT_DATE',
        fromDate: fromDate ? vietnamDateOf(fromDate) : null,
        toDate: vietnamDateOf(toDate),
        pool,
        groupBy: byLocation
          ? MOVEMENT_GROUP_BY.ITEM_LOCATION
          : MOVEMENT_GROUP_BY.ITEM,
      },
      ledgerStartsAt,
      ledgerIncomplete: ledgerStartsAt
        ? (fromDate ?? toDate).getTime() < ledgerStartsAt.getTime()
        : true,
      inTransit: transit,
    };
  }

  /** Phiếu chuyển đã xuất đến `toDate` mà chưa có dòng nhận / thiếu nào đến `toDate`. */
  private async inTransit(
    tenantId: string,
    toDate: Date,
    filters: Prisma.Sql,
  ): Promise<InTransit> {
    const rows = await this.prisma.$queryRaw<
      {
        itemId: string;
        sku: string | null;
        productName: string;
        quantity: number;
        value: Prisma.Decimal;
      }[]
    >`
      SELECT t.product_item_id AS "itemId", pi.sku, pi.product_name AS "productName",
             SUM(-t.quantity)::int AS quantity,
             SUM(-t.quantity * lot.unit_cost) AS value
      FROM inventory_transactions t
      JOIN inventory_lots lot ON lot.id = t.lot_id
      JOIN product_items pi ON pi.id = t.product_item_id
      JOIN products p ON p.id = pi.product_id
      WHERE t.tenant_id = ${tenantId}
        AND t.type = ${InventoryTxType.TRANSFER_OUT}
        AND t.reference_type = ${InventoryRefType.STOCK_MOVEMENT}
        AND t.created_at <= ${toDate}
        AND NOT EXISTS (
          SELECT 1 FROM inventory_transactions r
          WHERE r.tenant_id = t.tenant_id
            AND r.reference_type = ${InventoryRefType.STOCK_MOVEMENT}
            AND r.reference_id = t.reference_id
            AND r.type IN (${InventoryTxType.TRANSFER_IN}, ${InventoryTxType.TRANSFER_LOSS})
            AND r.created_at <= ${toDate}
        )
        ${filters}
      GROUP BY t.product_item_id, pi.sku, pi.product_name
      ORDER BY pi.sku ASC NULLS LAST, pi.product_name ASC`;
    const items = rows.map((r) => ({
      productItemId: r.itemId,
      sku: r.sku,
      productName: r.productName,
      quantity: r.quantity,
      value: round2(Number(r.value)),
    }));
    return {
      quantity: items.reduce((n, i) => n + i.quantity, 0),
      value: round2(items.reduce((n, i) => n + i.value, 0)),
      items,
    };
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function toGroup(row: GroupRow): MovementGroup {
  return {
    type: row.type,
    quantity: row.quantity,
    value: Number(row.value),
    lotSource: row.source,
    beforePeriod: row.beforePeriod,
  };
}
