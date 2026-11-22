// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { FulfillmentModule } from '../fulfillment/fulfillment.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OrderIngestionService } from './order-ingestion.service';
import { WebhookMaintenanceService } from './webhook-maintenance.service';
import { WebhookNonceService } from './webhook-nonce.service';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [FulfillmentModule, InventoryModule],
  controllers: [WebhooksController],
  providers: [WebhooksService, OrderIngestionService, WebhookNonceService, WebhookMaintenanceService],
})
export class WebhooksModule {}
