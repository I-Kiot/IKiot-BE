import { postingOf } from '../../common/utils/tenant-scope';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FulfillmentType } from '../../common/constants/order-status';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  BRANCH_NAME_SELECT,
  namedBranch,
} from '../../common/dto/location-ref.dto';
import { paginate, skipFor } from '../../common/utils/pagination';
import { narrowToScope } from '../../common/utils/scope-filter';
import { phoneSearchTerms } from '../../common/utils/phone-search';
import { can } from '../../common/utils/permission';
import type { AuthUser } from '../../common/types/auth-user.type';
import { ORDER_FOR_INVOICE, buildSaleLines } from './invoices.service';
import { toUserRef } from '../orders/order-read.mapper';
import { USER_REF_SELECT } from '../orders/order-read';
import { invoiceViewUrl, readInvoiceViewToken } from './invoice-link';
import type { QueryInvoiceDto } from './dto/query-invoice.dto';
import {
  InvoiceStatus,
  InvoiceType,
} from '../../common/constants/invoice-status';
import {
  allocateInvoiceSerials,
  loadLineUnitEvents,
  type InvoiceSerial,
  type LineUnitEvent,
} from '../stock-units/line-serials';

/** Serial của một dòng hoá đơn; combo ghi kèm SKU món bên trong. */
export interface InvoiceLineSerial extends InvoiceSerial {
  sku: string | null;
  productName: string | null;
  /** True khi serial thuộc một món bên trong combo (không phải chính dòng hoá đơn). */
  component: boolean;
  /** Id dòng đơn của món con (chỉ khi `component`), để gom serial về đúng món. */
  componentId: string | null;
}

/** Một món bên trong combo của dòng hoá đơn, kèm serial đã chốt của riêng nó. */
export interface InvoiceLineComponent {
  id: string;
  sku: string | null;
  productName: string | null;
  /** Số lượng của món theo dòng hoá đơn này (số món mỗi bộ × số bộ trên dòng). */
  quantity: number;
  serials: InvoiceLineSerial[];
}

/** orderItemId của dòng cấp cao nhất (combo) → các món con, thứ tự ổn định. */
type ComponentMap = Map<
  string,
  {
    id: string;
    sku: string | null;
    productName: string | null;
    perSet: number;
  }[]
>;

/** invoiceId → orderItemId (dòng hoá đơn) → serial. */
type InvoiceSerialMap = Map<string, Map<string, InvoiceLineSerial[]>>;

const INVOICE_INCLUDE = {
  lines: { orderBy: { position: 'asc' } },
  order: {
    select: {
      id: true,
      code: true,
      status: true,
      fulfillmentType: true,
      paymentMethod: true,
      paymentStatus: true,
      branchId: true,
      customerPay: true,
      change: true,
      note: true,
      branch: BRANCH_NAME_SELECT,
      user: USER_REF_SELECT,
      customer: {
        select: {
          id: true,
          customerCode: true,
          name: true,
          phone: true,
          gender: true,
          address: true,
        },
      },
    },
  },
} as const satisfies Prisma.InvoiceInclude;

type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;

/** Đọc hoá đơn, phạm vi theo chi nhánh. */
@Injectable()
export class InvoiceReadService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(user: AuthUser, tenantId: string, query: QueryInvoiceDto) {
    const scope = this.branchScope(user);
    const branchId = narrowToScope(
      scope.branchId,
      query.branchId,
      'You can only view invoices for your own branch',
    );

    const and: Prisma.InvoiceWhereInput[] = [
      { tenantId, ...(branchId ? { order: { branchId } } : {}) },
    ];
    if (query.status) and.push({ status: query.status });
    if (query.type) and.push({ type: query.type });
    if (query.fulfillmentType) {
      and.push({ order: { fulfillmentType: query.fulfillmentType } });
    }
    if (query.kind) {
      and.push({
        order: {
          fulfillmentType:
            query.kind === 'COUNTER'
              ? FulfillmentType.TAKEAWAY
              : { not: FulfillmentType.TAKEAWAY },
        },
      });
    }
    if (query.search) {
      const contains = { contains: query.search, mode: 'insensitive' } as const;
      and.push({
        OR: [
          { invoiceNumber: contains },
          { order: { code: contains } },
          { order: { customer: { name: contains } } },
          { order: { customer: { phone: contains } } },
          // `Customer.phone` chỉ còn chữ số: số gõ có dấu cách, dấu chấm hay +84 phải đổi về dạng đó mới khớp.
          ...phoneSearchTerms(query.search).map((term) => ({
            order: { customer: { phone: { contains: term } } },
          })),
        ],
      });
    }
    if (query.fromDate || query.toDate) {
      and.push({
        createdAt: {
          ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
          ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
        },
      });
    }
    const where: Prisma.InvoiceWhereInput = { AND: and };

    const [rows, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        include: INVOICE_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: skipFor(query.page, query.limit),
        take: query.limit,
      }),
      this.prisma.invoice.count({ where }),
    ]);
    await this.fillPendingLines(rows);
    const [serials, components] = await Promise.all([
      this.serialsFor(tenantId, rows),
      this.componentsFor(tenantId, rows),
    ]);
    return paginate(
      rows.map((row) =>
        toInvoiceResponse(row, serials.get(row.id), components),
      ),
      total,
      query.page,
      query.limit,
    );
  }

  async findOne(user: AuthUser, tenantId: string, id: string) {
    const scope = this.branchScope(user);
    const row = await this.prisma.invoice.findFirst({
      where: {
        id,
        tenantId,
        ...(scope.branchId ? { order: { branchId: scope.branchId } } : {}),
      },
      include: INVOICE_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException({
        code: ErrorCode.INVOICE_NOT_FOUND,
        message: 'Invoice not found',
      });
    }
    await this.fillPendingLines([row]);
    const [serials, components] = await Promise.all([
      this.serialsFor(tenantId, [row]),
      this.componentsFor(tenantId, [row]),
    ]);
    return toInvoiceResponse(row, serials.get(row.id), components);
  }

  /**
   * Hoá đơn chờ xuất chưa có dòng nào trong DB (dòng chỉ được chốt lúc phát hành, xem `issueForOrder`).
   * Để màn danh sách vẫn cho biết đơn gồm gì, dựng dòng xem trước từ đơn như lúc này, bằng đúng hàm
   * phát hành dùng. Không ghi gì xuống DB; khi phát hành, dòng thật thay thế phần xem trước.
   */
  private async fillPendingLines(rows: InvoiceRow[]): Promise<void> {
    const pending = rows.filter(
      (row) =>
        row.type === InvoiceType.SALE &&
        row.status === InvoiceStatus.PENDING &&
        row.lines.length === 0,
    );
    if (pending.length === 0) return;
    const orders = await this.prisma.order.findMany({
      where: { id: { in: pending.map((row) => row.orderId) } },
      select: ORDER_FOR_INVOICE,
    });
    const byId = new Map(orders.map((order) => [order.id, order]));
    for (const row of pending) {
      const order = byId.get(row.orderId);
      if (!order) continue;
      row.lines = buildSaleLines(order).lineRows.map((line, index) => ({
        id: `preview-${row.id}-${index}`,
        invoiceId: row.id,
        orderItemId: line.orderItemId ?? null,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice as never,
        vatRate: line.vatRate as never,
        amount: line.amount,
        discountAmount: line.discountAmount ?? 0,
        position: line.position ?? index,
      })) as unknown as InvoiceRow['lines'];
    }
  }

  /**
   * Hoá đơn cho trang xem công khai: đăng nhập không cần, chỉ có token ký (`invoiceViewToken`).
   * Chỉ trả hoá đơn đã phát hành, và chỉ những gì in trên hoá đơn: không có SĐT khách, người bán, ghi chú đơn.
   * Token sai và hoá đơn không tồn tại cùng trả 404 để không dò được hoá đơn nào có thật.
   */
  async findPublic(token: string) {
    const id = readInvoiceViewToken(token);
    const row = id
      ? await this.prisma.invoice.findFirst({
          where: { id, status: InvoiceStatus.ISSUED },
          include: INVOICE_INCLUDE,
        })
      : null;
    if (!row) {
      throw new NotFoundException({
        code: ErrorCode.INVOICE_NOT_FOUND,
        message: 'Invoice not found',
      });
    }
    const [shop, serials, components] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: row.tenantId },
        select: {
          name: true,
          logoUrl: true,
          mainAddress: true,
          phoneNumber: true,
        },
      }),
      this.serialsFor(row.tenantId, [row]),
      this.componentsFor(row.tenantId, [row]),
    ]);
    const full = toInvoiceResponse(row, serials.get(row.id), components);
    return {
      shop: {
        name: shop?.name ?? '',
        logoUrl: shop?.logoUrl ?? null,
        address: shop?.mainAddress ?? null,
        phone: shop?.phoneNumber ?? null,
      },
      invoice: {
        invoiceNumber: full.invoiceNumber,
        type: full.type,
        reason: full.reason,
        issuedAt: full.issuedAt,
        subtotal: full.subtotal,
        vatAmount: full.vatAmount,
        total: full.total,
        buyerName: full.buyerName,
        buyerAddress: full.buyerAddress,
        branchName: full.branch?.name ?? null,
        orderCode: full.order.code,
        lines: full.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          vatRate: line.vatRate,
          amount: line.amount,
          discountAmount: line.discountAmount,
          serials: line.serials,
          components: line.components,
        })),
      },
    };
  }

  /**
   * Serial của các dòng hoá đơn, chốt theo lúc phát hành (xem `allocateInvoiceSerials`).
   * Một hoá đơn điều chỉnh cần biết hoá đơn bán và các điều chỉnh trước nó, nên nạp mọi hoá đơn đã phát hành
   * của các đơn trong trang, không chỉ các hoá đơn đang hiện.
   */
  /**
   * Các món con của dòng combo, cho mọi hoá đơn (kể cả chờ xuất: món không có serial vẫn phải hiện).
   * Dòng thường không có con nên không vào map.
   */
  private async componentsFor(
    tenantId: string,
    rows: readonly InvoiceRow[],
  ): Promise<ComponentMap> {
    const result: ComponentMap = new Map();
    const topIds = [
      ...new Set(
        rows.flatMap((row) =>
          row.lines.flatMap((line) =>
            line.orderItemId ? [line.orderItemId] : [],
          ),
        ),
      ),
    ];
    if (topIds.length === 0) return result;
    const items = await this.prisma.orderItem.findMany({
      where: { id: { in: topIds }, order: { tenantId } },
      select: {
        id: true,
        quantity: true,
        childItems: {
          orderBy: { id: 'asc' },
          select: { id: true, quantity: true, sku: true, productName: true },
        },
      },
    });
    for (const top of items) {
      if (top.childItems.length === 0) continue;
      result.set(
        top.id,
        top.childItems.map((child) => ({
          id: child.id,
          sku: child.sku,
          productName: child.productName,
          perSet:
            top.quantity <= 0 ? 1 : Math.round(child.quantity / top.quantity),
        })),
      );
    }
    return result;
  }

  private async serialsFor(
    tenantId: string,
    rows: readonly InvoiceRow[],
  ): Promise<InvoiceSerialMap> {
    const result: InvoiceSerialMap = new Map();
    const orderIds = [
      ...new Set(
        rows
          .filter(
            (row) =>
              row.status === InvoiceStatus.ISSUED &&
              row.lines.some((line) => line.orderItemId),
          )
          .map((row) => row.orderId),
      ),
    ];
    if (orderIds.length === 0) return result;

    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenantId,
        orderId: { in: orderIds },
        status: InvoiceStatus.ISSUED,
      },
      orderBy: [{ issuedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        type: true,
        originalInvoiceId: true,
        lines: {
          where: { orderItemId: { not: null } },
          select: { orderItemId: true, quantity: true },
        },
      },
    });
    const topIds = [
      ...new Set(invoices.flatMap((i) => i.lines.map((l) => l.orderItemId!))),
    ];
    // Dòng hoá đơn là dòng cấp cao nhất; serial của combo nằm ở các dòng món con.
    const items = await this.prisma.orderItem.findMany({
      where: {
        OR: [{ id: { in: topIds } }, { parentItemId: { in: topIds } }],
      },
      select: {
        id: true,
        parentItemId: true,
        quantity: true,
        sku: true,
        productName: true,
      },
    });
    const events = await loadLineUnitEvents(
      this.prisma,
      tenantId,
      items.map((item) => item.id),
    );
    const eventsByLine = new Map<string, LineUnitEvent[]>();
    for (const event of events) {
      const list = eventsByLine.get(event.orderItemId) ?? [];
      list.push(event);
      eventsByLine.set(event.orderItemId, list);
    }
    const itemById = new Map(items.map((item) => [item.id, item]));
    const childrenOf = new Map<string, typeof items>();
    for (const item of items) {
      if (!item.parentItemId) continue;
      const list = childrenOf.get(item.parentItemId) ?? [];
      list.push(item);
      childrenOf.set(item.parentItemId, list);
    }

    for (const sale of invoices.filter((i) => i.type === InvoiceType.SALE)) {
      const adjustments = invoices.filter(
        (i) =>
          i.type === InvoiceType.ADJUSTMENT && i.originalInvoiceId === sale.id,
      );
      const quantityOn = (invoice: (typeof invoices)[number], topId: string) =>
        invoice.lines
          .filter((line) => line.orderItemId === topId)
          .reduce((sum, line) => sum + line.quantity, 0);

      for (const topId of new Set(sale.lines.map((l) => l.orderItemId!))) {
        const top = itemById.get(topId);
        if (!top) continue;
        const children = childrenOf.get(topId) ?? [];
        // Combo: mỗi món con có `quantity` = số món mỗi bộ × số bộ.
        const unitLines = children.length > 0 ? children : [top];
        for (const unitLine of unitLines) {
          const lineEvents = eventsByLine.get(unitLine.id);
          if (!lineEvents?.length) continue;
          const perSet =
            unitLine === top || top.quantity <= 0
              ? 1
              : Math.round(unitLine.quantity / top.quantity);
          const allocated = allocateInvoiceSerials(
            lineEvents,
            quantityOn(sale, topId) * perSet,
            adjustments.map((adj) => quantityOn(adj, topId) * perSet),
          );
          const tag = (list: InvoiceSerial[]): InvoiceLineSerial[] =>
            list.map((serial) => ({
              ...serial,
              sku: unitLine.sku,
              productName: unitLine.productName,
              component: unitLine !== top,
              componentId: unitLine !== top ? unitLine.id : null,
            }));
          addSerials(result, sale.id, topId, tag(allocated.sale));
          adjustments.forEach((adj, index) =>
            addSerials(
              result,
              adj.id,
              topId,
              tag(allocated.adjustments[index]),
            ),
          );
        }
      }
    }
    return result;
  }

  private branchScope(user: AuthUser): { branchId?: string } {
    if (can(user, 'orders', 'view_all')) return {};
    const posting = postingOf(user);
    if (!posting) {
      throw new ForbiddenException({
        code: ErrorCode.ACCOUNT_HAS_NO_BRANCH,
        message: 'This account has not been assigned to a branch',
      });
    }
    return { branchId: posting };
  }
}

const num = (value: Prisma.Decimal | number | null) =>
  value === null ? null : Number(value);

function addSerials(
  map: InvoiceSerialMap,
  invoiceId: string,
  orderItemId: string,
  serials: InvoiceLineSerial[],
) {
  if (serials.length === 0) return;
  const byLine = map.get(invoiceId) ?? new Map<string, InvoiceLineSerial[]>();
  byLine.set(orderItemId, [...(byLine.get(orderItemId) ?? []), ...serials]);
  map.set(invoiceId, byLine);
}

function toInvoiceResponse(
  row: InvoiceRow,
  serials?: Map<string, InvoiceLineSerial[]>,
  components?: ComponentMap,
) {
  const { order, lines, ...invoice } = row;
  return {
    ...invoice,
    // Link xem công khai để nhân viên sao chép gửi khách; chỉ có khi hoá đơn đã phát hành và FRONTEND_URL đã đặt.
    viewUrl:
      invoice.status === InvoiceStatus.ISSUED
        ? invoiceViewUrl(invoice.id)
        : null,
    subtotal: num(invoice.subtotal),
    vatAmount: num(invoice.vatAmount),
    total: num(invoice.total),
    kind:
      order.fulfillmentType === FulfillmentType.TAKEAWAY
        ? 'COUNTER'
        : 'ORDERED',
    order: {
      id: order.id,
      code: order.code,
      status: order.status,
      fulfillmentType: order.fulfillmentType,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      customerPay: num(order.customerPay),
      change: num(order.change),
      note: order.note,
    },
    branch: namedBranch(order.branch),
    customer: order.customer,
    seller: toUserRef(order.user),
    lines: lines.map((line) => ({
      ...line,
      unitPrice: num(line.unitPrice),
      vatRate: num(line.vatRate),
      amount: num(line.amount),
      discountAmount: num(line.discountAmount),
      serials: (line.orderItemId && serials?.get(line.orderItemId)) || [],
      components: componentsOf(line, serials, components),
    })),
  };
}

/** Món con của một dòng hoá đơn, mỗi món kèm serial của nó; dòng thường trả mảng rỗng. */
function componentsOf(
  line: { orderItemId: string | null; quantity: number },
  serials?: Map<string, InvoiceLineSerial[]>,
  components?: ComponentMap,
): InvoiceLineComponent[] {
  const children =
    (line.orderItemId && components?.get(line.orderItemId)) || [];
  const lineSerials =
    (line.orderItemId && serials?.get(line.orderItemId)) || [];
  return children.map((child) => ({
    id: child.id,
    sku: child.sku,
    productName: child.productName,
    quantity: line.quantity * child.perSet,
    serials: lineSerials.filter((serial) => serial.componentId === child.id),
  }));
}
