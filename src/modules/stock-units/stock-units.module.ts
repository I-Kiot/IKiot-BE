import { Module } from '@nestjs/common';
import { StockUnitLedger } from './stock-unit-ledger.service';

@Module({
  providers: [StockUnitLedger],
  exports: [StockUnitLedger],
})
export class StockUnitsModule {}
