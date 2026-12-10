import { Module } from '@nestjs/common';
import { StockUnitLedger } from './stock-unit-ledger.service';
import { StockUnitsController } from './stock-units.controller';
import { StockUnitsService } from './stock-units.service';

@Module({
  controllers: [StockUnitsController],
  providers: [StockUnitLedger, StockUnitsService],
  exports: [StockUnitLedger, StockUnitsService],
})
export class StockUnitsModule {}
