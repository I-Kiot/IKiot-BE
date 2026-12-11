import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PaymentTerms } from '../../common/constants/customer-debt';
import { ErrorCode } from '../../common/errors/error-codes';
import type { AuthUser } from '../../common/types/auth-user.type';
import { canActAt } from '../../common/utils/location-access';
import { toDong } from '../../common/utils/money';
import { paginate, skipFor } from '../../common/utils/pagination';
import { withNestedProfile } from '../../common/utils/user-profile';
import { PrismaService } from '../../prisma/prisma.service';
import { userActor } from '../orders/order-events';
import { NotificationService } from '../notifications/notifications.service';
import { CustomerNotificationTemplates } from '../notifications/templates/customer.templates';
import { CustomerDebtService } from './customer-debt.service';
import type {
  CollectCustomerDebtDto,
  QueryCustomerDebtEntryDto,
} from './dto/customer-debt.dto';

const MS_PER_DAY = 86_400_000;

/** Route thu nợ, sổ nợ và đơn còn nợ của khách. */
@Injectable()
export class CustomerDebtCollectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly debt: CustomerDebtService,
    private readonly notifications: NotificationService,
  ) {}

  /** Khách thuộc tenant, chưa xoá; không thì 404. */
  private async requireCustomer(tenantId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId, isDeleted: false },
      select: {
        id: true,
        name: true,
        outstandingDebt: true,
        creditLimit: true,
      },
    });
    if (!customer) {
      throw new NotFoundException({
        code: ErrorCode.CUSTOMER_NOT_FOUND,
        message: 'Customer not found',
      });
    }
    return customer;
  }

  /** Kiểm két nhận tiền: thuộc tenant và người thu được thao tác ở đó (như trả nợ NCC). */
  private async requireDrawerLocation(
    tenantId: string,
    user: AuthUser,
    locationId: string,
  ) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, tenantId },
      select: { id: true, type: true },
    });
    if (!location || !canActAt(user, location)) {
      throw new NotFoundException({
        code: ErrorCode.LOCATION_NOT_FOUND,
        message: 'Location not found',
      });
    }
    return location;
  }

  /** Thu nợ khách rồi báo chủ shop. */
  async collect(
    tenantId: string,
    user: AuthUser,
    customerId: string,
    dto: CollectCustomerDebtDto,
  ) {
    const customer = await this.requireCustomer(tenantId, customerId);
    if (dto.locationId) {
      await this.requireDrawerLocation(tenantId, user, dto.locationId);
    }
    const result = await this.debt.collect({
      tenantId,
      customerId,
      amount: dto.amount,
      method: dto.method,
      orderId: dto.orderId,
      locationId: dto.locationId ?? null,
      note: dto.note ?? null,
      actor: userActor(user),
    });

    // Sau commit: notify() không ném lỗi, và thông báo lỗi không được làm mất khoản đã thu.
    const owners = (await this.notifications.tenantOwners(tenantId)).filter(
      (id) => id !== user.userId,
    );
    if (owners.length > 0) {
      await this.notifications.notify({
        tenantId,
        recipientIds: owners,
        ...CustomerNotificationTemplates.debtCollected(
          customer.name,
          toDong(dto.amount),
          result.customer.outstandingDebt,
        ),
        referenceId: result.allocations[0]?.paymentId,
      });
    }
    return result;
  }

  /** Sổ nợ của một khách, mới nhất trước. */
  async entries(
    tenantId: string,
    customerId: string,
    query: QueryCustomerDebtEntryDto,
  ) {
    const customer = await this.requireCustomer(tenantId, customerId);
    const where: Prisma.CustomerDebtEntryWhereInput = {
      tenantId,
      customerId,
      ...(query.entryType ? { entryType: query.entryType } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.customerDebtEntry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: skipFor(query.page, query.limit),
        take: query.limit,
        include: {
          createdBy: {
            select: {
              id: true,
              phoneNumber: true,
              profileFirstName: true,
              profileLastName: true,
            },
          },
        },
      }),
      this.prisma.customerDebtEntry.count({ where }),
    ]);
    const data = rows.map(({ createdBy, ...row }) => ({
      ...row,
      amount: toDong(row.amount),
      balanceAfter: toDong(row.balanceAfter),
      createdBy: createdBy ? withNestedProfile(createdBy) : null,
    }));
    return {
      ...paginate(data, total, query.page, query.limit),
      customer: {
        id: customer.id,
        name: customer.name,
        outstandingDebt: toDong(customer.outstandingDebt),
        creditLimit: toDong(customer.creditLimit),
      },
    };
  }

  /** Đơn còn nợ của khách, đơn giao sớm nhất trước. */
  async debtOrders(tenantId: string, customerId: string) {
    await this.requireCustomer(tenantId, customerId);
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId,
        customerId,
        paymentTerms: PaymentTerms.CREDIT,
        debtOutstanding: { gt: 0 },
      },
      select: {
        id: true,
        code: true,
        deliveredAt: true,
        debtDueDate: true,
        debtAmount: true,
        debtPaid: true,
        debtReturned: true,
        debtOutstanding: true,
      },
      orderBy: [{ deliveredAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    });
    const now = Date.now();
    return orders.map((o) => ({
      orderId: o.id,
      code: o.code,
      deliveredAt: o.deliveredAt,
      debtDueDate: o.debtDueDate?.toISOString().slice(0, 10) ?? null,
      debtAmount: toDong(o.debtAmount),
      debtPaid: toDong(o.debtPaid),
      debtReturned: toDong(o.debtReturned),
      debtOutstanding: toDong(o.debtOutstanding),
      // Số ngày kể từ lúc giao (0 nếu chưa có ngày giao).
      ageDays: o.deliveredAt
        ? Math.max(0, Math.floor((now - o.deliveredAt.getTime()) / MS_PER_DAY))
        : 0,
    }));
  }
}
