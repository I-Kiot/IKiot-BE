import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import { DebtReportService } from './debt-report.service';
import {
  DebtExportQueryDto,
  DebtSummaryQueryDto,
} from './dto/debt-summary-query.dto';
import { XLSX_MIME } from '../products/import/product-import.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';

/** Báo cáo công nợ khách / NCC theo kỳ, cần `reports:debts`. */
@ApiTags('stats')
@ApiBearerAuth('bearer')
@Controller('stats')
export class DebtReportController {
  constructor(private readonly service: DebtReportService) {}

  @Permissions('reports', 'debts')
  @Get('customer-debts')
  customers(@CurrentUser() user: AuthUser, @Query() q: DebtSummaryQueryDto) {
    return this.service.customers(user, q);
  }

  @Permissions('reports', 'debts')
  @Get('supplier-debts')
  suppliers(@CurrentUser() user: AuthUser, @Query() q: DebtSummaryQueryDto) {
    return this.service.suppliers(user, q);
  }

  @Permissions('reports', 'debts')
  @Get('export/debts')
  @ApiProduces(XLSX_MIME)
  async exportDebts(
    @CurrentUser() user: AuthUser,
    @Query() q: DebtExportQueryDto,
  ) {
    const { buffer, filename } = await this.service.exportExcel(user, q);
    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
