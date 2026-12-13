// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Headers, Param, Post, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../auth/decorators/auth.decorators';
import { IncomingOrderDto } from '../orders/dto/order-webhook.dto';
import {
  WebhooksService,
  type ConnectTestDto,
  type OrderWebhookRequestContext,
  type PluginSkuSyncDto,
} from './webhooks.service';

@Controller('webhooks')
// Webhook 入站使用独立高阈值命名策略，跳过面向管理端的 default 策略，
// 避免订单事件突发/重试被普通用户阈值误伤；HMAC/Nonce/幂等强认证保持不变。
@SkipThrottle({ default: true })
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Public()
  @Post(':tenantId/:storeId/connect-test')
  connectTest(
    @Param('tenantId') tenantId: string,
    @Param('storeId') storeId: string,
    @Headers('x-supplybridge-signature') signature: string | undefined,
    @Headers('x-supplybridge-api-key') apiKey: string | undefined,
    @Req() req: Request,
    @Body() body: ConnectTestDto,
  ) {
    return this.webhooks.connectTest(
      tenantId,
      storeId,
      signature,
      apiKey,
      this.rawBody(req, body),
      body,
    );
  }

  @Public()
  @Post(':tenantId/:storeId/skus')
  syncSkus(
    @Param('tenantId') tenantId: string,
    @Param('storeId') storeId: string,
    @Headers('x-supplybridge-signature') signature: string | undefined,
    @Headers('x-supplybridge-api-key') apiKey: string | undefined,
    @Req() req: Request,
    @Body() body: PluginSkuSyncDto,
  ) {
    return this.webhooks.syncSkus(
      tenantId,
      storeId,
      signature,
      apiKey,
      this.rawBody(req, body),
      body,
    );
  }

  private rawBody(req: Request, body: unknown): Buffer {
    const rb = (req as Request & { rawBody?: Buffer }).rawBody;
    return Buffer.isBuffer(rb) ? rb : Buffer.from(JSON.stringify(body));
  }

  @Public()
  @Post(':tenantId/:storeId/after-sales')
  receiveAfterSales(
    @Param('tenantId') tenantId: string,
    @Param('storeId') storeId: string,
    @Headers('x-supplybridge-signature') signature: string | undefined,
    @Headers('x-supplybridge-api-key') apiKey: string | undefined,
    @Headers('x-supplybridge-protocol') protocol: string | undefined,
    @Headers('x-supplybridge-timestamp') timestamp: string | undefined,
    @Headers('x-supplybridge-nonce') nonce: string | undefined,
    @Req() req: Request,
    @Body() body: { externalOrderId?: string; type?: string; reason?: string; currency?: string; items?: Array<{ sku?: string; quantity?: number; title?: string }> },
  ) {
    const context: OrderWebhookRequestContext = {
      method: req.method,
      path: req.path,
      headers: { signature, apiKey, protocol, timestamp, nonce },
    };
    return this.webhooks.receiveAfterSales(tenantId, storeId, context, this.rawBody(req, body), body);
  }

  @Public()
  @Post(':tenantId/:storeId/orders')
  receive(
    @Param('tenantId') tenantId: string,
    @Param('storeId') storeId: string,
    @Headers('x-supplybridge-signature') signature: string | undefined,
    @Headers('x-supplybridge-api-key') apiKey: string | undefined,
    @Headers('x-supplybridge-protocol') protocol: string | undefined,
    @Headers('x-supplybridge-timestamp') timestamp: string | undefined,
    @Headers('x-supplybridge-nonce') nonce: string | undefined,
    @Req() req: Request,
    @Body() body: IncomingOrderDto,
  ) {
    const context: OrderWebhookRequestContext = {
      // req.path 已包含全局前缀（/api/v1），与插件签名时使用的请求路径逐字节一致。
      method: req.method,
      path: req.path,
      headers: { signature, apiKey, protocol, timestamp, nonce },
    };
    return this.webhooks.receiveOrder(
      tenantId,
      storeId,
      context,
      this.rawBody(req, body),
      body,
    );
  }
}
