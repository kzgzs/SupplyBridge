// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { FulfillmentModule } from '../fulfillment/fulfillment.module';
import { QueuesModule } from '../queues/queues.module';
import { OperationsController } from './operations.controller';
import { OperationsInspectionService } from './operations-inspection.service';
import { PurchaseExceptionService } from './purchase-exception.service';
import { AfterSalesConsistencyService } from './after-sales-consistency.service';
import { AfterSalesConsistencyController } from './after-sales-consistency.controller';

@Module({
  imports: [FulfillmentModule, QueuesModule],
  controllers: [OperationsController, AfterSalesConsistencyController],
  providers: [OperationsInspectionService, AfterSalesConsistencyService, PurchaseExceptionService],
})
export class OperationsModule {}