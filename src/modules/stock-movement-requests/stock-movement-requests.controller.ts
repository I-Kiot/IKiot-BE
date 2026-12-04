import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StockMovementService } from './stock-movement-requests.service';
import {
  CreateStockMovementDto,
  QueryStockMovementDto,
  ReceiveMovementDto,
  ShipMovementDto,
  UpdateMovementDetailsDto,
} from './dto/stock-movement.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';
import { EmitsChange } from '../../common/realtime/emits-change.decorator';
import { StockMovementChanges } from './stock-movements.change-template';

/** Controller phiếu kho; không có DELETE, chỉ huỷ. */
@ApiTags('stock-movements')
@ApiBearerAuth('bearer')
@Controller('stock-movements')
export class StockMovementController {
  constructor(private readonly service: StockMovementService) {}

  @Permissions('stock_movement', 'create')
  @Post()
  @EmitsChange(StockMovementChanges.created)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateStockMovementDto) {
    return this.service.create(user, dto);
  }

  @Permissions('stock_movement', 'read')
  @Get()
  findAll(
    @CurrentUser() user: AuthUser,
    @Query() query: QueryStockMovementDto,
  ) {
    return this.service.findAll(user, query);
  }

  @Permissions('stock_movement', 'read')
  @Get(':id')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.findOne(user, id);
  }

  @Permissions('stock_movement', 'update')
  @Patch(':id/details')
  @EmitsChange(StockMovementChanges.edited)
  updateDetails(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMovementDetailsDto,
  ) {
    return this.service.updateDetails(user, id, dto);
  }

  @Permissions('stock_movement', 'update')
  @Patch(':id/open')
  @EmitsChange(StockMovementChanges.opened)
  open(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.open(user, id);
  }

  @Permissions('stock_movement', 'update')
  @Patch(':id/close')
  @EmitsChange(StockMovementChanges.closed)
  close(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.close(user, id);
  }

  /** → IN_TRANSIT. Hàng rời nguồn tại đây. */
  @Permissions('stock_movement', 'approve')
  @Patch(':id/ship')
  @EmitsChange(StockMovementChanges.shipped)
  ship(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ShipMovementDto,
  ) {
    return this.service.ship(user, id, dto);
  }

  /** → RECEIVED. Hàng về, và phiếu nhập ghi nhận công nợ NCC. */
  @Permissions('stock_movement', 'receive')
  @Patch(':id/receive')
  @EmitsChange(StockMovementChanges.received)
  receive(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiveMovementDto,
  ) {
    return this.service.receive(user, id, dto);
  }

  @Permissions('stock_movement', 'approve')
  @Patch(':id/approve-adjust')
  @EmitsChange(StockMovementChanges.adjustApproved)
  approveAdjust(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.approveAdjust(user, id);
  }

  @Permissions('stock_movement', 'cancel')
  @Patch(':id/cancel')
  @EmitsChange(StockMovementChanges.cancelled)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.cancel(user, id);
  }
}
