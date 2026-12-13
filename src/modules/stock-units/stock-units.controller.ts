import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { EmitsChange } from '../../common/realtime/emits-change.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';
import { requireTenantId } from '../../common/utils/tenant-scope';
import { CorrectSerialDto } from './dto/correct-serial.dto';
import { MoveUnitsDto } from './dto/move-units.dto';
import { QueryStockUnitsDto } from './dto/query-stock-units.dto';
import { SetTrackingDto } from './dto/set-tracking.dto';
import { StockUnitChanges } from './stock-units.change-template';
import { StockUnitsService } from './stock-units.service';

/** Từng chiếc hàng (serial): đọc, dòng thời gian, bật / tắt theo dõi. */
@ApiTags('stock-units')
@ApiBearerAuth('bearer')
@Controller('stock-units')
export class StockUnitsController {
  constructor(private readonly service: StockUnitsService) {}

  @Permissions('stock_units', 'read')
  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryStockUnitsDto) {
    return this.service.findAll(requireTenantId(user), query);
  }

  @Permissions('stock_units', 'read')
  @Get('by-serial/:serial')
  findBySerial(@CurrentUser() user: AuthUser, @Param('serial') serial: string) {
    return this.service.findBySerial(requireTenantId(user), serial);
  }

  @Permissions('stock_units', 'manage')
  @EmitsChange(StockUnitChanges.trackingChanged)
  @Put('items/:productItemId/tracking')
  setTracking(
    @CurrentUser() user: AuthUser,
    @Param('productItemId', ParseUUIDPipe) productItemId: string,
    @Body() dto: SetTrackingDto,
  ) {
    return this.service.setTracking(
      requireTenantId(user),
      user.userId,
      productItemId,
      dto.mode,
    );
  }

  @Permissions('stock_units', 'move')
  @EmitsChange(StockUnitChanges.unitsMoved)
  @Post('move')
  move(@CurrentUser() user: AuthUser, @Body() dto: MoveUnitsDto) {
    return this.service.move(user, requireTenantId(user), dto);
  }

  /** Sửa serial hãng nhập sai (chỉ mã MANUFACTURER, chiếc còn trong kho). */
  @Permissions('inventory', 'update')
  @EmitsChange(StockUnitChanges.serialCorrected)
  @Patch(':id/serial')
  correctSerial(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectSerialDto,
  ) {
    return this.service.correctSerial(user, requireTenantId(user), id, dto);
  }

  @Permissions('stock_units', 'read')
  @Get(':id')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.findOne(requireTenantId(user), id);
  }
}
