// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AlibabaPurchaseAttemptStatus,
  AlibabaPurchaseMode,
  Prisma,
  PurchaseOrderStatus,
  PurchaseVerificationResult,
  ReservationStatus,
  type OutboxTask,
  type PurchaseOrder,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { MockAlibaba1688ProcurementClient } from './mock-alibaba-procurement.client';
import {
  AlibabaAccountRouteException,
  AlibabaAccountRouter,
  type AlibabaAccountRoute,
} from './alibaba-account-router.service';
import type { FenxiaoQualificationState } from '../connectors/connector-sdk';
import type {
  AlibabaProcurementClient,
  AlibabaPurchaseCreateRequest,
  AlibabaPurchaseCreateResult,
  AlibabaPurchaseVerificationResult,
} from './alibaba-procurement.types';
import { AlibabaOfficialClient } from './alibaba-official.client';

type PreviewSnapshot = {
  supplierId: string;
  productMappingId: string;
  purchaseOrderId: string | null;
  mode: 'GENERAL' | 'FENXIAO';
  quantity: number;
  saleUnitPrice: string;
  address: Record<string, unknown>;
};

function recheckDelayMs(): number {
  return Number(process.env.ALIBABA_NOT_FOUND_RECHECK_DELAY_MS ?? 5000);
}
const LEASE_MS = 30_000;

/**
 * 统一执行权上下文。
 * 任何采购写回（采购单状态、供应商订单号、核实记录、预留、任务状态）都必须携带该上下文，
 * 并通过租约版本 + 租约令牌 + 过期时间 + 租户归属的原子校验后才能落库。
 */
export interface AlibabaTaskAuthority {
  taskId: string;
  tenantId: string;
  leaseVersion: number;
  leaseToken: string;
}

/** 当前 Worker 已失去 Outbox 任务执行权时抛出，所有业务写回事务必须随之回滚。 */
export class AlibabaWorkerLeaseLostError extends Error {
  readonly code = 'LEASE_LOST';
  constructor(message: string) {
    super(message);
    this.name = 'AlibabaWorkerLeaseLostError';
  }
}

@Injectable()
export class AlibabaProcurementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mockClient: MockAlibaba1688ProcurementClient,
    private readonly reservations: InventoryReservationService,
    @Optional() private readonly injectedClient?: AlibabaProcurementClient,
    @Optional() private readonly accountRouter?: AlibabaAccountRouter,
    @Optional() private readonly officialClient?: AlibabaOfficialClient,
  ) {}

  private client(): AlibabaProcurementClient {
    return this.injectedClient ?? this.mockClient;
  }

  /** 从 Worker 持有的任务行提取统一执行权上下文。 */
  authorityOf(task: Pick<OutboxTask, 'id' | 'tenantId' | 'leaseVersion' | 'leaseToken'>): AlibabaTaskAuthority {
    if (!task.leaseToken) {
      throw new AlibabaWorkerLeaseLostError('任务缺少租约令牌，执行权上下文不完整');
    }
    return {
      taskId: task.id,
      tenantId: task.tenantId,
      leaseVersion: task.leaseVersion,
      leaseToken: task.leaseToken,
    };
  }

  /**
   * 事务内执行权断言：对任务行加 FOR UPDATE 行锁，原子核对
   * 租户归属、执行中状态、租约版本、租约令牌与过期时间。
   * 任一条件不满足即抛出，同一事务内的采购单/核实/预留写入整体回滚。
   */
  private async assertLeaseAuthorityInTx(tx: Prisma.TransactionClient, task: OutboxTask): Promise<void> {
    const authority = this.authorityOf(task);
    const rows = await tx.$queryRaw<Array<{
      tenant_id: string;
      status: string;
      lease_version: number;
      lease_token: string | null;
      lease_expires_at: Date | null;
    }>>`
      SELECT tenant_id, status, lease_version, lease_token, lease_expires_at
      FROM outbox_tasks
      WHERE id = ${authority.taskId}::uuid
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row) {
      throw new AlibabaWorkerLeaseLostError('执行权对应的任务不存在，写回已阻止');
    }
    if (row.tenant_id !== authority.tenantId) {
      throw new ForbiddenException('执行权上下文租户与任务归属不一致，写回已阻止');
    }
    if (row.status !== 'ENQUEUED') {
      throw new AlibabaWorkerLeaseLostError(`任务已离开执行中状态（${row.status}），旧执行权写回已阻止`);
    }
    if (row.lease_token !== authority.leaseToken || Number(row.lease_version) !== authority.leaseVersion) {
      throw new AlibabaWorkerLeaseLostError('执行权版本或令牌不匹配，旧 Worker 写回已阻止');
    }
    if (!row.lease_expires_at || row.lease_expires_at.getTime() <= Date.now()) {
      throw new AlibabaWorkerLeaseLostError('执行权租约已过期，旧 Worker 写回已阻止');
    }
  }

  /**
   * 事务外的原子租约条件更新。WHERE 同时携带版本、令牌、未过期与执行中状态，
   * 更新 0 行即证明当前 Worker 已失去执行权，旧 Worker 不能释放或覆盖新 Worker 的租约。
   */
  private async updateTaskWithLease(
    task: OutboxTask,
    data: Prisma.OutboxTaskUpdateManyMutationInput,
    options: { verifyTenant?: boolean } = {},
  ): Promise<void> {
    const authority = this.authorityOf(task);
    const where: Prisma.OutboxTaskWhereInput = {
      id: authority.taskId,
      status: 'ENQUEUED',
      leaseVersion: authority.leaseVersion,
      leaseToken: authority.leaseToken,
      leaseExpiresAt: { gt: new Date() },
      ...(options.verifyTenant === false ? {} : { tenantId: authority.tenantId }),
    };
    const updated = await this.prisma.outboxTask.updateMany({ where, data });
    if (updated.count !== 1) {
      throw new AlibabaWorkerLeaseLostError('执行权条件更新失败，旧 Worker 写回已阻止');
    }
  }

  private async getOwnedPo(user: AccessTokenPayload, purchaseOrderId: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, tenantId: user.tenantId },
      include: {
        items: { include: { orderItem: true, supplierProduct: true } },
        order: true,
      },
    });
    if (!po) throw new NotFoundException('采购单不存在或无权访问');
    return po;
  }

  private normalizeAddress(value: Prisma.JsonValue) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const source = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(source)
        .filter(([, item]) => item !== null && item !== undefined)
        .map(([key, item]) => [key, String(item)]),
    );
  }

  private async validatePreviewForPo(user: AccessTokenPayload, po: Awaited<ReturnType<AlibabaProcurementService['getOwnedPo']>>, previewId: string) {
    const preview = await this.prisma.alibabaOrderPreview.findFirst({
      where: { id: previewId, tenantId: user.tenantId },
    });
    if (!preview) throw new BadRequestException('预览记录不存在或不属于当前租户');
    if (preview.status !== 'SUCCESS') throw new BadRequestException('订单预览未成功，不能创建采购单');
    if (preview.expiresAt.getTime() <= Date.now()) throw new BadRequestException('订单预览已过期，请重新预览');
    // 第四十四阶段：历史预览没有账号路由快照，禁止在采购时临时补选账号。
    if (!preview.integrationAccountId || !preview.routedStoreId) {
      throw new BadRequestException({
        errorCode: 'ACCOUNT_BINDING_UNRESOLVED',
        message: '预览缺少确定性账号路由快照，请重新预览后再发起采购',
      });
    }

    const snapshot = preview.requestSnapshot as unknown as PreviewSnapshot;
    if (snapshot.supplierId !== po.supplierId || snapshot.productMappingId !== preview.productMappingId) {
      throw new BadRequestException('预览中的供应商或商品映射与采购单不一致');
    }
    if (snapshot.purchaseOrderId && snapshot.purchaseOrderId !== po.id) {
      throw new BadRequestException('预览不属于当前采购单');
    }
    const mapping = await this.prisma.productMapping.findFirst({
      where: { id: preview.productMappingId, tenantId: user.tenantId },
      include: { sku: true, supplierProduct: { include: { supplier: true } } },
    });
    if (!mapping) throw new BadRequestException('商品映射不存在');
    if (!mapping.isEnabled) throw new BadRequestException('商品映射已停用，不能创建采购单');
    if (!mapping.externalSpecId) throw new BadRequestException('商品映射缺少 1688 specId，不能创建采购单');
    const line = po.items.find(
      (item) => item.supplierProductId === mapping.supplierProductId && item.orderItem.skuId === mapping.skuId,
    );
    if (!line) throw new BadRequestException('预览商品不属于当前采购单');
    if (line.quantity !== snapshot.quantity) throw new BadRequestException('采购数量已变化，请重新预览');
    if (line.orderItem.salePrice.toFixed(4) !== new Prisma.Decimal(snapshot.saleUnitPrice).toFixed(4)) {
      throw new BadRequestException('销售价格已变化，请重新预览');
    }
    if (!line.supplierProduct.isActive || mapping.supplierProduct.supplier.status !== 'ACTIVE') {
      throw new BadRequestException('供货商品或供应商已停用');
    }
    const currentAddress = this.normalizeAddress(po.order.shippingAddress);
    const previewAddress = this.normalizeAddress(snapshot.address as Prisma.JsonValue);
    if (!currentAddress || JSON.stringify(currentAddress) !== JSON.stringify(previewAddress)) {
      throw new BadRequestException('收货地址已变化，请重新预览');
    }
    return { preview, mapping, line };
  }

  async startPurchase(user: AccessTokenPayload, purchaseOrderId: string, previewId: string) {
    const po = await this.getOwnedPo(user, purchaseOrderId);
    const existingAttempt = await this.prisma.alibabaPurchaseAttempt.findUnique({ where: { purchaseOrderId } });
    if (existingAttempt) {
      return { purchaseOrderId, outOrderId: existingAttempt.outOrderId, attempt: existingAttempt };
    }
    if (po.status !== PurchaseOrderStatus.DRAFT && po.status !== PurchaseOrderStatus.FAILED) {
      throw new ConflictException('采购单当前状态不允许发起 1688 建单');
    }
    const context = await this.validatePreviewForPo(user, po, previewId);
    const outOrderId = `SB1688-${po.id}`;
    const attempt = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM purchase_orders WHERE id=${po.id}::uuid FOR UPDATE`;
      if (locked.length !== 1) throw new ConflictException('采购单锁定失败');
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { alibabaOutOrderId: outOrderId } });
      return tx.alibabaPurchaseAttempt.upsert({
        where: { purchaseOrderId: po.id },
        update: {},
        create: {
          tenantId: user.tenantId,
          purchaseOrderId: po.id,
          previewId,
          outOrderId,
          mode: context.preview.mode === 'FENXIAO' ? AlibabaPurchaseMode.FENXIAO : AlibabaPurchaseMode.GENERAL,
          status: AlibabaPurchaseAttemptStatus.IN_PROGRESS,
          // 路由快照从预览原样复制，采购执行期只校验不重新选号。
          integrationAccountId: context.preview.integrationAccountId,
          routedStoreId: context.preview.routedStoreId,
          requestSnapshot: context.preview.requestSnapshot as unknown as Prisma.InputJsonValue,
        },
      });
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('该采购单已有 1688 建单请求，不能重复发起');
      }
      throw error;
    });

    await this.prisma.outboxTask.upsert({
      where: {
        tenantId_topic_idempotencyKey: { tenantId: user.tenantId, topic: 'alibaba.purchase_order.created', idempotencyKey: po.id },
      },
      update: {},
      create: {
        tenantId: user.tenantId,
        topic: 'alibaba.purchase_order.created',
        idempotencyKey: po.id,
        payload: { purchaseOrderId: po.id, previewId, outOrderId } as Prisma.InputJsonValue,
        status: 'PENDING',
      },
    });
    return { purchaseOrderId: po.id, outOrderId, attempt };
  }

  /**
   * 独立领取入口：当前仅测试与人工排障使用，生产环境由 OutboxProcessor 原子领取后
   * 经 processExistingTask 委托执行。无论从哪条入口进入，后续所有写回都统一经过
   * assertLeaseAuthorityInTx / updateTaskWithLease 的执行权校验，不存在无保护写回。
   */
  async acquireTask(taskId: string): Promise<OutboxTask | null> {
    const leaseToken = randomUUID();
    const now = new Date();
    const result = await this.prisma.outboxTask.updateMany({
      where: {
        id: taskId,
        topic: 'alibaba.purchase_order.created',
        OR: [{ status: 'PENDING' }, { status: 'ENQUEUED', OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] }],
      },
      data: {
        status: 'ENQUEUED',
        leaseVersion: { increment: 1 },
        leaseHolder: 'alibaba-worker',
        leaseToken,
        leasedAt: now,
        leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
      },
    });
    if (result.count === 0) return null;
    return this.prisma.outboxTask.findUniqueOrThrow({ where: { id: taskId } });
  }

  /** 测试/排障入口：自行领取租约后走与生产完全相同的受保护执行链路。 */
  async processTaskById(taskId: string) {
    const task = await this.acquireTask(taskId);
    if (!task) throw new ConflictException('任务已被其他 Worker 执行');
    return this.processExistingTask(task);
  }

  async processExistingTask(task: OutboxTask) {
    const payload = task.payload as Prisma.JsonObject;
    const purchaseOrderId = String(payload.purchaseOrderId);
    const previewId = String(payload.previewId);
    const outOrderId = String(payload.outOrderId);
    const attempt = await this.prisma.alibabaPurchaseAttempt.findUniqueOrThrow({ where: { purchaseOrderId } });
    const po = await this.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: purchaseOrderId } });
    if (po.tenantId !== task.tenantId || attempt.outOrderId !== outOrderId) {
      if (task.leaseToken) {
        // 尽力终结上下文不一致的任务；若执行权也已失效则不覆盖新租约持有者的状态，交由其处理
        await this.finishTask(task, 'DEAD', '租户或建单上下文不一致，已阻止').catch(() => undefined);
      }
      throw new ForbiddenException('租户或建单上下文不一致');
    }

    if (task.externalCallStartedAt) {
      const waitUntil = new Date(task.externalCallStartedAt.getTime() + recheckDelayMs());
      if (waitUntil > new Date()) {
        await this.scheduleRetry(task, waitUntil, '等待外部订单状态传播后核实');
        return { status: 'WAITING_VERIFICATION' };
      }
      const checked = await this.verifyForTask(task, attempt, outOrderId);
      if (checked.status === 'FOUND') {
        if (!checked.orderId) throw new BadRequestException('外部订单缺少订单号，需人工核实');
        return this.finalizeCreated(task, attempt, { ...checked, orderId: checked.orderId! });
      }
      if (checked.status === 'NOT_FOUND') {
        await this.prisma.$transaction(async (tx) => {
          await this.assertLeaseAuthorityInTx(tx, task);
          await tx.alibabaPurchaseAttempt.update({
            where: { id: attempt.id },
            data: { status: AlibabaPurchaseAttemptStatus.VERIFIED_NOT_FOUND, lastCheckedAt: new Date(checked.checkedAt) },
          });
          await tx.outboxTask.update({
            where: { id: task.id },
            data: { externalCallStartedAt: null, externalCallCompletedAt: null },
          });
        });
        const resetTask = await this.prisma.outboxTask.findUniqueOrThrow({ where: { id: task.id } });
        return this.callCreate(resetTask, attempt);
      }
      await this.manualReview(task, attempt, checked.status === 'UNREADABLE' ? 'UNREADABLE' : 'UNKNOWN_VERIFICATION', checked.message ?? '外部订单状态无法确认');
      return { status: 'MANUAL_REVIEW' };
    }

    return this.callCreate(task, attempt);
  }

  private async callCreate(
    task: OutboxTask,
    attempt: {
      id: string;
      outOrderId: string;
      mode: AlibabaPurchaseMode;
      integrationAccountId: string | null;
      routedStoreId: string | null;
    },
  ) {
    const purchaseOrderId = String((task.payload as Prisma.JsonObject).purchaseOrderId);
    const previewId = String((task.payload as Prisma.JsonObject).previewId);
    const po = await this.prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: purchaseOrderId },
      include: { items: { include: { orderItem: true, supplierProduct: true } } },
    });
    const line = po.items[0];
    const mapping = await this.prisma.productMapping.findFirst({
      where: { id: String((task.payload as Prisma.JsonObject).mappingId ?? ''), supplierProductId: line.supplierProductId },
    }).catch(() => null) ?? await this.prisma.productMapping.findFirst({
      where: { supplierProductId: line.supplierProductId, skuId: line.orderItem.skuId, isEnabled: true },
    });
    if (!mapping?.externalSpecId) throw new BadRequestException('当前采购单没有有效的 1688 规格映射');
    const snapshot = await this.prisma.alibabaOrderPreview.findUnique({ where: { id: previewId } });
    if (!snapshot || snapshot.status !== 'SUCCESS' || snapshot.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('成功且未过期的预览不存在，禁止建单');
    }
    // 第四十四阶段：链路 A 同样只承认冻结快照。生产环境注入路由器后执行确定性校验，
    // 账号撤销/过期、商店作用域变化或历史空快照一律失败关闭，不临时补选账号。
    let routedAccount: AlibabaAccountRoute | null = null;
    if (this.accountRouter) {
      try {
        routedAccount = await this.accountRouter.verifySnapshot({
          tenantId: task.tenantId,
          integrationAccountId: attempt.integrationAccountId,
          routedStoreId: attempt.routedStoreId,
        });
      } catch (error) {
        if (error instanceof AlibabaAccountRouteException) {
          throw new BadRequestException({
            errorCode: error.errorCode,
            message: `1688 账号路由快照校验失败：${error.message}`,
          });
        }
        throw error;
      }
    }
    // 第五十一阶段：真实采购开关开启且账号已解析时，用官方客户端走真实 1688 建单；
    // 否则保持 MOCK 链路（默认关闭，绝不静默切换到真实建单）。
    const live = await this.isLiveProcurement(task.tenantId, po.supplierId);
    if (live && (!this.officialClient || !routedAccount)) {
      throw new BadRequestException('供应商已开启真实采购，但官方 1688 客户端或账号未就绪，已阻止建单');
    }
    if (attempt.mode === AlibabaPurchaseMode.FENXIAO) {
      const qualification = this.readFenxiaoQualification(snapshot.resultSnapshot as unknown);
      if (!qualification) {
        throw new BadRequestException({
          errorCode: 'FENXIAO_RELATIONSHIP_MISSING',
          message: 'FENXIAO 采购预览缺少可验证的代销关系凭证，已阻止建单',
        });
      }
      if (qualification === 'UNVERIFIED') {
        throw new BadRequestException({
          errorCode: 'FENXIAO_RELATIONSHIP_UNVERIFIED',
          message: 'FENXIAO 代销关系资格为未验证（UNVERIFIED），禁止采购建单',
        });
      }
    }
    const preview = snapshot.requestSnapshot as unknown as PreviewSnapshot;
    const request: AlibabaPurchaseCreateRequest = {
      outOrderId: attempt.outOrderId,
      mode: attempt.mode,
      offerId: line.supplierProduct.externalProductId,
      specId: mapping.externalSpecId,
      skuId: mapping.externalSkuId,
      quantity: line.quantity,
      address: preview.address,
      previewId,
      currency: po.currency,
      unitPrice: line.costPrice.toFixed(4),
      freightAmount: snapshot.freightAmount?.toFixed(4) ?? '0.0000',
      totalAmount: po.totalCost.toFixed(4),
    };
    await this.markCreateStarted(task);
    try {
      const result = live
        ? await this.createOfficial(routedAccount!, request)
        : await this.client().createOrder(request);
      const verification = live
        ? await this.verifyOfficial(routedAccount!, attempt.outOrderId)
        : await this.client().findOrderByOutOrderId({ outOrderId: attempt.outOrderId });
      if (verification.status !== 'FOUND') {
        const code = verification.status === 'UNREADABLE' ? 'UNREADABLE' : 'POST_CREATE_VERIFICATION';
        await this.manualReview(task, attempt, code, verification.message ?? `建单返回成功但核实状态为 ${verification.status}`);
        return { status: 'MANUAL_REVIEW' };
      }
      return this.finalizeCreated(task, await this.prisma.alibabaPurchaseAttempt.findUniqueOrThrow({ where: { id: attempt.id } }), {
        ...verification,
        orderId: verification.orderId ?? result.orderId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/超时|网络|中断|TIMEOUT|NETWORK/i.test(message)) {
        const retryAt = new Date(Date.now() + recheckDelayMs());
        await this.prisma.$transaction(async (tx) => {
          await this.assertLeaseAuthorityInTx(tx, task);
          await tx.alibabaPurchaseAttempt.update({
            where: { id: attempt.id },
            data: { status: AlibabaPurchaseAttemptStatus.UNKNOWN, errorCode: 'AMBIGUOUS', errorMessage: message },
          });
          const claimed = await tx.outboxTask.updateMany({
            where: {
              id: task.id,
              tenantId: task.tenantId,
              status: 'ENQUEUED',
              leaseVersion: task.leaseVersion,
              leaseToken: task.leaseToken,
              leaseExpiresAt: { gt: new Date() },
            },
            data: {
              status: 'ENQUEUED',
              availableAt: retryAt,
              leaseToken: null,
              leaseExpiresAt: null,
              lastError: message,
            },
          });
          if (claimed.count !== 1) {
            throw new AlibabaWorkerLeaseLostError('网络结果未知时执行权已失效，禁止盲目重试或释放新 Worker 租约');
          }
        });
        return { status: 'AMBIGUOUS' };
      }
      await this.rejectPo(task, attempt, message);
      return { status: 'REJECTED' };
    }
  }

  /** 外部采购调用前的最后一道执行权门禁：版本、令牌、过期时间、租户全部匹配才放行。 */
  private async markCreateStarted(task: OutboxTask) {
    await this.updateTaskWithLease(task, { externalCallStartedAt: new Date() });
  }

  /** 读取供应商真实采购开关（settings.alibaba1688.liveProcurementEnabled）。 */
  private async isLiveProcurement(tenantId: string, supplierId: string): Promise<boolean> {
    const supplier = await this.prisma.supplier.findFirst({ where: { id: supplierId, tenantId } });
    if (!supplier) return false;
    const settings = (supplier.settings ?? {}) as { alibaba1688?: { liveProcurementEnabled?: unknown } };
    return settings.alibaba1688?.liveProcurementEnabled === true;
  }

  /** 真实链路建单：官方客户端 createOrder，适配返回结构为 AlibabaPurchaseCreateResult。 */
  private async createOfficial(route: AlibabaAccountRoute, request: AlibabaPurchaseCreateRequest): Promise<AlibabaPurchaseCreateResult> {
    const record = await this.officialClient!.createOrder(route.account, {
      outOrderId: request.outOrderId,
      mode: request.mode,
      address: request.address,
      items: [{ offerId: request.offerId, specId: request.specId, quantity: request.quantity }],
    });
    return {
      outOrderId: request.outOrderId,
      orderId: record.supplierOrderNumber,
      status: 'RECEIVED',
      paymentStatus: 'UNPAID',
      source: 'OFFICIAL_1688',
      createdAt: record.createdAt,
      raw: record as unknown as Record<string, unknown>,
    };
  }

  /** 真实链路按外部订单号核实：官方客户端 getOrder，适配返回结构为 AlibabaPurchaseVerificationResult。 */
  private async verifyOfficial(route: AlibabaAccountRoute, outOrderId: string): Promise<AlibabaPurchaseVerificationResult> {
    const record = await this.officialClient!.getOrder(route.account, { outOrderId });
    if (!record) {
      return { outOrderId, status: 'NOT_FOUND', source: 'OFFICIAL_1688', checkedAt: new Date().toISOString() };
    }
    return {
      outOrderId,
      status: 'FOUND',
      orderId: record.supplierOrderNumber,
      externalStatus: mapOfficialStatusToExternal(record.status),
      paymentStatus: 'UNPAID',
      source: 'OFFICIAL_1688',
      checkedAt: new Date().toISOString(),
      raw: record as unknown as Record<string, unknown>,
    };
  }

  /** 核实任务：真实模式走官方客户端，否则走 mock。 */
  private async verifyForTask(
    task: OutboxTask,
    attempt: { integrationAccountId: string | null; routedStoreId: string | null },
    outOrderId: string,
  ): Promise<AlibabaPurchaseVerificationResult> {
    const live = await this.isLiveProcurement(task.tenantId, (await this.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: String((task.payload as Prisma.JsonObject).purchaseOrderId) } })).supplierId);
    if (live && this.accountRouter && this.officialClient) {
      const route = await this.accountRouter.verifySnapshot({
        tenantId: task.tenantId,
        integrationAccountId: attempt.integrationAccountId,
        routedStoreId: attempt.routedStoreId,
      });
      return this.verifyOfficial(route, outOrderId);
    }
    return this.client().findOrderByOutOrderId({ outOrderId });
  }

  /**
   * 从预览结果快照读取 FENXIAO 资格三态。
   * 结构缺失、active 非真或资格不在三态枚举内时返回 null（按 MISSING 失败关闭）。
   */
  private readFenxiaoQualification(snapshot: unknown): FenxiaoQualificationState | null {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const relationship = (snapshot as Record<string, unknown>).fenxiaoRelationship;
    if (!relationship || typeof relationship !== 'object') return null;
    const record = relationship as Record<string, unknown>;
    if (record.active !== true) return null;
    const qualification = record.qualification;
    if (
      qualification !== 'MOCK_TEST'
      && qualification !== 'UNVERIFIED'
      && qualification !== 'OFFICIAL_VERIFIED'
    ) {
      return null;
    }
    return qualification;
  }

  private async finalizeCreated(task: OutboxTask, attempt: { id: string }, verification: AlibabaPurchaseVerificationResult & { orderId: string }) {
    if (!verification.orderId) throw new BadRequestException('外部订单缺少订单号，需人工核实');
    const purchaseOrderId = String((task.payload as Prisma.JsonObject).purchaseOrderId);
    await this.prisma.$transaction(async (tx) => {
      await this.assertLeaseAuthorityInTx(tx, task);
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id=${purchaseOrderId}::uuid FOR UPDATE`;
      await tx.purchaseOrder.update({
        where: { id: purchaseOrderId },
        data: {
          status: PurchaseOrderStatus.PENDING_ACCEPTANCE,
          supplierOrderNumber: verification.orderId,
          verificationResult: PurchaseVerificationResult.RECEIVED,
          lastVerifiedAt: new Date(),
          lastVerificationError: null,
          requiresManualVerification: false,
          safeToResubmit: false,
          statusReason: null,
        },
      });
      await this.reservations.markSubmittedForPurchaseOrder(tx, {
        tenantId: task.tenantId,
        purchaseOrderId,
        reason: '1688 采购请求已受理',
        idempotencyKey: `${purchaseOrderId}:submitted`,
      });
      const existing = await tx.purchaseOrderVerification.findFirst({
        where: { purchaseOrderId, supplierOrderNumber: verification.orderId },
        orderBy: { checkedAt: 'desc' },
      });
      if (!existing) {
        await tx.purchaseOrderVerification.create({
          data: {
            tenantId: task.tenantId,
            purchaseOrderId,
            method: 'AUTO_QUERY',
            result: PurchaseVerificationResult.RECEIVED,
            supplierOrderNumber: verification.orderId,
            summary: '确认 1688 外部采购订单已创建（未付款）',
            details: verification as unknown as Prisma.InputJsonValue,
          },
        });
      }
      await tx.alibabaPurchaseAttempt.update({
        where: { id: attempt.id },
        data: { status: AlibabaPurchaseAttemptStatus.VERIFIED_FOUND, externalOrderId: verification.orderId, responseSnapshot: verification as unknown as Prisma.InputJsonValue, lastCheckedAt: new Date(verification.checkedAt) },
      });
      await tx.outboxTask.update({
        where: { id: task.id },
        data: { status: 'COMPLETED', externalCallCompletedAt: new Date(), processedAt: new Date() },
      });
    });
    return { status: 'CREATED', externalOrderId: verification.orderId, paymentStatus: verification.paymentStatus ?? 'UNPAID' };
  }

  private async rejectPo(task: OutboxTask, attempt: { id: string }, message: string) {
    const purchaseOrderId = String((task.payload as Prisma.JsonObject).purchaseOrderId);
    await this.prisma.$transaction(async (tx) => {
      await this.assertLeaseAuthorityInTx(tx, task);
      await tx.purchaseOrder.update({
        where: { id: purchaseOrderId },
        data: { status: PurchaseOrderStatus.REJECTED, verificationResult: PurchaseVerificationResult.REJECTED, statusReason: message },
      });
      await tx.alibabaPurchaseAttempt.update({
        where: { id: attempt.id },
        data: { status: AlibabaPurchaseAttemptStatus.FAILED, errorCode: 'REJECTED', errorMessage: message },
      });
      await this.reservations.releaseForPurchaseOrder(tx, {
        tenantId: task.tenantId,
        purchaseOrderId,
        reason: message,
        idempotencyKey: `${purchaseOrderId}:rejected`,
      });
      await tx.outboxTask.update({ where: { id: task.id }, data: { status: 'DEAD', processedAt: new Date() } });
    });
  }

  private async manualReview(task: OutboxTask, attempt: { id: string }, code: string, message: string) {
    const purchaseOrderId = String((task.payload as Prisma.JsonObject).purchaseOrderId);
    await this.prisma.$transaction(async (tx) => {
      await this.assertLeaseAuthorityInTx(tx, task);
      await tx.purchaseOrder.update({
        where: { id: purchaseOrderId },
        data: { status: PurchaseOrderStatus.MANUAL_REVIEW, requiresManualVerification: true, verificationResult: PurchaseVerificationResult.AMBIGUOUS, statusReason: message },
      });
      await tx.alibabaPurchaseAttempt.update({
        where: { id: attempt.id },
        data: { status: code === 'UNREADABLE' ? AlibabaPurchaseAttemptStatus.VERIFIED_UNREADABLE : AlibabaPurchaseAttemptStatus.VERIFIED_UNKNOWN, errorCode: code, errorMessage: message },
      });
      await tx.outboxTask.update({ where: { id: task.id }, data: { status: 'DEAD', processedAt: new Date() } });
    });
  }

  /** 仅持有有效执行权的 Worker 才能安排重试；旧 Worker 不能借此清空新 Worker 的租约。 */
  private async scheduleRetry(task: OutboxTask, at: Date, message: string) {
    await this.updateTaskWithLease(task, {
      status: 'ENQUEUED',
      availableAt: at,
      leaseToken: null,
      leaseExpiresAt: null,
      lastError: message,
    });
  }

  /**
   * 上下文不一致时的任务终结。租户一致性已在调用前显式交叉校验，
   * 这里用版本+令牌+未过期条件证明执行者确实持有该任务租约，防止伪造上下文写死信。
   */
  private async finishTask(task: OutboxTask, status: 'DEAD', message: string) {
    await this.updateTaskWithLease(
      task,
      { status, lastError: message, processedAt: new Date() },
      { verifyTenant: false },
    );
  }
}

class BadRequestLike extends Error {}

function mapOfficialStatusToExternal(status: string): AlibabaPurchaseVerificationResult['externalStatus'] {
  const v = status.toLowerCase();
  if (v.includes('cancel') || v.includes('close')) return 'CANCELLED';
  if (v.includes('reject') || v.includes('refund')) return 'REJECTED';
  if (v.includes('ship') || v.includes('send')) return 'SHIPPED';
  if (v.includes('accept')) return 'ACCEPTED';
  return 'RECEIVED';
}
