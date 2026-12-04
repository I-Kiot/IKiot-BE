import {
  Body,
  Controller,
  Delete,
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
import { SetRackSpecDto, UpdateNodeDto } from './dto/warehouse-layout.dto';
import { WarehouseLayoutChanges } from './warehouse-layouts.change-template';
import { WarehouseLayoutsService } from './warehouse-layouts.service';

/** Một vị trí kho: sửa thuộc tính, dựng lại kệ, xoá. */
@ApiTags('storage-nodes')
@ApiBearerAuth('bearer')
@Controller('storage-nodes')
export class StorageNodesController {
  constructor(private readonly service: WarehouseLayoutsService) {}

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
