import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SubscriptionInvoiceService } from './subscription-invoices.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { requireTenantId } from '../../common/utils/tenant-scope';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { Permissions } from '../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';

@ApiTags('subscription-invoices')
@ApiBearerAuth('bearer')
@Controller('subscription')
export class SubscriptionInvoiceController {
  constructor(private readonly service: SubscriptionInvoiceService) {}

  // Hoá đơn gói là thông tin tiền của shop: trước đây route không có
  // @Permissions nên mọi nhân viên gọi thẳng API vẫn đọc được. `manage`
  // cũng đủ, vì người tạo QR thanh toán cần xem / theo dõi hoá đơn đó.
  @Permissions('subscriptions', 'read', 'manage')
  @Get('invoices')
  listOwn(@CurrentUser() user: AuthUser) {
    return this.service.listForTenant(requireTenantId(user));
  }

  @Permissions('subscriptions', 'read', 'manage')
  @Get('invoice/:invoiceId/status')
  getStatus(
    @CurrentUser() user: AuthUser,
    @Param('invoiceId') invoiceId: string,
  ) {
    return this.service.getStatus(requireTenantId(user), invoiceId);
  }

  @UseGuards(AdminOnlyGuard)
  @Get('admin/invoices')
  listAll() {
    return this.service.listAll();
  }
}
