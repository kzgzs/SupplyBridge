// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { LogisticsController } from './logistics.controller';
import { LogisticsService, TRACKING_PROVIDER, MockTrackingProvider } from './logistics.service';

@Module({
  controllers: [LogisticsController],
  providers: [LogisticsService, { provide: TRACKING_PROVIDER, useClass: MockTrackingProvider }],
  exports: [LogisticsService],
})
export class LogisticsModule {}