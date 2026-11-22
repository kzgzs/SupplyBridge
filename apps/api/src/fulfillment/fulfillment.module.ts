// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { FulfillmentStateService } from './state-machine';

@Module({
  providers: [FulfillmentStateService],
  exports: [FulfillmentStateService],
})
export class FulfillmentModule {}
