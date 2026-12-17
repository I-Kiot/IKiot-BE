import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import { InventoryMovementService } from './inventory-movement.service';
import {
  InventoryMovementExportQueryDto,
  InventoryMovementQueryDto,
} from './dto/inventory-movement-query.dto';
import { XLSX_MIME } from '../products/import/product-import.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';

/** Báo cáo Nhập - Xuất - Tồn và Tồn tại ngày, cần `reports:inventory_movement`. */
@ApiTags('stats')
@ApiBearerAuth('bearer')
@Controller('stats')
export class InventoryMovementController {
  constructor(private readonly service: InventoryMovementService) {}

  @Permissions('reports', 'inventory_movement')
  @Get('inventory-movement')
  report(
    @CurrentUser() user: AuthUser,
    @Query() query: InventoryMovementQueryDto,
  ) {
    return this.service.getReport(user, query);
  }

  @Permissions('reports', 'inventory_movement')
  @Get('export/inventory-movement')
  @ApiProduces(XLSX_MIME)
  async exportReport(
    @CurrentUser() user: AuthUser,
    @Query() query: InventoryMovementExportQueryDto,
  ) {
    const { buffer, filename } = await this.service.exportExcel(user, query);
    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
