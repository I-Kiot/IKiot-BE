import { Module } from '@nestjs/common';
import { RackTemplatesController } from './rack-templates.controller';
import { RackTemplatesService } from './rack-templates.service';
import { StorageNodesController } from './storage-nodes.controller';
import { WarehouseOccupancyService } from './warehouse-occupancy.service';
import { WarehouseLayoutsController } from './warehouse-layouts.controller';
import { WarehouseLayoutsService } from './warehouse-layouts.service';

@Module({
  controllers: [
    RackTemplatesController,
    WarehouseLayoutsController,
    StorageNodesController,
  ],
  providers: [
    RackTemplatesService,
    WarehouseLayoutsService,
    WarehouseOccupancyService,
  ],
  exports: [
    RackTemplatesService,
    WarehouseLayoutsService,
    WarehouseOccupancyService,
  ],
})
export class WarehouseLayoutsModule {}
