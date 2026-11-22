// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SyncInventoryDto } from '../catalog/dto/catalog.dto';

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** 每个供货商品最新快照，附供应商、商品、同步来源与异常标记。 */
  async list(tenantId: string) {
    const products = await this.prisma.supplierProduct.findMany({
      where: { tenantId },
      include: {
        supplier: { select: { id: true, name: true } },
        inventorySnapshots: { orderBy: { observedAt: 'desc' }, take: 1 },
        mappings: { select: { safetyStock: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const deadTasks = await this.prisma.outboxTask.findMany({
      where: {
        tenantId,
        topic: 'inventory.sync',
        status: 'DEAD',
        OR: products.map((product) => ({ idempotencyKey: { startsWith: `${product.id}:` } })),
      },
      orderBy: { updatedAt: 'desc' },
    });
    return products.map((product) => ({
      ...product,
      syncError: deadTasks.find((task) => task.idempotencyKey?.startsWith(`${product.id}:`))?.lastError ?? null,
    }));
  }

  /** 触发同步：为每个供货商品创建 outbox 任务（任务唯一，防止重复入队）。 */
  async triggerSync(tenantId: string, dto: SyncInventoryDto) {
    const ids = [...new Set(dto.supplierProductIds)];
    const valid = await this.prisma.supplierProduct.count({
      where: { tenantId, id: { in: ids } },
    });
    if (valid !== ids.length) {
      return { ok: false, error: '存在不属于当前租户的供货商品' };
    }

    let scheduled = 0;
    for (const id of ids) {
      // 已有待处理/已入队任务时不重复创建。
      const active = await this.prisma.outboxTask.count({
        where: {
          tenantId,
          topic: 'inventory.sync',
          status: { in: ['PENDING', 'ENQUEUED'] },
          idempotencyKey: { startsWith: `${id}:` },
        },
      });
      if (active > 0) continue;

      await this.prisma.outboxTask.create({
        data: {
          tenantId,
          topic: 'inventory.sync',
          idempotencyKey: `${id}:${randomUUID()}`,
          payload: { supplierProductId: id },
        },
      });
      scheduled += 1;
    }
    return { ok: true, scheduled };
  }
}
