import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { EmitsChange } from '../../common/realtime/emits-change.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';
import { requireTenantId } from '../../common/utils/tenant-scope';
import {
  CreateNodeDto,
  CreateRackDto,
  SaveArrangementDto,
  UpsertLayoutDto,
} from './dto/warehouse-layout.dto';
import { WarehouseLayoutChanges } from './warehouse-layouts.change-template';
import { WarehouseLayoutsService } from './warehouse-layouts.service';

/** Mặt bằng của kho / chi nhánh: xem, sửa kích thước, sắp xếp, thêm vị trí và kệ. */
@ApiTags('warehouse-layouts')
@ApiBearerAuth('bearer')
@Controller('warehouse-layouts')
export class WarehouseLayoutsController {
  constructor(private readonly service: WarehouseLayoutsService) {}

  @Permissions('warehouse_layout', 'read')
  @Get(':locationId')
  get(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
  ) {
    return this.service.get(user, requireTenantId(user), locationId);
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.layoutUpdated)
  @Put(':locationId')
  upsert(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: UpsertLayoutDto,
  ) {
    return this.service.upsertLayout(
      user,
      requireTenantId(user),
      locationId,
      dto,
    );
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.arrangementSaved)
  @Put(':locationId/arrangement')
  arrangement(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: SaveArrangementDto,
  ) {
    return this.service.saveArrangement(
      user,
      requireTenantId(user),
      locationId,
      dto,
    );
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.nodeCreated)
  @Post(':locationId/nodes')
  createNode(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: CreateNodeDto,
  ) {
    return this.service.createNode(
      user,
      requireTenantId(user),
      locationId,
      dto,
    );
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.nodeCreated)
  @Post(':locationId/racks')
  createRack(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: CreateRackDto,
  ) {
    return this.service.createRack(
      user,
      requireTenantId(user),
      locationId,
      dto,
    );
  }
}
