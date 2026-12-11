import { Module } from '@nestjs/common';
import { StatsController } from './stats.controller';
import { InventoryMovementController } from './inventory-movement.controller';
import { InventoryMovementService } from './inventory-movement.service';
import { DebtReportController } from './debt.controller';
import { DebtReportService } from './debt-report.service';
import { FinancialStatementController } from './financial-statement.controller';
import { FinancialStatementService } from './financial-statement.service';
import { AdminStatsController } from './admin-stats.controller';
import { StatsService } from './stats.service';
import { StatsReportsService } from './stats-reports.service';
import { AdminStatsService } from './admin-stats.service';
import { StatsExportService } from './export/stats-export.service';

// Không import gì: dashboard chỉ đọc nên chỉ cần PrismaService (global).
@Module({
  controllers: [
    StatsController,
    AdminStatsController,
    InventoryMovementController,
    DebtReportController,
    FinancialStatementController,
  ],
  providers: [
    StatsService,
    StatsReportsService,
    AdminStatsService,
    StatsExportService,
    InventoryMovementService,
    DebtReportService,
    FinancialStatementService,
  ],
  // Export cho công cụ báo cáo của trợ lý AI: phải trả cùng số với dashboard, không có bản tính riêng.
  exports: [StatsService],
})
export class StatsModule {}
