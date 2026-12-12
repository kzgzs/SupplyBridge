// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { AfterSalesModule } from './after-sales/after-sales.module';
import { CatalogModule } from './catalog/catalog.module';
import { InventoryModule } from './inventory/inventory.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { AlibabaBridgeModule } from './integrations/connectors/alibaba-1688/alibaba-bridge.module';
import { HealthModule } from './health/health.module';
import { OperationsModule } from './operations/operations.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProcurementModule } from './procurement/procurement.module';
import { QueuesModule } from './queues/queues.module';
import { RedisModule } from './redis/redis.module';
import { RedisService } from './redis/redis.service';
import { TenantMembersModule } from './tenant-members/tenant-members.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { BillingModule } from './billing/billing.module';
import { ReportsModule } from './reports/reports.module';
import { FreightModule } from './freight/freight.module';
import { PricingModule } from './pricing/pricing.module';
import { NotificationsModule } from './notifications/notifications.module';
import { LogisticsModule } from './logistics/logistics.module';
import { InsightsModule } from './insights/insights.module';
import { SecurityModule } from './security/security.module';
import { PaymentsModule } from './payments/payments.module';
import { IsvModule } from './isv/isv.module';
import { OpenApiModule } from './openapi/openapi.module';
import { PlatformModule } from './platform/platform.module';
import { SiteModule } from './site/site.module';
import { CustomChannelModule } from './channels/custom-channel.module';
import { CollectionModule } from './collection/collection.module';
import { StoresModule } from './stores/stores.module';
import { FailClosedThrottlerGuard } from './throttle/fail-closed-throttler.guard';
import { RedisThrottlerStorage } from './throttle/redis-throttler.storage';
import { THROTTLER_POLICIES } from './throttle/throttle.policies';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    ThrottlerModule.forRootAsync({
      useFactory: (redisService: RedisService) => ({
        errorMessage: '请求过于频繁，请稍后再试',
        throttlers: [...THROTTLER_POLICIES],
        storage: new RedisThrottlerStorage(redisService),
      }),
      inject: [RedisService],
    }),
    QueuesModule,
    HealthModule,
    AuthModule,
    AfterSalesModule,
    CatalogModule,
    InventoryModule,
    IntegrationsModule,
    AlibabaBridgeModule,
    TenantMembersModule,
    OrdersModule,
    ProcurementModule,
    WebhooksModule,
    OperationsModule,
    BillingModule,
    ReportsModule,
    FreightModule,
    PricingModule,
    NotificationsModule,
    LogisticsModule,
    InsightsModule,
    SecurityModule,
    PaymentsModule,
    IsvModule,
    OpenApiModule,
    PlatformModule,
    SiteModule,
    CustomChannelModule,
    CollectionModule,
    StoresModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: FailClosedThrottlerGuard,
    },
  ],
})
export class AppModule {}
