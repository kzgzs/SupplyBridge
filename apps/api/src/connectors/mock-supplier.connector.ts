// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { RedisService } from '../redis/redis.service';
import {
  ConnectorError,
  executeConnectorOperation,
  type ConnectorErrorCode,
  type ConnectorOperationResult,
  type PurchaseOrderExistenceRecord,
  type RemoteInventory,
  type CreateSupplierOrderInput,
  type ShipmentRecord,
  type SupplierConnector,
  type SupplierConnectorCapabilities,
  type SupplierOrderRecord,
} from './connector-sdk';
import { SupplierTimeoutError } from './supplier-connector.types';

const RETRYABLE_ERROR_CODES = new Set<ConnectorErrorCode>(['TIMEOUT', 'RATE_LIMITED', 'SYSTEM_ERROR', 'NETWORK_ERROR']);

@Injectable()
export class MockSupplierConnector implements SupplierConnector {
  constructor(private readonly redis: RedisService) {}

  private key(idempotencyKey: string): string {
    const hash = createHash('sha256').update(idempotencyKey).digest('hex');
    return `mock:supplier-order:${hash}`;
  }

  private timeoutKey(idempotencyKey: string): string {
    return `mock:supplier-timeout:${idempotencyKey}`;
  }

  private failureKey(idempotencyKey: string): string {
    return `mock:supplier-failure:${idempotencyKey}`;
  }

  private cancelSupportedKey(idempotencyKey: string): string {
    return `mock:supplier-cancel-supported:${idempotencyKey}`;
  }

  private cancelFailureKey(idempotencyKey: string): string {
    return `mock:supplier-cancel-failure:${idempotencyKey}`;
  }

  private queryFailureKey(idempotencyKey: string): string {
    return `mock:supplier-query-failure:${idempotencyKey}`;
  }

  private temporaryNotFoundKey(idempotencyKey: string): string {
    return `mock:supplier-temporary-not-found:${idempotencyKey}`;
  }

  private inventoryKey(supplierProductId: string): string {
    const hash = createHash('sha256').update(supplierProductId).digest('hex')
    return `mock:supplier-inventory:${hash}`
  }

  private inventoryFailureKey(supplierProductId: string): string {
    return `mock:supplier-inventory-failure:${supplierProductId}`
  }

  async armQueryFailureOnce(idempotencyKey: string, code: ConnectorErrorCode): Promise<void> {
    await this.redis.client.set(this.queryFailureKey(idempotencyKey), code);
  }

  async armTemporaryNotFoundOnce(idempotencyKey: string): Promise<void> {
    await this.redis.client.set(this.temporaryNotFoundKey(idempotencyKey), '1');
  }

  async seedInventory(supplierProductId: string, quantity: number): Promise<void> {
    if (!supplierProductId || quantity < 0) throw ConnectorError.invalidRequest('库存数据无效');
    await this.redis.client.set(
      this.inventoryKey(supplierProductId),
      JSON.stringify({ quantity, updatedAt: new Date().toISOString() }),
    );
  }

  async armInventoryFailureOnce(supplierProductId: string, code: ConnectorErrorCode): Promise<void> {
    await this.redis.client.set(this.inventoryFailureKey(supplierProductId), code);
  }

  async armAcceptedStatus(idempotencyKey: string): Promise<void> {
    const existing = await this.redis.client.get(this.key(idempotencyKey));
    const record = existing
      ? { ...(JSON.parse(existing) as SupplierOrderRecord), status: 'ACCEPTED' as const }
      : { supplierOrderNumber: `MOCK-${randomUUID().slice(0, 12).replaceAll('-', '').toUpperCase()}`, status: 'ACCEPTED' as const, createdAt: new Date().toISOString() };
    await this.redis.client.set(this.key(idempotencyKey), JSON.stringify(record));
  }

  async armShippedStatus(idempotencyKey: string): Promise<void> {
    const existing = await this.redis.client.get(this.key(idempotencyKey));
    const record = existing
      ? { ...(JSON.parse(existing) as SupplierOrderRecord), status: 'SHIPPED' as const }
      : { supplierOrderNumber: `MOCK-${randomUUID().slice(0, 12).replaceAll('-', '').toUpperCase()}`, status: 'SHIPPED' as const, createdAt: new Date().toISOString() };
    await this.redis.client.set(this.key(idempotencyKey), JSON.stringify(record));
  }

  async armUnknownStatus(idempotencyKey: string): Promise<void> {
    const hash = createHash('sha256').update(`unknown-${idempotencyKey}`).digest('hex');
    await this.redis.client.set(
      this.key(idempotencyKey),
      JSON.stringify({ supplierOrderNumber: `MOCK-UNK-${hash.slice(0, 8).toUpperCase()}`, status: 'WAITING_REPLY', createdAt: new Date().toISOString() }),
    );
  }

  async armStatusUnavailable(idempotencyKey: string, supplierOrderNumber: string): Promise<void> {
    await this.redis.client.set(
      this.key(idempotencyKey),
      JSON.stringify({ supplierOrderNumber, createdAt: new Date().toISOString() }),
    );
  }

  async armMissingSupplierOrderNumber(idempotencyKey: string): Promise<void> {
    await this.redis.client.set(
      this.key(idempotencyKey),
      JSON.stringify({ status: 'RECEIVED', createdAt: new Date().toISOString() }),
    );
  }
  async armRejectedStatus(idempotencyKey: string): Promise<void> {
    const existing = await this.redis.client.get(this.key(idempotencyKey));
    const record = existing
      ? { ...(JSON.parse(existing) as SupplierOrderRecord), status: 'REJECTED' as const }
      : { supplierOrderNumber: `MOCK-${randomUUID().slice(0,12).replaceAll('-', '').toUpperCase()}`, status: 'REJECTED' as const, createdAt: new Date().toISOString() };
    await this.redis.client.set(this.key(idempotencyKey), JSON.stringify(record));
  }

  async armCancelledStatus(idempotencyKey: string): Promise<void> {
    const existing = await this.redis.client.get(this.key(idempotencyKey));
    const record = existing
      ? { ...(JSON.parse(existing) as SupplierOrderRecord), status: 'CANCELLED' as const }
      : { supplierOrderNumber: `MOCK-${randomUUID().slice(0,12).replaceAll('-', '').toUpperCase()}`, status: 'CANCELLED' as const, createdAt: new Date().toISOString() };
    await this.redis.client.set(this.key(idempotencyKey), JSON.stringify(record));
  }
  async armCancelSupported(idempotencyKey: string): Promise<void> {
    await this.redis.client.set(this.cancelSupportedKey(idempotencyKey), '1');
  }

  async armCancelFailureOnce(
    idempotencyKey: string,
    code: ConnectorErrorCode,
  ): Promise<void> {
    await this.redis.client.set(this.cancelFailureKey(idempotencyKey), code);
  }

  describeCapabilities(): SupplierConnectorCapabilities {
    const supported = { status: 'supported' as const };
    const unsupported = {
      status: 'unsupported' as const,
      reason: '当前模拟供应商未实现该能力',
    };
    const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return {
      idempotentCreate: true,
      authorize: supported,
      testConnection: supported,
      createPurchaseOrder: supported,
      getPurchaseOrderStatus: supported,
      purchaseOrderExists: supported,
      queryInventory: supported,
      cancelPurchaseOrder: unsupported,
      fetchShipment: unsupported,
    };
  }

  async armTimeoutOnce(idempotencyKey: string): Promise<void> {
    await this.redis.client.set(this.timeoutKey(idempotencyKey), '1');
  }

  async armFailureOnce(idempotencyKey: string, code: ConnectorErrorCode): Promise<void> {
    await this.redis.client.set(this.failureKey(idempotencyKey), code);
  }

  private validateInput(input: CreateSupplierOrderInput): void {
    if (!input.idempotencyKey || !input.tenantId || !input.purchaseOrderId || !input.supplierId) {
      throw ConnectorError.invalidRequest('创建采购单缺少必要标识');
    }
    if (!input.currency || input.items.length === 0) {
      throw ConnectorError.invalidRequest('创建采购单缺少币种或商品明细');
    }
    if (input.items.some((item) => !item.supplierProductId || item.quantity <= 0 || !item.costPrice)) {
      throw ConnectorError.invalidRequest('采购单明细包含无效商品、数量或价格');
    }
  }

  async create(input: CreateSupplierOrderInput): Promise<SupplierOrderRecord> {
    const timeoutArmed = await this.redis.client.getdel(this.timeoutKey(input.idempotencyKey));
    if (timeoutArmed) throw new SupplierTimeoutError();

    const failureCode = (await this.redis.client.getdel(this.failureKey(input.idempotencyKey))) as ConnectorErrorCode | null;
    if (failureCode) {
      const messages: Partial<Record<ConnectorErrorCode, string>> = {
        TIMEOUT: '供应商系统响应超时',
        RATE_LIMITED: '供应商系统触发限流',
        UNAUTHORIZED: '供应商授权过期或凭据无效',
        UNSUPPORTED: '供应商不支持自动创建采购单',
        REQUIRES_MANUAL: '供应商要求人工确认采购单',
        SYSTEM_ERROR: '供应商系统错误',
        INVALID_REQUEST: '供应商拒绝了无效采购单参数',
        UNKNOWN: '供应商返回未知错误',
      };
      throw new ConnectorError(
        messages[failureCode] ?? '供应商未知错误',
        failureCode,
        RETRYABLE_ERROR_CODES.has(failureCode),
      );
    }

    this.validateInput(input);

    const key = this.key(input.idempotencyKey);
    const existing = await this.redis.client.get(key);
    if (existing) return JSON.parse(existing) as SupplierOrderRecord;

    const record: SupplierOrderRecord = {
      supplierOrderNumber: `MOCK-${randomUUID().slice(0, 12).replaceAll('-', '').toUpperCase()}`,
      status: 'RECEIVED',
      createdAt: new Date().toISOString(),
    };
    await this.redis.client.set(key, JSON.stringify(record));
    return record;
  }

  async getStatus(idempotencyKey: string): Promise<SupplierOrderRecord | PurchaseOrderExistenceRecord | null> {
    const failureCode = (await this.redis.client.getdel(this.queryFailureKey(idempotencyKey))) as ConnectorErrorCode | null;
    if (failureCode) {
      throw new ConnectorError('供应商采购状态查询失败', failureCode, RETRYABLE_ERROR_CODES.has(failureCode));
    }
    const temporaryNotFound = await this.redis.client.getdel(this.temporaryNotFoundKey(idempotencyKey));
    if (temporaryNotFound) {
      const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return {
        exists: false,
        reason: 'TEMPORARILY_NOT_FOUND',
        checkedAt: new Date().toISOString(),
      } as unknown as SupplierOrderRecord;
    }
    const raw = await this.redis.client.get(this.key(idempotencyKey));
    return raw ? (JSON.parse(raw) as SupplierOrderRecord) : null;
  }

  async testConnection(_input?: { tenantId: string; supplierId: string }): Promise<ConnectorOperationResult<{ checkedAt: string }>> {
    const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return { status: 'supported', data: { checkedAt: new Date().toISOString() } };
  }

  createPurchaseOrder(input: CreateSupplierOrderInput): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(() => this.create(input));
  }

  async purchaseOrderExists(idempotencyKey: string): Promise<ConnectorOperationResult<PurchaseOrderExistenceRecord>> {
    return executeConnectorOperation(async () => {
      const record = await this.getStatus(idempotencyKey);
      if (!record) {
        const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return {
          exists: false,
          reason: 'NOT_FOUND',
          checkedAt: new Date().toISOString(),
        };
      }
      if ('exists' in record) return record;
      const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return {
        exists: true,
        supplierOrderNumber: record.supplierOrderNumber,
        status: record.status,
        checkedAt: new Date().toISOString(),
      };
    });
  }

  async getPurchaseOrderStatus(idempotencyKey: string): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return executeConnectorOperation(async () => {
      const status = await this.getStatus(idempotencyKey);
      if (!status) throw ConnectorError.invalidRequest('供应商采购单不存在');
      if ('exists' in status) {
        throw new ConnectorError('供应商状态暂时不可读', 'TEMPORARILY_NOT_FOUND', true);
      }
      return status;
    });
  }

  async queryInventory(supplierProductId: string): Promise<ConnectorOperationResult<RemoteInventory>> {
    return executeConnectorOperation(async () => {
      const failureCode = (await this.redis.client.getdel(
        this.inventoryFailureKey(supplierProductId),
      )) as ConnectorErrorCode | null;
      if (failureCode) {
        throw new ConnectorError(
          '供应商库存查询失败',
          failureCode,
          RETRYABLE_ERROR_CODES.has(failureCode),
        );
      }
      const raw = await this.redis.client.get(this.inventoryKey(supplierProductId));
      if (!raw) throw ConnectorError.invalidRequest('供应商商品库存记录不存在');
      const data = JSON.parse(raw) as { quantity: number };
      const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return { supplierProductId, quantity: data.quantity, observedAt: new Date().toISOString() };
    });
  }

  async supportsCancel(idempotencyKey: string): Promise<boolean> {
    return Boolean(await this.redis.client.get(this.cancelSupportedKey(idempotencyKey)));
  }
  async cancelPurchaseOrder(input: {
    idempotencyKey: string;
    reason?: string;
  }): Promise<ConnectorOperationResult<never>> {
    const supported = await this.redis.client.get(
      this.cancelSupportedKey(input.idempotencyKey),
    );
    if (!supported) {
      const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return {
        status: 'unsupported',
        code: 'UNSUPPORTED',
        error: '当前模拟供应商尚未实现取消采购单能力',
        retryable: false,
      };
    }

    const failureCode = (await this.redis.client.getdel(
      this.cancelFailureKey(input.idempotencyKey),
    )) as ConnectorErrorCode | null;
    if (failureCode) {
      const messages: Partial<Record<ConnectorErrorCode, string>> = {
        TIMEOUT: '供应商取消接口响应超时',
        RATE_LIMITED: '供应商取消接口触发限流',
        SYSTEM_ERROR: '供应商取消接口系统错误',
        UNAUTHORIZED: '供应商授权过期，无法取消采购单',
        INVALID_REQUEST: '供应商取消请求参数错误',
        CANCEL_REJECTED: '供应商拒绝取消采购单',
        UNKNOWN: '供应商取消结果未知',
      };
      const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return {
        status: 'failed',
        code: failureCode as Exclude<ConnectorErrorCode, 'UNSUPPORTED' | 'REQUIRES_MANUAL'>,
        error: messages[failureCode] ?? '供应商取消失败',
        retryable: RETRYABLE_ERROR_CODES.has(failureCode),
      };
    }

    const supportedExchange = {
      status: 'supported' as const,
      reason: 'Mock 支持；真实供应商接入前仍须重新验证',
    };
    return { status: 'supported', data: undefined as never };
  }

  fetchShipment(): Promise<ConnectorOperationResult<ShipmentRecord>> {
    return Promise.resolve({
      status: 'unsupported',
      code: 'UNSUPPORTED',
      error: '当前模拟供应商尚未实现物流查询能力',
      retryable: false,
    });
  }
}


