// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { OpenApiController } from './openapi.controller';
import { OpenApiDataController } from './openapi-data.controller';
import { OpenApiService } from './openapi.service';
import { OpenApiKeyGuard } from './openapi-key.guard';

@Module({
  controllers: [OpenApiController, OpenApiDataController],
  providers: [OpenApiService, OpenApiKeyGuard],
  exports: [OpenApiService],
})
export class OpenApiModule {}