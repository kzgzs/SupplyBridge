// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService, NOTIFICATION_TRANSPORT, DefaultNotificationTransport } from './notifications.service';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, { provide: NOTIFICATION_TRANSPORT, useClass: DefaultNotificationTransport }],
  exports: [NotificationsService],
})
export class NotificationsModule {}