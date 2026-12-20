import { Module } from '@nestjs/common';
import { OrderReturnController } from './order-returns.controller';
import { OrderReturnService } from './order-returns.service';
import { InventoryModule } from '../inventories/inventories.module';
import { OrderModule } from '../orders/orders.module';
import { StockUnitsModule } from '../stock-units/stock-units.module';
import { InvoiceModule } from '../invoices/invoices.module';
import { CustomerModule } from '../customers/customers.module';
import { NotificationModule } from '../notifications/notifications.module';

@Module({
  // InventoryModule cho `returnDrawn`; OrderModule cho phạm vi chi nhánh mà mọi đọc phía đơn dùng chung.
  imports: [
    InventoryModule,
    OrderModule,
    InvoiceModule,
    StockUnitsModule,
    CustomerModule,
    NotificationModule,
  ],
  controllers: [OrderReturnController],
  providers: [OrderReturnService],
  exports: [OrderReturnService],
})
export class OrderReturnModule {}
