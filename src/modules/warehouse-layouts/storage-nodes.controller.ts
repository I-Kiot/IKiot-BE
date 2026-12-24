import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { EmitsChange } from '../../common/realtime/emits-change.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';
import { requireTenantId } from '../../common/utils/tenant-scope';
import { UpsertPlacementDto } from './dto/placement.dto';
import { WarehouseOccupancyService } from './warehouse-occupancy.service';
import {
  SetLevelHeightsDto,
  SetRackSpecDto,
  UpdateNodeDto,
} from './dto/warehouse-layout.dto';
import { WarehouseLayoutChanges } from './warehouse-layouts.change-template';
import { WarehouseLayoutsService } from './warehouse-layouts.service';

/** Một vị trí kho: sửa thuộc tính, dựng lại kệ, xoá. */
@ApiTags('storage-nodes')
@ApiBearerAuth('bearer')
@Controller('storage-nodes')
export class StorageNodesController {
  constructor(
    private readonly service: WarehouseLayoutsService,
    private readonly occupancy: WarehouseOccupancyService,
  ) {}

  /** Chiếc và nơi để hàng của ô (kệ / tầng thì gồm cả ô con). */
  @Permissions('warehouse_layout', 'read')
  @Get(':id/contents')
  contents(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.occupancy.contents(user, requireTenantId(user), id);
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.placementChanged)
  @Put(':id/placements/:productItemId')
  upsertPlacement(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('productItemId', ParseUUIDPipe) productItemId: string,
    @Body() dto: UpsertPlacementDto,
  ) {
    return this.occupancy.upsertPlacement(
      user,
      requireTenantId(user),
      id,
      productItemId,
      dto,
    );
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.placementChanged)
  @Delete(':id/placements/:productItemId')
  removePlacement(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('productItemId', ParseUUIDPipe) productItemId: string,
  ) {
    return this.occupancy.removePlacement(
      user,
      requireTenantId(user),
      id,
      productItemId,
    );
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.nodeUpdated)
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateNodeDto,
  ) {
    return this.service.updateNode(user, requireTenantId(user), id, dto);
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.nodeUpdated)
  @Put(':id/rack-spec')
  setRackSpec(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetRackSpecDto,
  ) {
    return this.service.setRackSpec(user, requireTenantId(user), id, dto.spec);
  }

  /** Đổi chiều cao các tầng mà không dựng lại kệ: giữ ô và hàng, tầng trên dịch theo. */
  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.nodeUpdated)
  @Put(':id/level-heights')
  setLevelHeights(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetLevelHeightsDto,
  ) {
    return this.service.setLevelHeights(
      user,
      requireTenantId(user),
      id,
      dto.levelHeights,
    );
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(WarehouseLayoutChanges.nodeDeleted)
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deleteNode(user, requireTenantId(user), id);
  }
}
