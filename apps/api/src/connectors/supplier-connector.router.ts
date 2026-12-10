// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { decryptCredential } from '../common/credential-crypto';
import { MockSupplierConnector } from './mock-supplier.connector';
import { CustomSupplyChainConnector } from './custom-supply-chain.connector';
import type {
  ConnectorOperationResult,
  ConnectorTestResult,
  CreateSupplierOrderInput,
  PurchaseOrderExistenceRecord,
  RemoteInventory,
  ShipmentRecord,
  SupplierConnector,
  SupplierConnectorCapabilities,
  SupplierOrderRecord,
} from './connector-sdk';

/**
 * 供应链渠道路由器：按供应商 channelType 把采购操作分发到对应连接器。
 * - MOCK（默认/查不到供应商）→ MockSupplierConnector，保持既有链路与测试行为不变；
 * - CUSTOM → 租户自定义供应链渠道（CustomSupplyChainConnector，标准 REST 契约）。
 * 业务服务统一注入本路由器；Mock 专用测试辅助方法仍通过 MockSupplierConnector 原 token 使用。
 */
@Injectable()
export class SupplierConnectorRouter implements SupplierConnector {
  constructor(
    private readonly mock: MockSupplierConnector,
    private readonly prisma: PrismaService,
  ) {}

  private static readonly UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private async customForSupplier(supplierId: string): Promise<CustomSupplyChainConnector | null> {
    if (!SupplierConnectorRouter.UUID_RE.test(supplierId)) return null;
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
      include: { tenant: { include: { customChannelConfig: true } } },
    });
    if (!supplier || supplier.channelType !== 'CUSTOM') return null;
    const cfg = supplier.tenant.customChannelConfig;
    if (!cfg || !cfg.enabled) return null;
    let token: string | undefined;
    if (cfg.tokenEnc) {
      try { token = decryptCredential(cfg.tokenEnc); } catch { token = undefined; }
    }
    return new CustomSupplyChainConnector({ baseUrl: cfg.baseUrl, token });
  }

  private async bySupplierId(supplierId: string): Promise<SupplierConnector> {
    return (await this.customForSupplier(supplierId)) ?? this.mock;
  }

  private async byKey(idempotencyKey: string): Promise<SupplierConnector> {
    // 推单链路的幂等键即采购单 ID（order-ingestion 以 po.id 作为 idempotencyKey）
    if (!SupplierConnectorRouter.UUID_RE.test(idempotencyKey)) return this.mock;
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id: idempotencyKey }, select: { supplierId: true } });
    if (!po) return this.mock;
    return this.bySupplierId(po.supplierId);
  }

  describeCapabilities(): SupplierConnectorCapabilities {
    return this.mock.describeCapabilities();
  }

  async testConnection(input: { tenantId: string; supplierId: string }): Promise<ConnectorOperationResult<ConnectorTestResult>> {
    return (await this.bySupplierId(input.supplierId)).testConnection(input);
  }

  async createPurchaseOrder(input: CreateSupplierOrderInput): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    const custom = await this.customForSupplier(input.supplierId);
    if (!custom) return this.mock.createPurchaseOrder(input);
    // 自定义渠道使用外部商品 ID：把内部 supplierProductId 映射为 externalProductId
    const ids = input.items.map((i) => i.supplierProductId).filter((id) => SupplierConnectorRouter.UUID_RE.test(id));
    const products = ids.length
      ? await this.prisma.supplierProduct.findMany({ where: { id: { in: ids } }, select: { id: true, externalProductId: true } })
      : [];
    const map = new Map(products.map((p) => [p.id, p.externalProductId]));
    return custom.createPurchaseOrder({
      ...input,
      items: input.items.map((i) => ({ ...i, supplierProductId: map.get(i.supplierProductId) ?? i.supplierProductId })),
    });
  }

  async getPurchaseOrderStatus(idempotencyKey: string): Promise<ConnectorOperationResult<SupplierOrderRecord>> {
    return (await this.byKey(idempotencyKey)).getPurchaseOrderStatus(idempotencyKey);
  }

  async purchaseOrderExists(idempotencyKey: string): Promise<ConnectorOperationResult<PurchaseOrderExistenceRecord>> {
    return (await this.byKey(idempotencyKey)).purchaseOrderExists(idempotencyKey);
  }

  async queryInventory(supplierProductId: string): Promise<ConnectorOperationResult<RemoteInventory>> {
    if (!SupplierConnectorRouter.UUID_RE.test(supplierProductId)) return this.mock.queryInventory(supplierProductId);
    const product = await this.prisma.supplierProduct.findUnique({
      where: { id: supplierProductId },
      select: { supplierId: true, externalProductId: true },
    });
    if (!product) return this.mock.queryInventory(supplierProductId);
    const custom = await this.customForSupplier(product.supplierId);
    if (!custom) return this.mock.queryInventory(supplierProductId);
    const result = await custom.queryInventory(product.externalProductId);
    // 回写内部 ID，保持上层链路字段一致
    if (result.status === 'supported') return { ...result, data: { ...result.data, supplierProductId } };
    return result;
  }

  async supportsCancel(idempotencyKey: string): Promise<boolean> {
    const connector = await this.byKey(idempotencyKey);
    return connector.supportsCancel ? connector.supportsCancel(idempotencyKey) : false;
  }

  async cancelPurchaseOrder(input: { idempotencyKey: string; reason?: string }): Promise<ConnectorOperationResult<never>> {
    return (await this.byKey(input.idempotencyKey)).cancelPurchaseOrder(input);
  }

  async fetchShipment(input: { idempotencyKey: string }): Promise<ConnectorOperationResult<ShipmentRecord>> {
    return (await this.byKey(input.idempotencyKey)).fetchShipment(input);
  }
}