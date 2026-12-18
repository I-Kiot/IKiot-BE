import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { limitPerMinute, ROUTE_LIMITS } from '../../common/throttle/throttle';
import { InvoiceReadService } from './invoices-read.service';

/**
 * Trang xem hoá đơn điện tử của khách, không đăng nhập. Công khai có chủ đích: quyền xem nằm ở token ký trong
 * link (`invoice-link.ts`), không ở tài khoản. Chỉ đọc, và đếm theo IP để không ai thử token liên tục.
 */
@ApiTags('invoices')
@Controller('public/invoices')
export class PublicInvoiceController {
  constructor(private readonly reads: InvoiceReadService) {}

  @Public()
  @Throttle(limitPerMinute(ROUTE_LIMITS.lookup))
  @Get(':token')
  findOne(@Param('token') token: string) {
    return this.reads.findPublic(token);
  }
}
