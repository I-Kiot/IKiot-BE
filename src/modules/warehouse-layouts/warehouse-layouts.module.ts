import { Module } from '@nestjs/common';
import { RackTemplatesController } from './rack-templates.controller';
import { RackTemplatesService } from './rack-templates.service';

@Module({
  controllers: [RackTemplatesController],
  providers: [RackTemplatesService],
  exports: [RackTemplatesService],
})
export class WarehouseLayoutsModule {}
