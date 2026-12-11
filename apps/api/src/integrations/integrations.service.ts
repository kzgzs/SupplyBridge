// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { IntegrationStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CredentialCryptoService } from './credential-crypto.service';
import { Alibaba1688OAuthClient } from './alibaba-oauth.client';
import { AlibabaOAuthProtocolError } from './alibaba-oauth.client';
import { AlibabaOfficialClient } from './alibaba-official.client';
import type { AlibabaOAuthClient, AlibabaTokenSet, StoredOAuthCredentials } from './alibaba-oauth.types';
import type { AccessTokenPayload } from '../auth/auth.types';
import type { UpsertSupplierStoreBindingDto } from './dto';

interface StatePayload {
  tenantId: string;
  userId: string;
  label?: string;
  createdAt: string;
}

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly crypto: CredentialCryptoService,
    @Optional() private readonly injectedClient?: AlibabaOAuthClient,
    @Optional() private readonly officialClient?: AlibabaOfficialClient,
  ) {}

  private official(): AlibabaOfficialClient {
    return this.officialClient ?? new AlibabaOfficialClient(this.crypto);
  }

  private client(): AlibabaOAuthClient {
    if (this.injectedClient) return this.injectedClient;
    const appKey = process.env.ALIBABA_1688_APP_KEY;
    const appSecret = process.env.ALIBABA_1688_APP_SECRET;
    const redirectUri = process.env.ALIBABA_1688_REDIRECT_URI;
    if (!appKey || !appSecret || !redirectUri) {
      throw new BadRequestException('1688 OAuth 未完整配置：需要 AppKey、AppSecret 和回调地址');
    }
    return new Alibaba1688OAuthClient(appKey, appSecret, redirectUri);
  }

  private async audit(
    tx: Prisma.TransactionClient,
    user: { tenantId: string; sub: string },
    action: string,
    targetId: string,
    metadata?: Prisma.InputJsonObject,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        tenantId: user.tenantId,
        actorId: user.sub,
        action,
        resourceType: 'integration_account',
        targetId,
        metadata,
      },
    });
  }

  async startAuthorization(user: AccessTokenPayload, label?: string) {
    const state = randomBytes(32).toString('base64url');
    const payload: StatePayload = { tenantId: user.tenantId, userId: user.sub, label, createdAt: new Date().toISOString() };
    await this.redis.client.set(`oauth:1688:state:${state}`, JSON.stringify(payload), 'EX', 600);
    const url = this.client().buildAuthorizeUrl({ state });
    return { state, authorizationUrl: url, expiresInSeconds: 600, mode: this.injectedClient ? 'MOCK' : 'OFFICIAL' };
  }

  private async consumeState(state: string): Promise<StatePayload> {
    const raw = await this.redis.client.getdel(`oauth:1688:state:${state}`);
    if (!raw) throw new BadRequestException('授权 state 无效、已过期或已使用');
    const payload = JSON.parse(raw) as StatePayload;
    if (Date.now() - new Date(payload.createdAt).getTime() > 10 * 60 * 1000) {
      throw new BadRequestException('授权 state 已过期');
    }
    return payload;
  }

  private credentialsFromToken(token: AlibabaTokenSet, appKey: string): StoredOAuthCredentials {
    return {
      appKey,
      aliId: token.aliId,
      resourceOwner: token.resourceOwner,
      memberId: token.memberId,
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      refreshTokenExpiresAt: token.refreshTokenExpiresAt?.toISOString(),
      obtainedAt: new Date().toISOString(),
    };
  }

  async handleCallback(code: string, state: string) {
    const payload = await this.consumeState(state);
    const client = this.client();
    const token = await client.exchangeCode({ code, redirectUri: process.env.ALIBABA_1688_REDIRECT_URI ?? '' });
    const appKey = this.injectedClient ? 'MOCK_APP' : process.env.ALIBABA_1688_APP_KEY!;
    const credentials = this.credentialsFromToken(token, appKey);
    const expiresAt = new Date(Date.now() + token.expiresInSeconds * 1000);

    const account = await this.prisma.$transaction(async (tx) => {
      const created = await tx.integrationAccount.create({
        data: {
          tenantId: payload.tenantId,
          provider: 'ALIBABA_1688',
          encryptedCredentials: this.crypto.encrypt(JSON.stringify(credentials)),
          status: IntegrationStatus.ACTIVE,
          expiresAt,
        },
      });
      await this.audit(tx, { tenantId: payload.tenantId, sub: payload.userId }, 'integration.1688.authorized', created.id, {
        memberId: token.memberId ?? null,
        mode: this.injectedClient ? 'MOCK' : 'OFFICIAL',
      });
      return created;
    });
    return { accountId: account.id, status: account.status, expiresAt, mode: this.injectedClient ? 'MOCK' : 'OFFICIAL' };
  }

  async listAccounts(user: AccessTokenPayload) {
    const accounts = await this.prisma.integrationAccount.findMany({
      where: { tenantId: user.tenantId, provider: 'ALIBABA_1688' },
      orderBy: { createdAt: 'desc' },
    });
    return accounts.map(({ encryptedCredentials: _encrypted, ...account }) => ({
      ...account,
      isExpired: !account.expiresAt || account.expiresAt <= new Date(),
    }));
  }

  private async getOwnedAccount(user: AccessTokenPayload, id: string) {
    const account = await this.prisma.integrationAccount.findFirst({
      where: { id, tenantId: user.tenantId, provider: 'ALIBABA_1688' },
    });
    if (!account) throw new NotFoundException('授权账号不存在或无权访问');
    return account;
  }

  async testAuthorization(user: AccessTokenPayload, id: string) {
    const account = await this.getOwnedAccount(user, id);
    const isExpired = !account.expiresAt || account.expiresAt <= new Date();
    return {
      accountId: account.id,
      status: account.status,
      localCheck: isExpired ? 'EXPIRED' : 'VALID',
      expiresAt: account.expiresAt,
      note: '本检查只证明本地保存状态；1688 远程撤销需在刷新或真实接口调用时确认',
    };
  }

  async revoke(user: AccessTokenPayload, id: string) {
    const account = await this.getOwnedAccount(user, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.integrationAccount.update({
        where: { id: account.id },
        data: { status: IntegrationStatus.REVOKED },
      });
      await this.audit(tx, user, 'integration.1688.revoked', id);
    });
    return { accountId: id, status: IntegrationStatus.REVOKED };
  }

  async refresh(user: AccessTokenPayload, id: string) {
    const owned = await this.getOwnedAccount(user, id);
    if (owned.status === IntegrationStatus.REVOKED) {
      throw new ForbiddenException('授权已解除，不能继续使用');
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('oauth-1688-refresh-' || ${id}::text))`;
      const current = await tx.integrationAccount.findFirstOrThrow({
        where: { id, tenantId: user.tenantId, provider: 'ALIBABA_1688' },
      });
      const stored = JSON.parse(this.crypto.decrypt(current.encryptedCredentials)) as StoredOAuthCredentials;
      if (stored.lastRefreshedAt && Date.now() - new Date(stored.lastRefreshedAt).getTime() < 30_000) {
        return { accountId: id, idempotent: true, status: current.status, expiresAt: current.expiresAt };
      }
      if (!stored.refreshToken) throw new ForbiddenException('该授权没有 Refresh Token，需要重新授权');
      try {
        const token = await this.client().refresh({ refreshToken: stored.refreshToken });
        const next: StoredOAuthCredentials = {
          ...stored,
          aliId: token.aliId ?? stored.aliId,
          resourceOwner: token.resourceOwner ?? stored.resourceOwner,
          memberId: token.memberId ?? stored.memberId,
          accessToken: token.accessToken,
          refreshToken: token.refreshToken ?? stored.refreshToken,
          refreshTokenExpiresAt: (token.refreshTokenExpiresAt ?? new Date(stored.refreshTokenExpiresAt ?? 0))?.toISOString(),
          lastRefreshedAt: new Date().toISOString(),
        };
        const expiresAt = new Date(Date.now() + token.expiresInSeconds * 1000);
        const updated = await tx.integrationAccount.update({
          where: { id },
          data: {
            encryptedCredentials: this.crypto.encrypt(JSON.stringify(next)),
            status: IntegrationStatus.ACTIVE,
            expiresAt,
          },
        });
        await this.audit(tx, user, 'integration.1688.refreshed', id, { mode: this.injectedClient ? 'MOCK' : 'OFFICIAL' });
        return { accountId: id, status: updated.status, expiresAt, idempotent: false };
      } catch (error) {
        if ((error instanceof AlibabaOAuthProtocolError && error.invalidGrant) || (error instanceof Error && Boolean((error as { invalidGrant?: boolean }).invalidGrant))) {
          await tx.integrationAccount.update({ where: { id }, data: { status: IntegrationStatus.REVOKED } });
          await this.audit(tx, user, 'integration.1688.refresh_revoked', id);
          return { accountId: id, status: IntegrationStatus.REVOKED, idempotent: false };
        }
        await this.audit(tx, user, 'integration.1688.refresh_ambiguous', id);
        return {
          accountId: id,
          status: current.status,
          idempotent: false,
          ambiguous: true,
          message: error instanceof Error ? error.message : '刷新结果未知',
        };
      }
    });
  }

  // ===== 第四十五阶段：跨商店共享开关、供应商账号绑定管理（全部租户隔离 + 审计，不记录任何密钥） =====

  /**
   * 修改租户级账号的跨商店共享标记。
   * 仅租户级账号（storeId 为空）允许该开关；商店级账号本身只能服务绑定商店，开启共享无意义。
   */
  async setSharedAcrossStores(user: AccessTokenPayload, id: string, shared: boolean) {
    const account = await this.getOwnedAccount(user, id);
    if (account.storeId) {
      throw new BadRequestException('商店级授权账号仅服务绑定商店，不需要跨商店共享开关');
    }
    if (account.sharedAcrossStores === shared) {
      return { accountId: id, sharedAcrossStores: shared, idempotent: true };
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.integrationAccount.update({
        where: { id: account.id },
        data: { sharedAcrossStores: shared },
      });
      await this.audit(tx, user, 'integration.1688.shared_scope_updated', id, {
        from: account.sharedAcrossStores,
        to: shared,
      });
      return { accountId: id, sharedAcrossStores: updated.sharedAcrossStores, idempotent: false };
    });
  }

  private async getOwnedSupplier(user: AccessTokenPayload, supplierId: string) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier || supplier.tenantId !== user.tenantId) {
      throw new NotFoundException('供应商不存在或无权访问');
    }
    return supplier;
  }

  private async assertStoreOwned(user: AccessTokenPayload, storeId: string) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store || store.tenantId !== user.tenantId) {
      throw new BadRequestException('商店不存在或不属于当前租户');
    }
    return store;
  }

  /**
   * 绑定前账号校验：必须是本租户 ACTIVE 的 1688 账号。
   * - 商店级绑定（提供 storeId）：商店级账号只能绑定其所属商店；
   * - 供应商默认绑定（不提供 storeId）：商店级账号不允许作为跨商店默认账号。
   */
  private async getActiveAccountForBinding(user: AccessTokenPayload, accountId: string, storeId?: string) {
    const account = await this.prisma.integrationAccount.findFirst({
      where: { id: accountId, tenantId: user.tenantId, provider: 'ALIBABA_1688' },
    });
    if (!account) throw new BadRequestException('1688 授权账号不存在或无权访问');
    if (account.status !== IntegrationStatus.ACTIVE) {
      throw new BadRequestException('只能绑定 ACTIVE 状态的授权账号');
    }
    if (storeId === undefined) {
      if (account.storeId) {
        throw new BadRequestException('商店级授权账号不能设为供应商租户级默认账号');
      }
    } else if (account.storeId && account.storeId !== storeId) {
      throw new BadRequestException('商店级授权账号只能绑定到其所属商店');
    }
    return account;
  }

  async listSupplierStoreBindings(user: AccessTokenPayload, supplierId: string) {
    const supplier = await this.getOwnedSupplier(user, supplierId);
    return this.prisma.alibabaSupplierAccountBinding.findMany({
      where: { tenantId: user.tenantId, supplierId: supplier.id },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * 第四十六阶段：绑定管理页一次性选项数据（租户内、服务端强制租户隔离）。
   * 仅返回选择/展示所需安全字段，凭据密文在 select 阶段即不取；
   * 数量设上限保护，避免无界读取（当前无通用分页规范，沿用固定上限的最小方案）。
   *
   * 第四十七阶段：每个集合多取 1 条（limit + 1）探测是否存在第 limit+1 条数据，
   * 实际返回仍截断到 limit，并通过各集合的 truncated 标记显式暴露截断状态，
   * 避免前端把不完整列表误展示为完整数据。
   */
  static readonly BINDING_OPTION_LIMIT = 200;

  async getBindingOptions(user: AccessTokenPayload) {
    const limit = IntegrationsService.BINDING_OPTION_LIMIT;
    const probeLimit = limit + 1;
    const [stores, suppliers, accounts] = await Promise.all([
      this.prisma.store.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true, status: true, platform: true, updatedAt: true },
        orderBy: { createdAt: 'asc' },
        take: probeLimit,
      }),
      this.prisma.supplier.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true, status: true, code: true, settings: true, updatedAt: true },
        orderBy: { createdAt: 'asc' },
        take: probeLimit,
      }),
      this.prisma.integrationAccount.findMany({
        where: { tenantId: user.tenantId, provider: 'ALIBABA_1688' },
        // 显式列举安全列，encryptedCredentials 不进入查询结果。
        select: {
          id: true,
          provider: true,
          status: true,
          expiresAt: true,
          storeId: true,
          sharedAcrossStores: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: probeLimit,
      }),
    ]);

    return {
      stores: stores.slice(0, limit).map((store) => ({
        id: store.id,
        name: store.name,
        status: store.status,
        platform: store.platform,
        updatedAt: store.updatedAt,
      })),
      storesTruncated: stores.length > limit,
      suppliers: suppliers.slice(0, limit).map((supplier) => {
        const settings = (supplier.settings ?? {}) as { alibaba1688?: { accountId?: unknown } };
        const defaultAccountId =
          typeof settings.alibaba1688?.accountId === 'string' ? settings.alibaba1688.accountId : null;
        return {
          id: supplier.id,
          name: supplier.name,
          code: supplier.code,
          status: supplier.status,
          defaultAccountId,
          updatedAt: supplier.updatedAt,
        };
      }),
      suppliersTruncated: suppliers.length > limit,
      accounts: accounts.slice(0, limit).map((account) => ({
        ...account,
        // 无独立名称字段，使用短 ID 脱敏标签；绝不回推任何凭据内容。
        maskedLabel: `1688 账号 ${account.id.slice(0, 8)}`,
        isExpired: !account.expiresAt || account.expiresAt <= new Date(),
      })),
      accountsTruncated: accounts.length > limit,
      limit,
    };
  }

  /**
   * 第四十六阶段：租户内全部商店级绑定（带商店/供应商/账号安全快照字段），
   * 供管理页表格一次渲染；账号失效状态由 status/expiresAt 表达，与“绑定已删除”严格区分。
   *
   * 第四十七阶段：响应改为 { items, truncated, limit }，多取 1 条探测截断，
   * 截断时前端必须展示“仅显示前 200 条”提示，不得伪装成完整列表。
   */
  async listAllStoreBindings(user: AccessTokenPayload) {
    const limit = IntegrationsService.BINDING_OPTION_LIMIT;
    const bindings = await this.prisma.alibabaSupplierAccountBinding.findMany({
      where: { tenantId: user.tenantId },
      include: {
        store: { select: { id: true, name: true, status: true } },
        supplier: { select: { id: true, name: true, status: true, code: true } },
        integrationAccount: {
          select: {
            id: true,
            status: true,
            expiresAt: true,
            storeId: true,
            sharedAcrossStores: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: limit + 1,
    });
    const items = bindings.slice(0, limit).map((binding) => ({
      id: binding.id,
      supplierId: binding.supplierId,
      storeId: binding.storeId,
      integrationAccountId: binding.integrationAccountId,
      createdAt: binding.createdAt,
      updatedAt: binding.updatedAt,
      updatedBy: binding.updatedBy,
      store: binding.store,
      supplier: binding.supplier,
      account: {
        ...binding.integrationAccount,
        maskedLabel: `1688 账号 ${binding.integrationAccountId.slice(0, 8)}`,
        isExpired:
          !binding.integrationAccount.expiresAt ||
          binding.integrationAccount.expiresAt <= new Date(),
        // 绑定仍在但账号不可用：前端必须失败关闭展示，不等同于删除绑定。
        usable:
          binding.integrationAccount.status === IntegrationStatus.ACTIVE &&
          Boolean(binding.integrationAccount.expiresAt) &&
          binding.integrationAccount.expiresAt! > new Date(),
      },
    }));
    return { items, truncated: bindings.length > limit, limit };
  }

  async upsertSupplierStoreBinding(
    user: AccessTokenPayload,
    supplierId: string,
    dto: UpsertSupplierStoreBindingDto,
  ) {
    const supplier = await this.getOwnedSupplier(user, supplierId);
    await this.assertStoreOwned(user, dto.storeId);
    const account = await this.getActiveAccountForBinding(user, dto.integrationAccountId, dto.storeId);
    const where = {
      tenantId_supplierId_storeId: {
        tenantId: user.tenantId,
        supplierId: supplier.id,
        storeId: dto.storeId,
      },
    };
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.alibabaSupplierAccountBinding.findUnique({ where });
      const binding = await tx.alibabaSupplierAccountBinding.upsert({
        where,
        create: {
          tenantId: user.tenantId,
          supplierId: supplier.id,
          storeId: dto.storeId,
          integrationAccountId: account.id,
          createdBy: user.sub,
          updatedBy: user.sub,
        },
        update: { integrationAccountId: account.id, updatedBy: user.sub },
      });
      await this.audit(
        tx,
        user,
        existing
          ? 'integration.1688.supplier_store_binding_updated'
          : 'integration.1688.supplier_store_binding_created',
        binding.id,
        { supplierId: supplier.id, storeId: dto.storeId, integrationAccountId: account.id },
      );
      return binding;
    });
  }

  async deleteSupplierStoreBinding(user: AccessTokenPayload, supplierId: string, storeId: string) {
    const supplier = await this.getOwnedSupplier(user, supplierId);
    await this.assertStoreOwned(user, storeId);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.alibabaSupplierAccountBinding.findUnique({
        where: {
          tenantId_supplierId_storeId: { tenantId: user.tenantId, supplierId: supplier.id, storeId },
        },
      });
      if (!existing) throw new NotFoundException('供应商商店级账号绑定不存在');
      await tx.alibabaSupplierAccountBinding.delete({ where: { id: existing.id } });
      await this.audit(tx, user, 'integration.1688.supplier_store_binding_deleted', existing.id, {
        supplierId: supplier.id,
        storeId,
        integrationAccountId: existing.integrationAccountId,
      });
      return { deleted: true, supplierId: supplier.id, storeId };
    });
  }

  /**
   * 设置/解除供应商租户级默认 1688 账号（写入 supplier.settings.alibaba1688.accountId）。
   * 保留 settings 中其它键不变；商店级绑定优先于该默认值（见 AlibabaAccountRouter）。
   */
  async setSupplierDefaultAccount(
    user: AccessTokenPayload,
    supplierId: string,
    accountId?: string | null,
  ) {
    const supplier = await this.getOwnedSupplier(user, supplierId);
    if (accountId) {
      await this.getActiveAccountForBinding(user, accountId);
    }
    const currentSettings = (supplier.settings ?? {}) as Prisma.JsonObject;
    const alibaba1688 = {
      ...((currentSettings.alibaba1688 as Prisma.JsonObject | undefined) ?? {}),
    } as Prisma.JsonObject;
    if (accountId) {
      alibaba1688.accountId = accountId;
    } else {
      delete alibaba1688.accountId;
    }
    const nextSettings: Prisma.JsonObject = { ...currentSettings, alibaba1688 };
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.supplier.update({
        where: { id: supplier.id },
        data: { settings: nextSettings },
      });
      await this.audit(tx, user, 'integration.1688.supplier_default_account_set', supplier.id, {
        supplierId: supplier.id,
        integrationAccountId: accountId ?? null,
      });
      return { supplierId: supplier.id, settings: updated.settings };
    });
  }

  // ===== 第五十一阶段：1688 手动凭据（自用入驻）+ 远程验证 + 按商店真实采购开关 =====

  /**
   * 手动录入商家自己的 1688 应用凭据（AppKey/AppSecret/accessToken）。
   * 加密入库、绝不明文回显；authType=MANUAL 标记区别于 OAuth 账号。
   * 可选绑定到商店（storeId），不绑则为租户级账号。
   */
  async createManualAccount(user: AccessTokenPayload, dto: {
    label: string;
    appKey: string;
    appSecret: string;
    accessToken: string;
    refreshToken?: string;
    storeId?: string;
  }) {
    if (dto.storeId) {
      await this.assertStoreOwned(user, dto.storeId);
    }
    const credentials: StoredOAuthCredentials = {
      appKey: dto.appKey,
      appSecret: dto.appSecret,
      authType: 'MANUAL',
      label: dto.label,
      accessToken: dto.accessToken,
      refreshToken: dto.refreshToken,
      obtainedAt: new Date().toISOString(),
    };
    const account = await this.prisma.$transaction(async (tx) => {
      const created = await tx.integrationAccount.create({
        data: {
          tenantId: user.tenantId,
          provider: 'ALIBABA_1688',
          storeId: dto.storeId ?? null,
          sharedAcrossStores: dto.storeId ? false : true,
          encryptedCredentials: this.crypto.encrypt(JSON.stringify(credentials)),
          status: IntegrationStatus.ACTIVE,
          expiresAt: null,
        },
      });
      await this.audit(tx, user, 'integration.1688.manual_account_created', created.id, {
        label: dto.label,
        storeId: dto.storeId ?? null,
        authType: 'MANUAL',
      });
      return created;
    });
    const { encryptedCredentials: _encrypted, ...safe } = account;
    return { ...safe, isExpired: false };
  }

  /**
   * 远程验证手动账号：用官方商品详情接口拉取一个真实 offerId，
   * 成功即证明 AppKey/AppSecret/accessToken 有效且具备解决方案权限。
   */
  async testAccount(user: AccessTokenPayload, id: string, offerId: string) {
    const account = await this.getOwnedAccount(user, id);
    const result = await this.official().test(account, offerId);
    return { accountId: account.id, ...result };
  }

  /**
   * 真实采购开关：写 supplier.settings.alibaba1688.liveProcurementEnabled。
   * 开启时强制先通过一次真实商品接口验证（提供 offerId），否则拒绝开启；
   * 关闭无需验证。开关按供应商 + 账号作用域生效，执行期由 AlibabaAccountRouter 校验账号。
   */
  async setLiveProcurement(user: AccessTokenPayload, supplierId: string, dto: {
    enabled: boolean;
    accountId: string;
    offerId?: string;
  }) {
    const supplier = await this.getOwnedSupplier(user, supplierId);
    const account = await this.getActiveAccountForBinding(user, dto.accountId);
    if (dto.enabled) {
      if (!dto.offerId) {
        throw new BadRequestException('开启真实采购前必须先通过一次真实商品接口验证，请填写商品 ID');
      }
      await this.official().test(account, dto.offerId);
    }
    const currentSettings = (supplier.settings ?? {}) as Prisma.JsonObject;
    const alibaba1688 = {
      ...((currentSettings.alibaba1688 as Prisma.JsonObject | undefined) ?? {}),
    } as Prisma.JsonObject;
    if (dto.enabled) {
      alibaba1688.liveProcurementEnabled = true;
      alibaba1688.accountId = account.id;
      alibaba1688.verifiedOfferId = dto.offerId;
      alibaba1688.verifiedAt = new Date().toISOString();
    } else {
      alibaba1688.liveProcurementEnabled = false;
      delete alibaba1688.verifiedOfferId;
      delete alibaba1688.verifiedAt;
    }
    const nextSettings: Prisma.JsonObject = { ...currentSettings, alibaba1688 };
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.supplier.update({
        where: { id: supplier.id },
        data: { settings: nextSettings },
      });
      await this.audit(tx, user, 'integration.1688.live_procurement_updated', supplier.id, {
        supplierId: supplier.id,
        enabled: dto.enabled,
        integrationAccountId: account.id,
        verifiedOfferId: dto.enabled ? dto.offerId : null,
      });
      return { supplierId: supplier.id, liveProcurementEnabled: dto.enabled, settings: updated.settings };
    });
  }

  /** 读取供应商当前真实采购开关状态（供前端门禁展示）。 */
  async getLiveProcurementStatus(user: AccessTokenPayload, supplierId: string) {
    const supplier = await this.getOwnedSupplier(user, supplierId);
    const settings = (supplier.settings ?? {}) as { alibaba1688?: { liveProcurementEnabled?: unknown; accountId?: unknown; verifiedOfferId?: unknown } };
    const alibaba = settings.alibaba1688 ?? {};
    return {
      supplierId: supplier.id,
      liveProcurementEnabled: alibaba.liveProcurementEnabled === true,
      accountId: typeof alibaba.accountId === 'string' ? alibaba.accountId : null,
      verifiedOfferId: typeof alibaba.verifiedOfferId === 'string' ? alibaba.verifiedOfferId : null,
    };
  }
}
