// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module, OnModuleInit } from '@nestjs/common';
import { AlibabaCatalogController } from './alibaba-catalog.controller';
import { AlibabaCatalogService } from './alibaba-catalog.service';
import { AlibabaOrderPreviewController } from './alibaba-order-preview.controller';
import { AlibabaOrderPreviewService } from './alibaba-order-preview.service';
import { AlibabaAccountRouter } from './alibaba-account-router.service';
import { CredentialCryptoService } from './credential-crypto.service';
import { AlibabaOfficialClient } from './alibaba-official.client';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { MockAlibaba1688CatalogClient } from './mock-alibaba-catalog.client';
import { MockAlibaba1688OrderPreviewClient } from './mock-alibaba-order-preview.client';
import { seedDemoAlibabaCatalog } from './demo-alibaba-offers';

@Module({
  controllers: [IntegrationsController, AlibabaCatalogController, AlibabaOrderPreviewController],
  providers: [
    CredentialCryptoService,
    IntegrationsService,
    AlibabaOfficialClient,
    AlibabaAccountRouter,
    MockAlibaba1688CatalogClient,
    MockAlibaba1688OrderPreviewClient,
    AlibabaCatalogService,
    AlibabaOrderPreviewService,
  ],
  exports: [AlibabaAccountRouter, AlibabaOfficialClient],
})
export class IntegrationsModule implements OnModuleInit {
  constructor(private readonly mockCatalog: MockAlibaba1688CatalogClient) {}

  onModuleInit(): void {
    // 演示链路商品目录（真实开关开启后不读这里）
    seedDemoAlibabaCatalog(this.mockCatalog);
  }
}
