import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { EmitsChange } from '../../common/realtime/emits-change.decorator';
import { requireTenantId } from '../../common/utils/tenant-scope';
import type { AuthUser } from '../../common/types/auth-user.type';
import {
  CreateRackTemplateDto,
  UpdateRackTemplateDto,
} from './dto/rack-template.dto';
import { RackTemplateChanges } from './rack-templates.change-template';
import { RackTemplatesService } from './rack-templates.service';

/** Mẫu kệ của sơ đồ kho. */
@ApiTags('rack-templates')
@ApiBearerAuth('bearer')
@Controller('rack-templates')
export class RackTemplatesController {
  constructor(private readonly service: RackTemplatesService) {}

  @Permissions('warehouse_layout', 'read')
  @Get()
  findAll(@CurrentUser() user: AuthUser) {
    return this.service.findAll(requireTenantId(user));
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(RackTemplateChanges.changed)
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRackTemplateDto) {
    return this.service.create(requireTenantId(user), dto);
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(RackTemplateChanges.changed)
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateRackTemplateDto,
  ) {
    return this.service.update(requireTenantId(user), id, dto);
  }

  @Permissions('warehouse_layout', 'update')
  @EmitsChange(RackTemplateChanges.changed)
  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.remove(requireTenantId(user), id);
  }
}
