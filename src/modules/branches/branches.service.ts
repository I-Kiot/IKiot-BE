import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionService } from '../subscriptions/subscriptions.service';
import { LocationService } from '../locations/location.service';
import type { LocationConfig } from '../locations/location.types';
import { LocationType } from '../../common/constants/location-type';

const BRANCH_CONFIG: LocationConfig = {
  kind: LocationType.BRANCH,
  specialization: 'branch',
  quotaField: 'quotaSnapshotMaxBranches',
  messages: {
    notFound: 'Branch not found',
    alreadyDeleted: 'This branch has already been deleted',
    quotaLabel: 'branches',
    hasDependents: (blockers) =>
      `Cannot delete this branch while it still has related data: ${blockers.map((b) => `${b.count} ${b.key}`).join(', ')}.`,
    staffNotEligible: 'The appointee must be an active employee of this shop',
    staffPostedElsewhere:
      'This employee is posted somewhere else. Move them to this branch before appointing them.',
  },
};

// Service chi nhánh, dùng chung LocationService với kho.
@Injectable()
export class BranchService extends LocationService {
  constructor(prisma: PrismaService, subscriptions: SubscriptionService) {
    super(prisma, subscriptions, BRANCH_CONFIG);
  }

  /** Giữ khoá `branchId` trong response. */
  async assignManager(tenantId: string, branchId: string, staffId: string) {
    const manager = await this.appointManager(tenantId, branchId, staffId);
    return { branchId, manager };
  }
}
