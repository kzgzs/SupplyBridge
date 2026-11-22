// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { ProcurementController } from './procurement.controller';
import { ProcurementService } from './procurement.service';
import { PurchaseVerificationScheduler } from './purchase-verification.scheduler';
import { PurchaseVerificationService } from './purchase-verification.service';
import { FulfillmentModule } from '../fulfillment/fulfillment.module';
import { InventoryModule } from '../inventory/inventory.module';
import { QueuesModule } from '../queues/queues.module';
import { AfterSalesModule } from '../after-sales/after-sales.module';

@Module({
  imports: [FulfillmentModule, InventoryModule, QueuesModule, AfterSalesModule],
  controllers: [ProcurementController],
  providers: [ProcurementService, PurchaseVerificationService, PurchaseVerificationScheduler],
})
export class ProcurementModule {}
