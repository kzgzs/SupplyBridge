// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module';
import { Alibaba1688BridgeConnector } from './alibaba-1688-bridge.connector';
import { AlibabaBridgeClient } from './alibaba-bridge.client';
import { AlibabaBridgeController } from './alibaba-bridge.controller';

@Module({
  imports: [PrismaModule],
  controllers: [AlibabaBridgeController],
  providers: [AlibabaBridgeClient, Alibaba1688BridgeConnector],
  exports: [Alibaba1688BridgeConnector],
})
export class AlibabaBridgeModule {}
