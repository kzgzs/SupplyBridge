// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  InventoryIssueSeverity,
  OrderStatus,
  Prisma,
  PurchaseOrderStatus,
  PurchaseVerificationMethod,
  PurchaseVerificationResult,
  ReservationStatus,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { SupplierConnectorRouter } from '../connectors/supplier-connector.router';
import type { PurchaseOrderExistenceRecord, SupplierOrderRecord } from '../connectors/connector-sdk';
import { isAmbiguousConnectorCode } from '../connectors/connector-sdk';
import { FulfillmentStateService } from '../fulfillment/state-machine';
import { RedisService } from '../redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryAlertService } from '../inventory/inventory-alert.service';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { PURCHASE_VERIFICATION_ORDER } from './verification-order';
import { ManualVerificationDto, ResubmitPurchaseDto } from '../inventory/dto/inventory-issue.dto';

type User = { sub: string; role: string; tenantId: string };
type Tx = Prisma.TransactionClient;

const UNCONFIRMED_DEFAULT_MS = 15 * 60 * 1000;
const INTERVAL_DEFAULT_MS = 60 * 1000;

@Injectable()
export class PurchaseVerificationService {
  private readonly logger = new Logger(PurchaseVerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connector: SupplierConnectorRouter,
    private readonly states: FulfillmentStateService,
    private readonly redis: RedisService,
    private readonly reservations: InventoryReservationService,
    private readonly alerts: InventoryAlertService,
  ) {}

  static unconfirmedMs(): number {
    const n = Number(process.env.PURCHASE_UNCONFIRMED_TIMEOUT_MS);
    return Number.isFinite(n) && n > 0 ? n : UNCONFIRMED_DEFAULT_MS;
  }

  static intervalMs(): number {
    const n = Number(process.env.PURCHASE_RECONCILIATION_INTERVAL_MS);
    return Number.isFinite(n) && n > 0 ? n : INTERVAL_DEFAULT_MS;
  }

  listVerifications(user: User) {
    return this.prisma.purchaseOrder.findMany({
      where: {
        tenantId: user.tenantId,
        OR: [{ requiresManualVerification: true }, { verificationResult: { in: ['AMBIGUOUS', 'NOT_FOUND'] } }],
      },
      include: { verifications: { orderBy: PURCHASE_VERIFICATION_ORDER, take: 5 } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  private async lock<T>(purchaseOrderId: string, fn: () => Promise<T>): Promise<T> {
    const key = `purchase-verify:${createHash('sha256').update(purchaseOrderId).digest('hex')}`;
    const got = await this.redis.client.set(key, '1', 'PX', 30000, 'NX');
    if (got !== 'OK') throw new ConflictException('该采购单正在核实，请稍后刷新');
    try {
      return await fn();
    } finally {
      await this.redis.client.del(key);
    }
  }

  async verify(user: User, purchaseOrderId: string) {
    const po = await this.getPo(user, purchaseOrderId);
    if (po.status === PurchaseOrderStatus.ACCEPTED || po.status === PurchaseOrderStatus.SHIPPED || po.status === PurchaseOrderStatus.RECEIVED) {
      return po;
    }
    return this.lock(purchaseOrderId, () => this.runVerification(user, po.id));
  }

  async recheck(user: User, purchaseOrderId: string) {
    const po = await this.getPo(user, purchaseOrderId);
    const allowed: PurchaseOrderStatus[] = [
      PurchaseOrderStatus.PENDING_ACCEPTANCE,
      PurchaseOrderStatus.MANUAL_REVIEW,
      PurchaseOrderStatus.ACCEPTED,
      PurchaseOrderStatus.SHIPPED,
      PurchaseOrderStatus.RECEIVED,
      PurchaseOrderStatus.FAILED,
    ];
    if (!allowed.includes(po.status)) {
      throw new ConflictException(`当前采购单状态 ${po.status} 不允许强制核实`);
    }

    return this.lock(purchaseOrderId, async () => {
      const caps = this.connector.describeCapabilities();
      if (caps.getPurchaseOrderStatus.status !== 'supported') {
        return this.persistRecheck(user, po.id, {
          result: 'UNSUPPORTED',
          reasonCode: 'UNSUPPORTED',
          legacyResult: PurchaseVerificationResult.UNSUPPORTED,
          externalStatus: null,
          normalizedStage: null,
          supplierOrderNumber: null,
          summary: '连接器不支持外部采购单状态查询',
          manual: true,
        });
      }

      const remote = await this.connector.getPurchaseOrderStatus(po.id);
      if (remote.status === 'unsupported' || remote.status === 'requires_manual') {
        return this.persistRecheck(user, po.id, {
          result: remote.status === 'unsupported' ? 'UNSUPPORTED' : 'UNREADABLE',
          reasonCode: remote.code,
          legacyResult: remote.status === 'unsupported'
            ? PurchaseVerificationResult.UNSUPPORTED
            : PurchaseVerificationResult.AMBIGUOUS,
          externalStatus: null,
          normalizedStage: null,
          supplierOrderNumber: null,
          summary: remote.error,
          manual: true,
        });
      }
      if (remote.status === 'failed') {
        return this.persistRecheck(user, po.id, {
          result: 'QUERY_FAILED',
          reasonCode: remote.code,
          legacyResult: po.verificationResult ?? PurchaseVerificationResult.AMBIGUOUS,
          externalStatus: null,
          normalizedStage: null,
          supplierOrderNumber: null,
          summary: remote.error,
          manual: false,
          preserveLegacyResult: true,
          error: remote.error,
        });
      }

      const raw = remote.data as unknown as {
        supplierOrderNumber?: unknown;
        status?: unknown;
        createdAt?: string;
      };
      const checkedAt = new Date().toISOString();
      if (typeof raw.supplierOrderNumber !== 'string' || !raw.supplierOrderNumber) {
        return this.persistRecheck(user, po.id, {
          result: 'UNREADABLE',
          reasonCode: 'EXTERNAL_REFERENCE_MISSING',
          legacyResult: PurchaseVerificationResult.AMBIGUOUS,
          externalStatus: null,
          normalizedStage: null,
          supplierOrderNumber: null,
          summary: '外部采购单存在，但供应商单号缺失',
          manual: true,
        });
      }
      if (typeof raw.status !== 'string' || !raw.status) {
        return this.persistRecheck(user, po.id, {
          result: 'UNREADABLE',
          reasonCode: 'STATUS_UNAVAILABLE',
          legacyResult: PurchaseVerificationResult.AMBIGUOUS,
          externalStatus: null,
          normalizedStage: null,
          supplierOrderNumber: raw.supplierOrderNumber,
          summary: '外部采购单存在，但供应商未返回状态',
          manual: true,
        });
      }

      const mapping = this.recheckMapping(raw.status);
      if (!mapping) {
        return this.persistRecheck(user, po.id, {
          result: 'UNREADABLE',
          reasonCode: 'UNKNOWN_EXTERNAL_STATUS',
          legacyResult: PurchaseVerificationResult.AMBIGUOUS,
          externalStatus: raw.status,
          normalizedStage: null,
          supplierOrderNumber: raw.supplierOrderNumber,
          summary: `供应商返回无法识别的采购状态：${raw.status}`,
          manual: true,
        });
      }

      const local = await this.getPo(user, purchaseOrderId);
      const comparisonResult = this.compareRecheck(local.status, mapping.externalStatus);
      const mismatchReason = comparisonResult === 'MATCH'
        ? null
        : this.recheckMismatchReason(local.status, mapping.externalStatus);
      return this.persistRecheck(user, purchaseOrderId, {
        result: comparisonResult,
        reasonCode: comparisonResult,
        legacyResult: mapping.legacyResult,
        externalStatus: mapping.externalStatus,
        normalizedStage: mapping.normalizedStage,
        supplierOrderNumber: raw.supplierOrderNumber,
        summary: comparisonResult === 'MATCH'
          ? `强制核实一致：${mapping.externalStatus}`
          : `强制核实发现差异：本地 ${local.status}，外部 ${mapping.externalStatus}`,
        manual: comparisonResult !== 'MATCH',
        checkedAt,
        mismatchReason,
      });
    });
  }
  async scanUnconfirmed(user?: User): Promise<number> {
    const cutoff = new Date(Date.now() - PurchaseVerificationService.unconfirmedMs());
    const where: Prisma.PurchaseOrderWhereInput = {
      status: PurchaseOrderStatus.PENDING_ACCEPTANCE,
      updatedAt: { lte: cutoff },
      ...(user ? { tenantId: user.tenantId } : {}),
    };
    const rows = await this.prisma.purchaseOrder.findMany({ where, take: 50 });
    let changed = 0;
    for (const po of rows) {
      const actor = user ?? { sub: '', role: 'PLATFORM_ADMIN', tenantId: po.tenantId };
      try {
        await this.verify(actor, po.id);
        changed += 1;
      } catch (error) {
        this.logger.warn(error instanceof Error ? error.message : String(error));
      }
    }
    return changed;
  }

  private async runVerification(user: User, purchaseOrderId: string) {
    const po = await this.getPo(user, purchaseOrderId);
    const caps = this.connector.describeCapabilities();
    if (caps.purchaseOrderExists.status !== 'supported') {
      return this.persistUnsupported(user, po, '连接器不支持外部采购单存在性权威查询，需人工核实');
    }

    const result = await this.connector.purchaseOrderExists(po.id);
    if (result.status === 'supported') {
      return this.applyExistence(user, po.id, result.data, PurchaseVerificationMethod.AUTO_QUERY);
    }

    const mapped = this.mapFailure(result.code, result.error);
    return this.persistResult(user, po, {
      method: PurchaseVerificationMethod.AUTO_QUERY,
      result: mapped,
      summary: result.error,
      details: { code: result.code, retryable: result.status === 'failed' ? result.retryable : false },
      supplierOrderNumber: null,
    });
  }

  private mapFailure(code: string, error: string): PurchaseVerificationResult {
    if (code === 'UNSUPPORTED' || code === 'REQUIRES_MANUAL') return PurchaseVerificationResult.UNSUPPORTED;
    if (code === 'INVALID_REQUEST') return PurchaseVerificationResult.AMBIGUOUS;
    if (isAmbiguousConnectorCode(code as never)) return PurchaseVerificationResult.AMBIGUOUS;
    this.logger.warn(`未识别连接器错误：${error}`);
    return PurchaseVerificationResult.AMBIGUOUS;
  }

  async recordManualEvidence(user: User, purchaseOrderId: string, dto: ManualVerificationDto) {
    if (user.role !== 'PLATFORM_ADMIN' && user.role !== 'MERCHANT_ADMIN') {
      throw new ForbiddenException('仅管理员可登记人工核实证据');
    }
    const po = await this.getPo(user, purchaseOrderId);
    return this.persistResult(user, po, {
      method: PurchaseVerificationMethod.MANUAL,
      result: dto.result as PurchaseVerificationResult,
      summary: dto.evidence,
      details: { evidence: dto.evidence },
      supplierOrderNumber: dto.supplierOrderNumber ?? null,
    });
  }

  async resubmit(user: User, purchaseOrderId: string, dto: ResubmitPurchaseDto) {
    if (user.role !== 'PLATFORM_ADMIN' && user.role !== 'MERCHANT_ADMIN') {
      throw new ForbiddenException('仅管理员可安排安全重推');
    }
    const initial = await this.getPo(user, purchaseOrderId);
    if (initial.order.status === OrderStatus.CANCELLED) throw new ConflictException('订单已取消，不能重新推单');
    if (initial.status !== PurchaseOrderStatus.FAILED || initial.verificationResult !== PurchaseVerificationResult.NOT_FOUND || !initial.safeToResubmit) {
      throw new ConflictException('只有曾获得 NOT_FOUND 核实结果的采购单才能发起恢复，请先重新核实');
    }

    return this.lock(purchaseOrderId, async () => {
      await this.runVerification(user, purchaseOrderId);
      const current = await this.getPo(user, purchaseOrderId);
      if (current.order.status === OrderStatus.CANCELLED) throw new ConflictException('订单已取消，不能重新推单');
      const currentResult = current.verificationResult;
      if (currentResult === PurchaseVerificationResult.AMBIGUOUS || currentResult === PurchaseVerificationResult.UNSUPPORTED) {
        throw new ConflictException('当前权威核实结果不明确，已阻止重新推单');
      }
      if (current.verificationResult !== PurchaseVerificationResult.NOT_FOUND || !current.safeToResubmit) {
        return current;
      }

      return this.prisma.$transaction(async (tx) => {
        const existing = await tx.outboxTask.findFirst({
          where: { tenantId: user.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: current.id },
        });
        if (existing?.status === 'PENDING' || existing?.status === 'ENQUEUED') return existing;

        const payload = {
          idempotencyKey: current.id,
          purchaseOrderId: current.id,
          supplierId: current.supplierId,
          tenantId: current.tenantId,
        };
        const saved = existing
          ? await tx.outboxTask.update({
              where: { id: existing.id },
              data: { status: 'PENDING', availableAt: new Date(), lastError: null, processedAt: null },
            })
          : await tx.outboxTask.create({
              data: { tenantId: user.tenantId, topic: 'supplier.purchase_order.created', idempotencyKey: current.id, payload },
            });
        await tx.auditLog.create({
          data: {
            tenantId: user.tenantId,
            actorId: user.sub,
            action: 'purchase_order.recovery.resubmit',
            resourceType: 'purchase_order',
            targetId: current.id,
            metadata: { outboxTaskId: saved.id, reason: dto.reason, idempotencyKey: current.id },
          },
        });
        return saved;
      });
    });
  }

  private async applyRemote(user: User, purchaseOrderId: string, remote: SupplierOrderRecord, method: PurchaseVerificationMethod) {
    const po = await this.getPo(user, purchaseOrderId);
    const result = remote.status === 'RECEIVED'
      ? PurchaseVerificationResult.RECEIVED
      : remote.status === 'ACCEPTED'
        ? PurchaseVerificationResult.ACCEPTED
        : (remote.status as PurchaseVerificationResult);
    return this.persistResult(user, po, {
      method,
      result,
      summary: `外部采购单状态：${remote.status}`,
      details: { ...remote },
      supplierOrderNumber: remote.supplierOrderNumber,
    });
  }

  private async applyExistence(user: User, purchaseOrderId: string, remote: PurchaseOrderExistenceRecord, method: PurchaseVerificationMethod) {
    const po = await this.getPo(user, purchaseOrderId);
    if (!remote.exists) {
      return this.persistResult(user, po, {
        method,
        result: PurchaseVerificationResult.NOT_FOUND,
        summary: '权威查询确认外部采购单不存在',
        details: { checkedAt: remote.checkedAt, externalStatus: 'NOT_FOUND' },
        supplierOrderNumber: null,
      });
    }
    if (!remote.supplierOrderNumber) {
      return this.persistResult(user, po, {
        method,
        result: PurchaseVerificationResult.AMBIGUOUS,
        summary: '查询确认外部采购单存在，但供应商单号不完整',
        details: { ...remote },
        supplierOrderNumber: null,
      });
    }
    if (!remote.status) {
      return this.persistResult(user, po, {
        method,
        result: PurchaseVerificationResult.AMBIGUOUS,
        summary: '查询确认外部采购单存在，但供应商未返回状态',
        details: { ...remote },
        supplierOrderNumber: remote.supplierOrderNumber,
      });
    }
    if (!['RECEIVED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'SHIPPED'].includes(remote.status)) {
      return this.persistResult(user, po, {
        method,
        result: PurchaseVerificationResult.AMBIGUOUS,
        summary: `供应商返回无法识别的采购状态：${remote.status}`,
        details: { ...remote },
        supplierOrderNumber: remote.supplierOrderNumber,
      });
    }

    const resultByStatus: Record<string, PurchaseVerificationResult> = {
      RECEIVED: PurchaseVerificationResult.RECEIVED,
      ACCEPTED: PurchaseVerificationResult.ACCEPTED,
      REJECTED: PurchaseVerificationResult.REJECTED,
      CANCELLED: PurchaseVerificationResult.CANCELLED,
      SHIPPED: PurchaseVerificationResult.ACCEPTED,
    };
    const statusByStatus: Record<string, PurchaseOrderStatus> = {
      RECEIVED: PurchaseOrderStatus.PENDING_ACCEPTANCE,
      ACCEPTED: PurchaseOrderStatus.ACCEPTED,
      REJECTED: PurchaseOrderStatus.REJECTED,
      CANCELLED: PurchaseOrderStatus.CANCELLED,
      SHIPPED: PurchaseOrderStatus.SHIPPED,
    };
    return this.persistResult(user, po, {
      method,
      result: resultByStatus[remote.status],
      purchaseStatus: statusByStatus[remote.status],
      summary: `权威查询确认外部采购单状态：${remote.status}`,
      details: { ...remote, externalStatus: remote.status },
      supplierOrderNumber: remote.supplierOrderNumber,
    });
  }

  private async persistUnsupported(user: User, po: Awaited<ReturnType<PurchaseVerificationService['getPo']>>, summary: string) {
    return this.persistResult(user, po, {
      method: PurchaseVerificationMethod.AUTO_QUERY,
      result: PurchaseVerificationResult.UNSUPPORTED,
      summary,
      details: { capability: 'getPurchaseOrderStatus' },
      supplierOrderNumber: null,
    });
  }

  private async persistResult(
    user: User,
    po: Awaited<ReturnType<PurchaseVerificationService['getPo']>>,
    input: {
      method: PurchaseVerificationMethod;
      result: PurchaseVerificationResult;
      summary: string;
      details?: Prisma.InputJsonObject;
      purchaseStatus?: PurchaseOrderStatus;
      supplierOrderNumber: string | null;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id=${po.id}::uuid FOR UPDATE`;
      const latest = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, include: { order: true } });
      const nextStatus = input.purchaseStatus ?? this.purchaseStatusForResult(input.result, latest.status);
      if (nextStatus && nextStatus !== latest.status) {
        this.states.assertPurchaseOrderTransition(latest.status, nextStatus);
      }

      const manual = input.result === PurchaseVerificationResult.AMBIGUOUS || input.result === PurchaseVerificationResult.UNSUPPORTED;
      const safe = input.result === PurchaseVerificationResult.NOT_FOUND;
      const updated = await tx.purchaseOrder.update({
        where: { id: po.id },
        data: {
          status: nextStatus ?? latest.status,
          supplierOrderNumber: input.supplierOrderNumber ?? latest.supplierOrderNumber,
          verificationResult: input.result,
          lastVerifiedAt: new Date(),
          lastVerificationError: manual ? input.summary : null,
          requiresManualVerification: manual,
          safeToResubmit: safe,
          statusReason: manual ? input.summary : latest.statusReason,
          ...(input.result === PurchaseVerificationResult.ACCEPTED ? { acceptedAt: latest.acceptedAt ?? new Date() } : {}),
          ...(input.purchaseStatus === PurchaseOrderStatus.SHIPPED ? { shippedAt: latest.shippedAt ?? new Date() } : {}),
        },
      });

      if (input.result === PurchaseVerificationResult.ACCEPTED) {
        await this.reservations.confirmForPurchaseOrder(tx, {
          tenantId: user.tenantId,
          purchaseOrderId: po.id,
          reason: input.summary,
          idempotencyKey: `${po.id}:accepted`,
        });
      }
      if (input.result === PurchaseVerificationResult.REJECTED || input.result === PurchaseVerificationResult.CANCELLED) {
        await this.reservations.releaseForPurchaseOrder(tx, {
          tenantId: user.tenantId,
          purchaseOrderId: po.id,
          reason: input.summary,
          idempotencyKey: `${po.id}:${input.result.toLowerCase()}`,
        });
      }

      const latestVerification = await tx.purchaseOrderVerification.findFirst({
        where: { tenantId: user.tenantId, purchaseOrderId: po.id },
        orderBy: PURCHASE_VERIFICATION_ORDER,
      });
      const latestDetails = (latestVerification?.details ?? null) as null | { externalStatus?: string };
      const incomingExternalStatus = (input.details ?? {}).externalStatus as string | undefined;
      const verificationUnchanged = latestVerification
        && latestVerification.result === input.result
        && (latestVerification.supplierOrderNumber ?? null) === (input.supplierOrderNumber ?? latest.supplierOrderNumber ?? null)
        && (latestDetails?.externalStatus ?? null) === (incomingExternalStatus ?? null);
      if (!verificationUnchanged) {
        await tx.purchaseOrderVerification.create({
          data: {
            tenantId: user.tenantId,
            purchaseOrderId: po.id,
            method: input.method,
            result: input.result,
            actorId: user.sub || null,
            supplierOrderNumber: input.supplierOrderNumber ?? latest.supplierOrderNumber,
            summary: input.summary,
            details: input.details as Prisma.InputJsonValue,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: user.tenantId,
            actorId: user.sub || null,
            action: `purchase_order.verification.${input.result.toLowerCase()}`,
            resourceType: 'purchase_order',
            targetId: po.id,
            metadata: { method: input.method, summary: input.summary },
          },
        });
      }

      await this.syncOrder(tx, latest.orderId);
      if (manual) {
        await this.alerts.raise({
          tenantId: user.tenantId,
          type: 'purchase.unconfirmed',
          severity: input.result === PurchaseVerificationResult.AMBIGUOUS ? InventoryIssueSeverity.CRITICAL : InventoryIssueSeverity.WARNING,
          targetType: 'purchase_order',
          targetId: po.id,
          title: '采购单需要人工核实',
          message: input.summary,
        }, tx);
      }
      return updated;
    });
  }

  private recheckMapping(externalStatus: string): {
    externalStatus: 'RECEIVED' | 'ACCEPTED' | 'SHIPPED' | 'REJECTED' | 'CANCELLED';
    normalizedStage: 'ORDER_RECEIVED' | 'ORDER_ACCEPTED' | 'ORDER_SHIPPED' | 'ORDER_REJECTED' | 'ORDER_CANCELLED';
    legacyResult: PurchaseVerificationResult;
  } | null {
    switch (externalStatus) {
      case 'RECEIVED':
        return { externalStatus, normalizedStage: 'ORDER_RECEIVED', legacyResult: PurchaseVerificationResult.RECEIVED };
      case 'ACCEPTED':
        return { externalStatus, normalizedStage: 'ORDER_ACCEPTED', legacyResult: PurchaseVerificationResult.ACCEPTED };
      case 'SHIPPED':
        return { externalStatus, normalizedStage: 'ORDER_SHIPPED', legacyResult: PurchaseVerificationResult.ACCEPTED };
      case 'REJECTED':
        return { externalStatus, normalizedStage: 'ORDER_REJECTED', legacyResult: PurchaseVerificationResult.REJECTED };
      case 'CANCELLED':
        return { externalStatus, normalizedStage: 'ORDER_CANCELLED', legacyResult: PurchaseVerificationResult.CANCELLED };
      default:
        return null;
    }
  }

  private compareRecheck(
    localStatus: PurchaseOrderStatus,
    externalStatus: 'RECEIVED' | 'ACCEPTED' | 'SHIPPED' | 'REJECTED' | 'CANCELLED',
  ): 'MATCH' | 'MISMATCH' {
    const expected: Partial<Record<PurchaseOrderStatus, typeof externalStatus>> = {
      PENDING_ACCEPTANCE: 'RECEIVED',
      ACCEPTED: 'ACCEPTED',
      SHIPPED: 'SHIPPED',
      RECEIVED: 'SHIPPED',
      REJECTED: 'REJECTED',
      CANCELLED: 'CANCELLED',
    };
    return expected[localStatus] === externalStatus ? 'MATCH' : 'MISMATCH';
  }

  private recheckMismatchReason(localStatus: PurchaseOrderStatus, externalStatus: string): string {
    if (localStatus === PurchaseOrderStatus.ACCEPTED && externalStatus === 'SHIPPED') {
      return '外部采购单已发货，本地仍为已接单；需通过独立状态同步操作处理';
    }
    if (localStatus === PurchaseOrderStatus.SHIPPED && externalStatus === 'ACCEPTED') {
      return '本地已发货，外部状态仍为已接单；只记录差异，禁止状态倒退';
    }
    return `本地状态 ${localStatus} 与外部状态 ${externalStatus} 不一致，需要人工核实`;
  }

  private async persistRecheck(
    user: User,
    purchaseOrderId: string,
    input: {
      result: 'MATCH' | 'MISMATCH' | 'UNREADABLE' | 'QUERY_FAILED' | 'UNSUPPORTED';
      reasonCode: string;
      legacyResult: PurchaseVerificationResult;
      externalStatus: string | null;
      normalizedStage: string | null;
      supplierOrderNumber: string | null;
      summary: string;
      manual: boolean;
      checkedAt?: string;
      mismatchReason?: string | null;
      preserveLegacyResult?: boolean;
      error?: string;
    },
  ) {
    const checkedAt = input.checkedAt ?? new Date().toISOString();
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id=${purchaseOrderId}::uuid FOR UPDATE`;
      const before = await tx.purchaseOrder.findFirstOrThrow({
        where: { id: purchaseOrderId, tenantId: user.tenantId },
      });
      const updated = await tx.purchaseOrder.update({
        where: { id: purchaseOrderId },
        data: {
          verificationResult: input.preserveLegacyResult
            ? (before.verificationResult ?? input.legacyResult)
            : input.legacyResult,
          lastVerifiedAt: new Date(checkedAt),
          lastVerificationError: input.error ?? (input.manual ? input.summary : null),
          requiresManualVerification: input.manual,
          safeToResubmit: false,
          statusReason: input.manual ? input.summary : before.statusReason,
        },
      });

      await tx.purchaseOrderVerification.create({
        data: {
          tenantId: user.tenantId,
          purchaseOrderId,
          method: PurchaseVerificationMethod.MANUAL,
          result: input.preserveLegacyResult
            ? (before.verificationResult ?? input.legacyResult)
            : input.legacyResult,
          actorId: user.sub || null,
          supplierOrderNumber: input.supplierOrderNumber,
          summary: input.summary,
          details: {
            source: 'FORCE_RECHECK',
            recheckResult: input.result,
            reasonCode: input.reasonCode,
            externalStatus: input.externalStatus,
            normalizedStage: input.normalizedStage,
            supplierOrderNumber: input.supplierOrderNumber,
            checkedAt,
            comparison: {
              localStatus: before.status,
              externalStatus: input.externalStatus,
              result: input.result,
            },
            ...(input.mismatchReason ? { mismatch: { reason: input.mismatchReason } } : {}),
          },
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorId: user.sub || null,
          action: 'purchase_order.force_recheck',
          resourceType: 'purchase_order',
          targetId: purchaseOrderId,
          metadata: {
            result: input.result,
            reasonCode: input.reasonCode,
            externalStatus: input.externalStatus,
          },
        },
      });

      if (input.result !== 'MATCH') {
        await this.alerts.raise({
          tenantId: user.tenantId,
          type: `purchase.recheck.${input.result.toLowerCase()}`,
          severity: input.result === 'QUERY_FAILED' ? InventoryIssueSeverity.WARNING : InventoryIssueSeverity.CRITICAL,
          targetType: 'purchase_order',
          targetId: purchaseOrderId,
          title: '采购单强制核实需要关注',
          message: input.summary,
        });
      } else {
        for (const recoverableResult of ['query_failed', 'unreadable', 'unsupported']) {
          await this.alerts.resolve({
            tenantId: user.tenantId,
            type: `purchase.recheck.${recoverableResult}`,
            targetType: 'purchase_order',
            targetId: purchaseOrderId,
          }, tx);
        }
      }
      return {
        purchaseOrderId,
        localStatus: updated.status,
        externalStatus: input.externalStatus,
        result: input.result,
        checkedAt,
        requiresManual: input.manual,
        summary: input.summary,
      };
    });
  }
  private purchaseStatusForResult(result: PurchaseVerificationResult, current: PurchaseOrderStatus): PurchaseOrderStatus | null {
    if (result === PurchaseVerificationResult.ACCEPTED) return PurchaseOrderStatus.ACCEPTED;
    if (result === PurchaseVerificationResult.REJECTED) return PurchaseOrderStatus.REJECTED;
    if (result === PurchaseVerificationResult.CANCELLED) return PurchaseOrderStatus.CANCELLED;
        if (result === PurchaseVerificationResult.NOT_FOUND && current === PurchaseOrderStatus.PENDING_ACCEPTANCE) return PurchaseOrderStatus.FAILED;
    return null;
  }

  private async syncOrder(tx: Tx, orderId: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { purchaseOrders: true } });
    const statuses = order.purchaseOrders.map((p) => p.status);
    const next = this.states.deriveOrderStatus(order.status, statuses);
    if (next && next !== order.status) {
      this.states.assertOrderTransition(order.status, next);
      await tx.order.update({ where: { id: orderId }, data: { status: next } });
    }
  }

  private async getPo(user: User, id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { order: true },
    });
    if (!po) throw new NotFoundException('采购单不存在或无权访问');
    return po;
  }
}
