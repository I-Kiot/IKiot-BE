import { Module } from '@nestjs/common';
import { EmailModule } from '../../common/email/email.module';
import { InvoiceController } from './invoices.controller';
import { PublicInvoiceController } from './public-invoices.controller';
import { InvoiceService } from './invoices.service';
import { InvoiceReadService } from './invoices-read.service';
import { InvoiceMailService } from './invoice-mail.service';

@Module({
  imports: [EmailModule],
  controllers: [InvoiceController, PublicInvoiceController],
  providers: [InvoiceService, InvoiceReadService, InvoiceMailService],
  // InvoiceService được route đơn hàng gọi trong chính transaction của chúng.
  exports: [InvoiceService],
})
export class InvoiceModule {}
