// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import {
  InventoryIssueSeverity,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from '../auth/auth.types';

type AlertCategory =
  | 'DATA_LINK_MISSING'
  | 'QUANTITY_AMOUNT_MISMATCH'
  | 'INVALID_STATUS'
  | 'REPLACEMENT_MISSING'
  | 'OUTBOX_MISSING_OR_ABNORMAL'
  | 'WOOCOMMERCE_SYNC_FAILED'
  | 'EXTERNAL_RESULT_UNCONFIRMED';

interface ConsistencyIssueInput {
  category: AlertCategory;
  type: string;
  severity: InventoryIssueSeverity;
  caseId?: string;
  orderId?: string;
  purchaseOrderId?: string;
  message: string;
  suggestedAction: string;
  safeToRecover: boolean;
}

@Injectable()
export class AfterSalesConsistencyService {
  static readonly TYPE_PREFIX = 'after_sales.consistency.';

  constructor(private readonly prisma: PrismaService) {}

  private issue(input: ConsistencyIssueInput): ConsistencyIssueInput {
    return input;
  }

  private fingerprint(type: string, ids: Array<string | null | undefined>) {
    return `${type}:${ids.filter(Boolean).join(':')}`;
  }

  private async persist(tenantId: string, issues: ConsistencyIssueInput[]) {
    const expectedFingerprints = new Set<string>();
    for (const item of issues) {
      const fingerprint = this.fingerprint(item.type, [item.caseId, item.orderId, item.purchaseOrderId]);
      expectedFingerprints.add(fingerprint);
      const existing = await this.prisma.inventoryAlert.findFirst({
        where: { tenantId, fingerprint },
      });
      if (existing) {
        await this.prisma.inventoryAlert.update({
          where: { id: existing.id },
          data: {
            status: 'OPEN',
            resolvedAt: null,
            lastSeenAt: new Date(),
            title: item.message,
            message: item.message,
          },
        });
      } else {
        await this.prisma.inventoryAlert.create({
          data: {
            tenantId,
            type: item.type,
            severity: item.severity,
            targetType: item.purchaseOrderId ? 'purchase_order' : 'after_sales_case',
            targetId: item.purchaseOrderId ?? item.caseId ?? item.orderId ?? tenantId,
            title: item.message,
            message: item.message,
            fingerprint,
          },
        });
      }
    }

    const stale = await this.prisma.inventoryAlert.findMany({
      where: {
        tenantId,
        status: 'OPEN',
        type: { startsWith: AfterSalesConsistencyService.TYPE_PREFIX },
      },
      select: { id: true, fingerprint: true },
    });
    let resolved = 0;
    for (const alert of stale) {
      if (expectedFingerprints.has(alert.fingerprint)) continue;
      await this.prisma.inventoryAlert.update({
        where: { id: alert.id },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      });
      resolved += 1;
    }
    return { checkedAt: new Date(), opened: issues.length, resolved };
  }

  async inspect(user: AccessTokenPayload) {
    const tenantId = user.tenantId;
    const issues: ConsistencyIssueInput[] = [];
    const add = (input: ConsistencyIssueInput) => issues.push(this.issue(input));

    const orphanOrderRows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT c.id
      FROM after_sales_cases c
      LEFT JOIN orders o ON o.id = c.order_id
      WHERE c.tenant_id = ${tenantId}::uuid AND o.id IS NULL
    `;
    for (const row of orphanOrderRows) {
      add({
        category: 'DATA_LINK_MISSING',
        type: `${AfterSalesConsistencyService.TYPE_PREFIX}order_missing`,
        severity: InventoryIssueSeverity.CRITICAL,
        caseId: row.id,
        message: '售后单未关联有效销售订单。',
        suggestedAction: '人工核对售后单来源，不得自动补造订单。',
        safeToRecover: false,
      });
    }

    const cases = await this.prisma.afterSalesCase.findMany({
      where: { tenantId },
      include: {
        order: true,
        items: { include: { orderItem: true } },
        replacementPurchaseOrders: {
          include: {
            items: true,
            shipments: true,
            inventoryReservations: true,
          },
        },
      },
    });

    const caseIds = new Set(cases.map((item) => item.id));
    const replacementIds = new Set<string>();
    for (const item of cases) {
      for (const po of item.replacementPurchaseOrders) replacementIds.add(po.id);
    }

    const outboxTasks = await this.prisma.outboxTask.findMany({
      where: {
        tenantId,
        OR: [
          { idempotencyKey: { in: [...caseIds, ...replacementIds] } },
          { topic: 'after_sales.replacement_required' },
          { topic: 'woocommerce.after_sales.updated' },
          { topic: { startsWith: 'supplier.purchase_order' } },
        ],
      },
    });
    const outboxByKey = new Map<string, typeof outboxTasks>();
    for (const task of outboxTasks) {
      if (!task.idempotencyKey) continue;
      const list = outboxByKey.get(task.idempotencyKey) ?? [];
      list.push(task);
      outboxByKey.set(task.idempotencyKey, list);
    }
    const replacementRequiredOpen = (caseId: string) => outboxTasks.some((task) =>
      task.topic === 'after_sales.replacement_required' &&
      (task.payload as { afterSalesCaseId?: string } | null)?.afterSalesCaseId === caseId &&
      task.status !== 'DEAD' && task.status !== 'COMPLETED',
    );

    for (const record of cases) {
      const caseType = record.type;
      let itemRefundSum = new Prisma.Decimal(0);
      let itemQuantity = 0;
      for (const item of record.items) {
        itemQuantity += item.quantity;
        itemRefundSum = itemRefundSum.plus(item.refundAmount);
        if (item.orderItem.orderId !== record.orderId) {
          add({
            category: 'DATA_LINK_MISSING',
            type: `${AfterSalesConsistencyService.TYPE_PREFIX}item_order_invalid`,
            severity: InventoryIssueSeverity.CRITICAL,
            caseId: record.id,
            orderId: record.orderId,
            message: `售后商品 ${item.id} 不属于原销售订单。`,
            suggestedAction: '人工核对订单明细并纠正关联；不得自动修改售后金额。',
            safeToRecover: false,
          });
        }
        if (item.quantity > item.orderItem.quantity) {
          add({
            category: 'QUANTITY_AMOUNT_MISMATCH',
            type: `${AfterSalesConsistencyService.TYPE_PREFIX}item_quantity_invalid`,
            severity: InventoryIssueSeverity.CRITICAL,
            caseId: record.id,
            orderId: record.orderId,
            message: `售后商品 ${item.orderItemId} 的数量超过原订单数量。`,
            suggestedAction: '人工核对数量后重新处理。',
            safeToRecover: false,
          });
        }
      }

      if (record.items.length === 0) {
        add({
          category: 'DATA_LINK_MISSING',
          type: `${AfterSalesConsistencyService.TYPE_PREFIX}items_missing`,
          severity: InventoryIssueSeverity.CRITICAL,
          caseId: record.id,
          orderId: record.orderId,
          message: '售后单没有商品明细。',
          suggestedAction: '人工补核售后申请内容。',
          safeToRecover: false,
        });
      }
      if (!itemRefundSum.equals(record.refundAmount ?? 0)) {
        add({
          category: 'QUANTITY_AMOUNT_MISMATCH',
          type: `${AfterSalesConsistencyService.TYPE_PREFIX}refund_total_mismatch`,
          severity: InventoryIssueSeverity.WARNING,
          caseId: record.id,
          orderId: record.orderId,
          message: '售后单退款金额与商品明细退款金额合计不一致。',
          suggestedAction: '人工核对金额；不得自动改单。',
          safeToRecover: false,
        });
      }

      const expectsReplacement = caseType === 'EXCHANGE' &&
        (record.status === 'COMPLETED' || record.status === 'AWAITING_REPLACEMENT');
      if (expectsReplacement && record.replacementPurchaseOrders.length === 0) {
        const missingDuringWait = record.status === 'COMPLETED' || !replacementRequiredOpen(record.id);
        if (missingDuringWait) {
          add({
            category: 'REPLACEMENT_MISSING',
            type: `${AfterSalesConsistencyService.TYPE_PREFIX}replacement_purchase_missing`,
            severity: record.status === 'COMPLETED' ? InventoryIssueSeverity.CRITICAL : InventoryIssueSeverity.WARNING,
            caseId: record.id,
            orderId: record.orderId,
            message: record.status === 'COMPLETED'
              ? '换货售后已完成，但没有补发采购单。'
              : '换货等待补发，但缺少补发业务任务。',
            suggestedAction: '核查补发 Outbox；外部结果不明确时转人工。',
            safeToRecover: false,
          });
        }
      }

      for (const po of record.replacementPurchaseOrders) {
        if (!po.isReplacement || po.afterSalesCaseId !== record.id || po.orderId !== record.orderId) {
          add({
            category: 'DATA_LINK_MISSING',
            type: `${AfterSalesConsistencyService.TYPE_PREFIX}replacement_link_invalid`,
            severity: InventoryIssueSeverity.CRITICAL,
            caseId: record.id,
            orderId: record.orderId,
            purchaseOrderId: po.id,
            message: '补发采购单未正确关联售后单或原销售订单。',
            suggestedAction: '人工核对关联，不得自动补造采购单。',
            safeToRecover: false,
          });
        }
        if (!outboxByKey.has(po.id)) {
          add({
            category: 'OUTBOX_MISSING_OR_ABNORMAL',
            type: `${AfterSalesConsistencyService.TYPE_PREFIX}purchase_outbox_missing`,
            severity: InventoryIssueSeverity.CRITICAL,
            caseId: record.id,
            orderId: record.orderId,
            purchaseOrderId: po.id,
            message: '补发采购单缺少创建供应商采购单的 Outbox 任务。',
            suggestedAction: '核查任务状态；满足现有安全恢复条件时才可恢复。',
            safeToRecover: false,
          });
        }
        const afterSalesItemByOrderItem = new Map(record.items.map((item) => [item.orderItemId, item]));
        for (const poItem of po.items) {
          const linked = afterSalesItemByOrderItem.get(poItem.orderItemId);
          if (!linked || poItem.quantity !== linked.quantity) {
            add({
              category: 'QUANTITY_AMOUNT_MISMATCH',
              type: `${AfterSalesConsistencyService.TYPE_PREFIX}replacement_item_quantity_mismatch`,
              severity: InventoryIssueSeverity.CRITICAL,
              caseId: record.id,
              purchaseOrderId: po.id,
              message: `补发采购商品 ${poItem.orderItemId} 的数量与售后明细不一致。`,
              suggestedAction: '人工核对补发数量。',
              safeToRecover: false,
            });
          }
        }
        const reservationByProduct = new Map<string, number>();
        for (const reservation of po.inventoryReservations) {
          reservationByProduct.set(
            reservation.supplierProductId,
            (reservationByProduct.get(reservation.supplierProductId) ?? 0) + reservation.quantity,
          );
        }
        for (const poItem of po.items) {
          if ((reservationByProduct.get(poItem.supplierProductId) ?? 0) !== poItem.quantity) {
            add({
              category: 'QUANTITY_AMOUNT_MISMATCH',
              type: `${AfterSalesConsistencyService.TYPE_PREFIX}replacement_reservation_mismatch`,
              severity: InventoryIssueSeverity.WARNING,
              caseId: record.id,
              purchaseOrderId: po.id,
              message: '补发采购单商品数量与库存预留数量不一致。',
              suggestedAction: '人工核对库存预留；不得自动释放库存。',
              safeToRecover: false,
            });
          }
        }
        if (po.status === 'SHIPPED' && !po.shipments.some((shipment) =>
          shipment.carrier?.trim() && shipment.trackingNumber?.trim(),
        )) {
          add({
            category: 'DATA_LINK_MISSING',
            type: `${AfterSalesConsistencyService.TYPE_PREFIX}replacement_shipment_missing`,
            severity: InventoryIssueSeverity.CRITICAL,
            caseId: record.id,
            purchaseOrderId: po.id,
            message: '补发采购单已发货，但缺少有效物流记录。',
            suggestedAction: '联系供应商获取真实物流公司和运单号。',
            safeToRecover: false,
          });
        }
      }

      if ((record.refundAmount?.greaterThan(0) ?? false) && record.woocommerceSyncStatus === 'FAILED') {
        add({
          category: 'WOOCOMMERCE_SYNC_FAILED',
          type: `${AfterSalesConsistencyService.TYPE_PREFIX}woocommerce_sync_failed`,
          severity: InventoryIssueSeverity.WARNING,
          caseId: record.id,
          orderId: record.orderId,
          message: `WooCommerce 售后同步失败：${record.woocommerceSyncError ?? '未知原因'}`,
          suggestedAction: '检查插件连接后重试；HTTP 成功不代表支付网关已退款。',
          safeToRecover: false,
        });
      }
      if (record.woocommerceRefundId && record.woocommerceSyncStatus === 'FAILED') {
        add({
          category: 'INVALID_STATUS',
          type: `${AfterSalesConsistencyService.TYPE_PREFIX}refund_status_contradiction`,
          severity: InventoryIssueSeverity.WARNING,
          caseId: record.id,
          orderId: record.orderId,
          message: '已记录 WooCommerce 退款 ID，但同步状态仍为失败。',
          suggestedAction: '先查询远程退款记录，不得重复创建。',
          safeToRecover: false,
        });
      }
      if (!record.woocommerceRefundId && record.woocommerceSyncStatus === 'REFUND_RECORD_CREATED') {
        add({
          category: 'INVALID_STATUS',
          type: `${AfterSalesConsistencyService.TYPE_PREFIX}refund_id_missing`,
          severity: InventoryIssueSeverity.WARNING,
          caseId: record.id,
          orderId: record.orderId,
          message: '状态显示 WooCommerce 退款记录已创建，但缺少退款记录 ID。',
          suggestedAction: '查询远程记录并补录关联，不得重复退款。',
          safeToRecover: false,
        });
      }
    }

    const businessKeys = new Set([...caseIds, ...replacementIds]);
    for (const task of outboxTasks) {
      const payload = (task.payload ?? {}) as Record<string, unknown>;
      const relatedId = typeof payload.afterSalesCaseId === 'string'
        ? payload.afterSalesCaseId
        : typeof payload.purchaseOrderId === 'string'
          ? payload.purchaseOrderId
          : task.idempotencyKey;
      if (task.status === 'DEAD' && relatedId && businessKeys.has(relatedId)) {
        add({
          category: 'OUTBOX_MISSING_OR_ABNORMAL',
          type: `${AfterSalesConsistencyService.TYPE_PREFIX}outbox_dead`,
          severity: InventoryIssueSeverity.WARNING,
          caseId: typeof payload.afterSalesCaseId === 'string' ? payload.afterSalesCaseId : undefined,
          purchaseOrderId: typeof payload.purchaseOrderId === 'string' ? payload.purchaseOrderId : undefined,
          message: `售后相关 Outbox 任务已进入死信：${task.lastError ?? task.topic}`,
          suggestedAction: '人工核实外部状态后再处理。',
          safeToRecover: false,
        });
      }
    }

    const persistResult = await this.persist(tenantId, issues);
    return {
      ...persistResult,
      tenantId,
      records: issues,
      categories: [...new Set(issues.map((item) => item.category))],
    };
  }
}
