// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import {
  ConnectorError,
  executeConnectorOperation,
  type CatalogConnector,
  type CatalogConnectorCapabilities,
  type ConnectorErrorCode,
  type RemoteInventory,
  type RemoteProduct,
  type RemoteProductPrice,
} from './connector-sdk';

export type CatalogFailureMode =
  | 'timeout'
  | 'error'
  | 'unsupported'
  | 'rate_limit'
  | 'unauthorized'
  | 'invalid_request'
  | 'manual'
  | 'unknown';

const KNOWN_FAILURE_MODES = new Set<CatalogFailureMode>([
  'timeout',
  'error',
  'unsupported',
  'rate_limit',
  'unauthorized',
  'invalid_request',
  'manual',
  'unknown',
]);

/**
 * 模拟供应商目录系统：库存/价格数据源，可编排故障与超时。
 */
@Injectable()
export class MockCatalogConnector implements CatalogConnector {
  constructor(private readonly redis: RedisService) {}

  private k(kind: string, id: string): string {
    return `mock:catalog:${kind}:${id}`;
  }

  /** 注册（或更新）某个供货商品在供应商侧的库存与价格。 */
  async seedRemote(input: {
    supplierId: string;
    supplierProductId: string;
    title: string;
    quantity: number;
    costPrice: string;
    currency: string;
  }): Promise<void> {
    await this.redis.client.hset(
      this.k('product', input.supplierProductId),
      new Map(Object.entries(input)),
    );
  }

  async armFailure(supplierProductId: string, mode: CatalogFailureMode): Promise<void> {
    await this.redis.client.set(this.k('fail', supplierProductId), mode);
  }

  private async failMode(supplierProductId: string): Promise<CatalogFailureMode | null> {
    const mode = await this.redis.client.get(this.k('fail', supplierProductId));
    if (mode && KNOWN_FAILURE_MODES.has(mode as CatalogFailureMode)) {
      await this.redis.client.del(this.k('fail', supplierProductId));
      return mode as CatalogFailureMode;
    }
    return null;
  }

  private assertProductId(supplierProductId: string): void {
    if (!supplierProductId) throw ConnectorError.invalidRequest('供货商品 ID 不能为空');
  }

  private throwForFailureMode(mode: CatalogFailureMode): never {
    const mapping: Record<CatalogFailureMode, { code: ConnectorErrorCode; message: string; retryable: boolean }> = {
      timeout: { code: 'TIMEOUT', message: '供应商库存查询超时', retryable: true },
      error: { code: 'SYSTEM_ERROR', message: '供应商系统错误', retryable: true },
      unsupported: { code: 'UNSUPPORTED', message: '供应商不支持库存查询，需要人工同步', retryable: false },
      rate_limit: { code: 'RATE_LIMITED', message: '供应商目录系统触发限流', retryable: true },
      unauthorized: { code: 'UNAUTHORIZED', message: '供应商目录授权过期或凭据无效', retryable: false },
      invalid_request: { code: 'INVALID_REQUEST', message: '供应商目录拒绝了无效请求参数', retryable: false },
      manual: { code: 'REQUIRES_MANUAL', message: '供应商目录需要人工查询或确认', retryable: false },
      unknown: { code: 'UNKNOWN', message: '供应商目录返回未知错误', retryable: false },
    };
    const item = mapping[mode];
    throw new ConnectorError(item.message, item.code, item.retryable);
  }

  async fetchInventory(supplierProductId: string): Promise<RemoteInventory> {
    this.assertProductId(supplierProductId);
    const mode = await this.failMode(supplierProductId);
    if (mode) this.throwForFailureMode(mode);

    const raw = await this.redis.client.hgetall(this.k('product', supplierProductId));
    if (!raw.supplierProductId) {
      throw ConnectorError.invalidRequest('供应商侧商品不存在');
    }
    return {
      supplierProductId,
      quantity: Number(raw.quantity),
      observedAt: new Date().toISOString(),
    };
  }

  async fetchProduct(supplierProductId: string): Promise<RemoteProduct> {
    this.assertProductId(supplierProductId);
    const mode = await this.failMode(supplierProductId);
    if (mode) this.throwForFailureMode(mode);

    const raw = await this.redis.client.hgetall(this.k('product', supplierProductId));
    if (!raw.supplierProductId) {
      throw ConnectorError.invalidRequest('供应商侧商品不存在');
    }
    return {
      supplierProductId,
      title: raw.title,
      costPrice: raw.costPrice,
      currency: raw.currency,
    };
  }

  async supportsInventory(supplierProductId: string): Promise<boolean> {
    const mode = await this.redis.client.get(this.k('fail', supplierProductId));
    return mode !== 'unsupported';
  }

  describeCapabilities(): CatalogConnectorCapabilities {
    const supported = { status: 'supported' as const };
    return {
      fetchProducts: supported,
      fetchInventory: supported,
      fetchPricing: supported,
    };
  }

  getProduct(supplierProductId: string) {
    return executeConnectorOperation(() => this.fetchProduct(supplierProductId));
  }

  queryInventory(supplierProductId: string) {
    return executeConnectorOperation(() => this.fetchInventory(supplierProductId));
  }

  getProductPricing(supplierProductId: string) {
    return executeConnectorOperation(async () => {
      const product = await this.fetchProduct(supplierProductId);
      const price: RemoteProductPrice = {
        supplierProductId: product.supplierProductId,
        costPrice: product.costPrice,
        currency: product.currency,
        observedAt: new Date().toISOString(),
      };
      return price;
    });
  }
}
