// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ForbiddenException, Injectable } from '@nestjs/common';
import { IntegrationStatus, type IntegrationAccount, type Supplier } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 1688 账号确定性路由错误码（第四十四阶段）。
 * 全部为不可静默降级的配置/归属错误：预览阶段抛 HTTP 403，Outbox 阶段转不可重试死信。
 */
export type AlibabaAccountRouteErrorCode =
  | 'STORE_CONTEXT_REQUIRED'
  | 'STORE_TENANT_MISMATCH'
  | 'ACCOUNT_NOT_CONFIGURED'
  | 'ACCOUNT_ROUTE_AMBIGUOUS'
  | 'ACCOUNT_BINDING_UNRESOLVED'
  | 'TENANT_MISMATCH'
  | 'SUPPLIER_ACCOUNT_MISMATCH'
  | 'ACCOUNT_NOT_ACTIVE';

export class AlibabaAccountRouteException extends ForbiddenException {
  constructor(
    readonly errorCode: AlibabaAccountRouteErrorCode,
    message: string,
  ) {
    super({ errorCode, message });
  }
}

export interface AlibabaAccountRoute {
  account: IntegrationAccount;
  storeId: string;
}

interface SupplierAlibabaSettingsShape {
  accountId?: unknown;
}

/**
 * 1688 采购账号的唯一确定性解析入口。
 *
 * 选号规则（无任何 findFirst 静默选择）：
 * 1. 商店身份来自权威业务关系（预览=商品所属商店，执行=采购单→订单→商店），不允许前端传入；
 * 2. 账号绑定分两级，优先级固定：
 *    a. alibaba_supplier_account_bindings 中“供应商 × 商店”显式绑定（第四十五阶段）；
 *    b. 供应商 settings.alibaba1688.accountId 租户级默认绑定（第四十四阶段，保持兼容）；
 *    两级都不存在时 ACCOUNT_NOT_CONFIGURED 失败关闭；
 * 3. 商店级账号（storeId 非空）只能服务绑定商店；租户级账号（storeId 为空）必须
 *    显式 sharedAcrossStores=true 才允许跨商店使用，历史默认 false 失败关闭；
 * 4. 同商店存在多个候选且绑定的是租户级共享账号时，报 ACCOUNT_ROUTE_AMBIGUOUS 要求人工收敛。
 */
@Injectable()
export class AlibabaAccountRouter {
  constructor(private readonly prisma: PrismaService) {}

  /** 预览阶段：按权威商店与供应商显式绑定解析账号。 */
  async resolveForPreview(input: {
    tenantId: string;
    storeId: string | null | undefined;
    supplier: Supplier;
  }): Promise<AlibabaAccountRoute> {
    const storeId = this.requireStore(input.storeId);
    await this.assertStoreBelongsToTenant(input.tenantId, storeId);

    const accountId = await this.resolveBoundAccountId({
      tenantId: input.tenantId,
      storeId,
      supplier: input.supplier,
    });
    if (!accountId) {
      throw new AlibabaAccountRouteException(
        'ACCOUNT_NOT_CONFIGURED',
        '供应商未显式绑定 1688 采购授权账号，不能自动选择账号',
      );
    }

    const account = await this.prisma.integrationAccount.findUnique({ where: { id: accountId } });
    if (!account || account.provider !== 'ALIBABA_1688') {
      throw new AlibabaAccountRouteException(
        'ACCOUNT_BINDING_UNRESOLVED',
        '供应商绑定的 1688 授权账号不存在或类型不匹配',
      );
    }
    if (account.tenantId !== input.tenantId) {
      throw new AlibabaAccountRouteException(
        'TENANT_MISMATCH',
        '供应商绑定的 1688 授权账号不属于当前租户',
      );
    }
    this.assertActive(account);
    this.assertStoreScope(account, storeId);
    await this.assertNoAmbiguity(input.tenantId, storeId, account);

    return { account, storeId };
  }

  /**
   * 执行阶段：只校验预览/尝试上冻结的路由快照，绝不重新选号。
   * 账号被撤销、过期或商店作用域变化时失败关闭，由调用方转死信并审计。
   */
  async verifySnapshot(input: {
    tenantId: string;
    integrationAccountId: string | null | undefined;
    routedStoreId: string | null | undefined;
  }): Promise<AlibabaAccountRoute> {
    const storeId = this.requireStore(input.routedStoreId);
    if (!input.integrationAccountId) {
      throw new AlibabaAccountRouteException(
        'ACCOUNT_BINDING_UNRESOLVED',
        '采购路由快照缺少授权账号引用，历史数据不能自动补选账号',
      );
    }
    await this.assertStoreBelongsToTenant(input.tenantId, storeId);

    const account = await this.prisma.integrationAccount.findUnique({
      where: { id: input.integrationAccountId },
    });
    if (!account || account.provider !== 'ALIBABA_1688') {
      throw new AlibabaAccountRouteException(
        'ACCOUNT_BINDING_UNRESOLVED',
        '路由快照指向的 1688 授权账号不存在或类型不匹配',
      );
    }
    if (account.tenantId !== input.tenantId) {
      throw new AlibabaAccountRouteException(
        'TENANT_MISMATCH',
        '路由快照账号不属于当前租户',
      );
    }
    this.assertActive(account);
    this.assertStoreScope(account, storeId);
    return { account, storeId };
  }

  private requireStore(storeId: string | null | undefined): string {
    if (!storeId) {
      throw new AlibabaAccountRouteException(
        'STORE_CONTEXT_REQUIRED',
        '缺少权威商店上下文，不能确定 1688 授权账号作用域',
      );
    }
    return storeId;
  }

  private async assertStoreBelongsToTenant(tenantId: string, storeId: string): Promise<void> {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store || store.tenantId !== tenantId) {
      throw new AlibabaAccountRouteException(
        'STORE_TENANT_MISMATCH',
        '商店不存在或不属于当前租户',
      );
    }
  }

  private readBoundAccountId(supplier: Supplier): string | null {
    const settings = (supplier.settings ?? {}) as { alibaba1688?: SupplierAlibabaSettingsShape };
    const accountId = settings.alibaba1688?.accountId;
    return typeof accountId === 'string' && accountId ? accountId : null;
  }

  /**
   * 解析供应商在目标商店上的绑定账号，优先级固定且不做静默候选选择：
   * 1. “供应商 × 商店”显式绑定行（第四十五阶段，支持同供应商跨商店不同账号）；
   * 2. 供应商 settings 中的租户级默认账号（第四十四阶段路径，无商店绑定时原样生效）。
   */
  private async resolveBoundAccountId(input: {
    tenantId: string;
    storeId: string;
    supplier: Supplier;
  }): Promise<string | null> {
    const storeBinding = await this.prisma.alibabaSupplierAccountBinding.findUnique({
      where: {
        tenantId_supplierId_storeId: {
          tenantId: input.tenantId,
          supplierId: input.supplier.id,
          storeId: input.storeId,
        },
      },
    });
    if (storeBinding) {
      return storeBinding.integrationAccountId;
    }
    return this.readBoundAccountId(input.supplier);
  }

  private assertActive(account: IntegrationAccount): void {
    const expired = account.expiresAt !== null && account.expiresAt.getTime() <= Date.now();
    if (account.status !== IntegrationStatus.ACTIVE || expired) {
      throw new AlibabaAccountRouteException(
        'ACCOUNT_NOT_ACTIVE',
        '1688 授权账号已撤销、过期或未激活',
      );
    }
  }

  private assertStoreScope(account: IntegrationAccount, storeId: string): void {
    if (account.storeId === storeId) return;
    if (account.storeId !== null) {
      throw new AlibabaAccountRouteException(
        'SUPPLIER_ACCOUNT_MISMATCH',
        '商店级 1688 授权账号不能服务其他商店',
      );
    }
    if (!account.sharedAcrossStores) {
      throw new AlibabaAccountRouteException(
        'SUPPLIER_ACCOUNT_MISMATCH',
        '租户级 1688 授权账号未显式开启跨商店共享，不能用于该商店采购',
      );
    }
  }

  private async assertNoAmbiguity(
    tenantId: string,
    storeId: string,
    bound: IntegrationAccount,
  ): Promise<void> {
    // 商店级精确绑定本身就是唯一人工决策，不再判歧义；
    // 仅当绑定的是租户级共享账号，而同商店还存在其他可用候选时要求人工收敛。
    if (bound.storeId !== null) return;
    const now = new Date();
    const candidates = await this.prisma.integrationAccount.findMany({
      where: {
        tenantId,
        provider: 'ALIBABA_1688',
        status: IntegrationStatus.ACTIVE,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        AND: [
          {
            OR: [
              { storeId },
              { storeId: null, sharedAcrossStores: true },
            ],
          },
        ],
      },
    });
    if (candidates.length > 1) {
      throw new AlibabaAccountRouteException(
        'ACCOUNT_ROUTE_AMBIGUOUS',
        '同商店存在多个可用 1688 授权候选，需移除多余账号或改绑商店级账号后再采购',
      );
    }
  }
}
