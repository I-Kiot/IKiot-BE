import { Module } from '@nestjs/common';
import { CustomerController } from './customers.controller';
import { NotificationModule } from '../notifications/notifications.module';
import { CustomerDebtCollectionService } from './customer-debt-collection.service';
import { CustomerDebtService } from './customer-debt.service';
import { CustomerService } from './customers.service';

// NotificationModule: thu nợ khách thì báo chủ shop.
@Module({
  imports: [NotificationModule],
  controllers: [CustomerController],
  providers: [
    CustomerService,
    CustomerDebtService,
    CustomerDebtCollectionService,
  ],
  exports: [CustomerService, CustomerDebtService],
})
export class CustomerModule {}
