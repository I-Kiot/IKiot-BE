import { Module } from '@nestjs/common';
import { CustomerController } from './customers.controller';
import { CustomerDebtService } from './customer-debt.service';
import { CustomerService } from './customers.service';

@Module({
  controllers: [CustomerController],
  providers: [CustomerService, CustomerDebtService],
  exports: [CustomerService, CustomerDebtService],
})
export class CustomerModule {}
