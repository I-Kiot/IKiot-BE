import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FinancialStatementService } from './financial-statement.service';
import { FinancialStatementQueryDto } from './dto/financial-statement-query.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';

/** Báo cáo tài chính so sánh nhiều tháng / quý / năm, thuộc màn Tổng hợp nên cần `reports:summary`. */
@ApiTags('stats')
@ApiBearerAuth('bearer')
@Controller('stats')
export class FinancialStatementController {
  constructor(private readonly service: FinancialStatementService) {}

  @Permissions('reports', 'summary')
  @Get('financial-statement')
  statement(
    @CurrentUser() user: AuthUser,
    @Query() query: FinancialStatementQueryDto,
  ) {
    return this.service.statement(user, query);
  }
}
