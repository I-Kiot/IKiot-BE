import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import {
  AppThrottlerGuard,
  DEFAULT_LIMIT,
  THROTTLE_TTL_MS,
} from './common/throttle/throttle';
import {
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
  DiscoveryModule,
} from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import { RealtimeModule } from './common/realtime/realtime.module';
import { ChangeFeedInterceptor } from './common/realtime/change-feed.interceptor';
import { RedisModule } from './common/redis/redis.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AuthModule } from './modules/auth/auth.module';
import { RolesModule } from './modules/roles/roles.module';
import { AIChatHistoryModule } from './modules/ai-chat-histories/ai-chat-histories.module';
import { AuditLogModule } from './modules/audit-logs/audit-logs.module';
import { BranchModule } from './modules/branches/branches.module';
import { BrandModule } from './modules/brands/brands.module';
import { CashDrawerSessionModule } from './modules/cash-drawer-sessions/cash-drawer-sessions.module';
import { CashFlowModule } from './modules/cash-flows/cash-flows.module';
import { SepayTransactionModule } from './modules/sepay-transactions/sepay-transactions.module';
import { CategoryModule } from './modules/categories/categories.module';
import { CustomerModule } from './modules/customers/customers.module';
import { HolidayModule } from './modules/holidays/holidays.module';
import { StockUnitsModule } from './modules/stock-units/stock-units.module';
import { WarehouseLayoutsModule } from './modules/warehouse-layouts/warehouse-layouts.module';
import { InventoryModule } from './modules/inventories/inventories.module';
import { NotificationModule } from './modules/notifications/notifications.module';
import { OrderModule } from './modules/orders/orders.module';
import { InvoiceModule } from './modules/invoices/invoices.module';
import { PlanModule } from './modules/plans/plans.module';
import { ProductModule } from './modules/products/products.module';
import { PromotionModule } from './modules/promotions/promotions.module';
import { ShiftTemplateModule } from './modules/shift-templates/shift-templates.module';
import { StockMovementRequestModule } from './modules/stock-movement-requests/stock-movement-requests.module';
import { SubscriptionInvoiceModule } from './modules/subscription-invoices/subscription-invoices.module';
import { SubscriptionModule } from './modules/subscriptions/subscriptions.module';
import { SupplierModule } from './modules/suppliers/suppliers.module';
import { TenantModule } from './modules/tenants/tenants.module';
import { TicketModule } from './modules/tickets/tickets.module';
import { StatsModule } from './modules/stats/stats.module';
import { UploadModule } from './modules/uploads/uploads.module';
import { UserModule } from './modules/users/users.module';
import { WarehouseModule } from './modules/warehouses/warehouses.module';
import { WorkingScheduleModule } from './modules/working-schedules/working-schedules.module';
import { FulfillmentModule } from './modules/fulfillments/fulfillments.module';
import { OrderReturnModule } from './modules/order-returns/order-returns.module';
import { ProductionRequestModule } from './modules/production-requests/production-requests.module';
import { SalesChannelModule } from './modules/sales-channels/sales-channels.module';
import { ShipmentModule } from './modules/shipments/shipments.module';
import { SentryModule } from '@sentry/nestjs/setup';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    // Giới hạn tần suất gọi API; mức riêng từng route đặt bằng @Throttle.
    ThrottlerModule.forRoot({
      throttlers: [
        { name: 'default', ttl: THROTTLE_TTL_MS, limit: DEFAULT_LIMIT },
      ],
      // Test e2e gọi HTTP dồn dập từ một IP; hành vi chặn đã có unit test riêng.
      skipIf: () => process.env.NODE_ENV === 'test',
    }),
    DiscoveryModule,
    PrismaModule,
    RedisModule,
    RealtimeModule,
    AuthModule,
    RolesModule,
    AIChatHistoryModule,
    AuditLogModule,
    BranchModule,
    BrandModule,
    CashDrawerSessionModule,
    CashFlowModule,
    SepayTransactionModule,
    CategoryModule,
    CustomerModule,
    HolidayModule,
    WarehouseLayoutsModule,
    StockUnitsModule,
    InventoryModule,
    NotificationModule,
    OrderModule,
    InvoiceModule,
    PlanModule,
    ProductModule,
    PromotionModule,
    ShiftTemplateModule,
    StockMovementRequestModule,
    SubscriptionInvoiceModule,
    SubscriptionModule,
    SupplierModule,
    TenantModule,
    TicketModule,
    StatsModule,
    UploadModule,
    UserModule,
    WarehouseModule,
    WorkingScheduleModule,
    FulfillmentModule,
    OrderReturnModule,
    ProductionRequestModule,
    SalesChannelModule,
    ShipmentModule,
    SentryModule.forRoot(),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Thứ tự quan trọng: JwtAuthGuard phải điền request.user trước khi PermissionsGuard đọc.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    // Sau JwtAuthGuard để đếm theo user đã xác thực.
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    // Đăng ký đầu tiên để bọc ngoài cùng, AuditInterceptor vẫn thấy body đăng nhập thô.
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    // Mô tả audit theo từng domain lấy từ provider @AuditTemplate(); interceptor này giữ tính chung.
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    // Đăng ký sau AuditInterceptor để thấy body thô của handler khi phát `entity:changed`.
    { provide: APP_INTERCEPTOR, useClass: ChangeFeedInterceptor },
    // Lớp cuối cùng: đổi lỗi Prisma và các lỗi không phải HttpException thành status code thật.
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
