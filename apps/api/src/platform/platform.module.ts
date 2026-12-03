// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { PasswordService } from '../auth/password.service';
import { MailerService } from '../auth/mailer.service';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';

@Module({
  controllers: [PlatformController],
  providers: [PlatformService, PasswordService, MailerService],
  exports: [PlatformService],
})
export class PlatformModule {}