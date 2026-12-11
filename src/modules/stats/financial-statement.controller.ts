import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FinancialStatementService } from './financial-statement.service';
import { FinancialStatementQueryDto } from './dto/financial-statement-query.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import type { AuthUser } from '../../common/types/auth-user.type';

/** Báo cáo tài chính so sánh nhiều tháng / quý / năm, cần `reports:read` như mọi báo cáo khác. */
@ApiTags('stats')
@ApiBearerAuth('bearer')
@Controller('stats')
export class FinancialStatementController {
  constructor(private readonly service: FinancialStatementService) {}

  @Permissions('reports', 'read')
  @Get('financial-statement')
  statement(
    @CurrentUser() user: AuthUser,
    @Query() query: FinancialStatementQueryDto,
  ) {
    return this.service.statement(user, query);
  }
}
