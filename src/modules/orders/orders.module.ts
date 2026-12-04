import { OrderImportService } from './import/order-import.service';
import { OrderExportService } from './export/order-export.service';
import { Module } from '@nestjs/common';
import {
  OrderController,
  SepayOrderWebhookController,
} from './orders.controller';
import { OrderService } from './orders.service';
import { OrderReadService } from './order-read.service';
import { SepayOrderService } from './sepay-order.service';
import { OrderPricingService } from './order-pricing.service';
import { ManualOrderService } from './manual-order.service';
import { OrderCancelService } from './order-cancel.service';
import { OrderExcessRefundService } from './order-excess-refund.service';
import { OrderHeldSettleService } from './order-held-settle.service';
import { OrderEditService } from './order-edit.service';
import { OrderCustomizationService } from './order-customization.service';
import { OrderRemittanceService } from './order-remittance.service';
import { OrderPickupService } from './order-pickup.service';
import { SepayQrExpiryCron } from './sepay-qr-expiry.cron';
import { CustomerModule } from '../customers/customers.module';
import { ProductionRequestModule } from '../production-requests/production-requests.module';
import { OrderShortageAlerts } from './order-shortage-alerts';
import { InventoryModule } from '../inventories/inventories.module';
import { NotificationModule } from '../notifications/notifications.module';
import { PromotionModule } from '../promotions/promotions.module';
import { FulfillmentModule } from '../fulfillments/fulfillments.module';
import { ShipmentModule } from '../shipments/shipments.module';
import { StockUnitsModule } from '../stock-units/stock-units.module';
import { InvoiceModule } from '../invoices/invoices.module';

@Module({
  // Module phụ thuộc: kho, khuyến mãi, đóng gói, giao hàng, khách hàng.
  imports: [
    InventoryModule,
    // Sổ từng chiếc cho bán quầy và huỷ / trả đơn quầy.
    StockUnitsModule,
    NotificationModule,
    PromotionModule,
    FulfillmentModule,
    ShipmentModule,
    CustomerModule,
    // InvoiceService: mọi đơn đều có hóa đơn, phát hành khi đơn COMPLETED.
    InvoiceModule,
    // ProductionListService cho cảnh báo thiếu hàng khi đơn đổi nhu cầu (B-3).
    ProductionRequestModule,
  ],
  controllers: [OrderController, SepayOrderWebhookController],
  providers: [
    OrderService,
    SepayOrderService,
    OrderPricingService,
    ManualOrderService,
    OrderCancelService,
    OrderExcessRefundService,
    OrderHeldSettleService,
    OrderReadService,
    OrderEditService,
    OrderCustomizationService,
    OrderRemittanceService,
    OrderPickupService,
    OrderShortageAlerts,
    OrderImportService,
    OrderExportService,
    SepayQrExpiryCron,
  ],
  exports: [OrderService],
})
export class OrderModule {}
