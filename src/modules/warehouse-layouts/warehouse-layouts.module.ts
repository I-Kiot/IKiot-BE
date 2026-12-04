import { Module } from '@nestjs/common';
import { RackTemplatesController } from './rack-templates.controller';
import { RackTemplatesService } from './rack-templates.service';
import { StorageNodesController } from './storage-nodes.controller';
import { WarehouseLayoutsController } from './warehouse-layouts.controller';
import { WarehouseLayoutsService } from './warehouse-layouts.service';

@Module({
  controllers: [
    RackTemplatesController,
    WarehouseLayoutsController,
    StorageNodesController,
  ],
  providers: [RackTemplatesService, WarehouseLayoutsService],
  exports: [RackTemplatesService, WarehouseLayoutsService],
})
export class WarehouseLayoutsModule {}
