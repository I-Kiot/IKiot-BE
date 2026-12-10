import { Module } from '@nestjs/common';
import { FulfillmentController } from './fulfillments.controller';
import { FulfillmentService } from './fulfillments.service';
import { InventoryModule } from '../inventories/inventories.module';
import { StockUnitsModule } from '../stock-units/stock-units.module';

@Module({
  imports: [InventoryModule, StockUnitsModule],
  controllers: [FulfillmentController],
  providers: [FulfillmentService],
  exports: [FulfillmentService],
})
export class FulfillmentModule {}
