import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionService } from '../subscriptions/subscriptions.service';
import { LocationService } from '../locations/location.service';
import type { LocationConfig } from '../locations/location.types';
import { LocationType } from '../../common/constants/location-type';

const WAREHOUSE_CONFIG: LocationConfig = {
  kind: LocationType.WAREHOUSE,
  specialization: 'warehouse',
  quotaField: 'quotaSnapshotMaxWarehouses',
  messages: {
    notFound: 'Warehouse not found',
    alreadyDeleted: 'This warehouse has already been deleted',
    quotaLabel: 'warehouses',
    hasDependents: (blockers) =>
      `Cannot delete this warehouse while it still has related data: ${blockers.map((b) => `${b.count} ${b.key}`).join(', ')}.`,
    staffNotEligible: 'The appointee must be an active employee of this shop',
    staffPostedElsewhere:
      'This employee is posted somewhere else. Move them to this warehouse before appointing them.',
  },
};

/** Service kho, dùng chung LocationService với chi nhánh. */
@Injectable()
export class WarehouseService extends LocationService {
  constructor(prisma: PrismaService, subscriptions: SubscriptionService) {
    super(prisma, subscriptions, WAREHOUSE_CONFIG);
  }

  /** Giữ khoá `warehouseId` trong response. */
  async assignManager(tenantId: string, warehouseId: string, staffId: string) {
    const manager = await this.appointManager(tenantId, warehouseId, staffId);
    return { warehouseId, manager };
  }
}
