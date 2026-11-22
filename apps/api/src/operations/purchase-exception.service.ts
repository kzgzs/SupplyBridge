// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ConflictException, Injectable } from '@nestjs/common';
import {
  Prisma,
  PurchaseOrderStatus,
  PurchaseVerificationMethod,
  PurchaseVerificationResult,
} from '@prisma/client';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import type { ManualReviewConclusionDto } from './dto/manual-review.dto';

@Injectable()
export class PurchaseExceptionService {
  constructor(private readonly prisma: PrismaService) {}

  private scope(user: AccessTokenPayload): Prisma.PurchaseOrderWhereInput {
    if (user.role === 'PLATFORM_ADMIN') return {};
    if (user.role === 'SUPPLIER_USER') {
      return { tenantId: user.tenantId, supplierId: user.supplierId ?? '__none__' };
    }
    return { tenantId: user.tenantId };
  }

  async list(user: AccessTokenPayload, query: Record<string, string | undefined>) {
    const where: Prisma.PurchaseOrderWhereInput = {
      ...this.scope(user),
      OR: [
        { status: PurchaseOrderStatus.MANUAL_REVIEW },
        { requiresManualVerification: true },
        { verificationResult: { in: [PurchaseVerificationResult.AMBIGUOUS, PurchaseVerificationResult.MANUAL_EVIDENCE] } },
        { lastVerificationError: { not: null } },
      ],
    };
    if (query.status) where.status = query.status as PurchaseOrderStatus;
    if (query.tenantId && user.role === 'PLATFORM_ADMIN') where.tenantId = query.tenantId;
    if (query.supplierId) where.supplierId = query.supplierId;
    if (query.id) where.id = query.id;

    return this.prisma.purchaseOrder.findMany({
      where,
      include: {
        tenant: { select: { id: true, name: true, status: true } },
        supplier: { select: { id: true, name: true, code: true } },
        verifications: { orderBy: { checkedAt: 'desc' }, take: 5 },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }

  async detail(user: AccessTokenPayload, id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, ...this.scope(user) },
      include: {
        tenant: true,
        order: true,
        supplier: true,
        items: { include: { supplierProduct: true, orderItem: true } },
        verifications: { include: { actor: { select: { id: true, name: true, email: true } } }, orderBy: { checkedAt: 'desc' } },
        shipments: true,
      },
    });
    return po;
  }

  async review(user: AccessTokenPayload, id: string, dto: ManualReviewConclusionDto) {
    if (user.role !== 'PLATFORM_ADMIN') {
      return null;
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id=${id}::uuid FOR UPDATE`;
      const [txTime] = await tx.$queryRaw<Array<{ transactionStart: Date }>>`
        SELECT transaction_timestamp() AS "transactionStart"
      `;
      const latestManualReview = await tx.purchaseOrderVerification.findFirst({
        where: { purchaseOrderId: id, method: PurchaseVerificationMethod.MANUAL },
        orderBy: { checkedAt: 'desc' },
        select: { result: true, checkedAt: true },
      });
      if (
        latestManualReview
        && latestManualReview.checkedAt > txTime.transactionStart
        && latestManualReview.result !== dto.result
      ) {
        throw new ConflictException('另一位管理员已在本次请求处理期间提交不同核实结论，请刷新后按流程处理');
      }
      const before = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
      const result = dto.result as PurchaseVerificationResult;
      const blocking = result === PurchaseVerificationResult.AMBIGUOUS;
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          verificationResult: result,
          lastVerifiedAt: new Date(),
          lastVerificationError: blocking ? dto.reason : null,
          requiresManualVerification: blocking,
          safeToResubmit: result === PurchaseVerificationResult.NOT_FOUND,
          statusReason: dto.reason,
          supplierOrderNumber: dto.supplierOrderNumber ?? before.supplierOrderNumber,
        },
      });
      await tx.purchaseOrderVerification.create({
        data: {
          tenantId: before.tenantId,
          purchaseOrderId: id,
          method: PurchaseVerificationMethod.MANUAL,
          result,
          actorId: user.sub,
          supplierOrderNumber: dto.supplierOrderNumber ?? before.supplierOrderNumber,
          summary: dto.reason,
          details: { note: dto.note ?? null, actorRole: user.role, fromStatus: before.status, toStatus: updated.status },
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: before.tenantId,
          actorId: user.sub,
          action: 'purchase_exception.manual_review',
          resourceType: 'purchase_order',
          targetId: id,
          ipAddress: null,
          metadata: {
            beforeStatus: before.status,
            afterStatus: updated.status,
            result,
            reason: dto.reason,
            actorRole: user.role,
          },
        },
      });
      return updated;
    });
  }
}
