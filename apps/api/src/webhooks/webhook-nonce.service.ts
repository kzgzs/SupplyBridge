// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ORDER_WEBHOOK_NONCE_TTL_SECONDS } from './webhook-protocol';

export type NonceConsumeResult = 'CONSUMED' | 'REPLAY_DETECTED';

/** 单批清理上限默认值；只清理已过期 Nonce，业务事件表不在清理范围。 */
export const DEFAULT_NONCE_CLEANUP_BATCH_SIZE = 500;

/**
 * 第四十九阶段：订单 Webhook Nonce 持久化防重放。
 * 第五十阶段：补齐有上限的批量过期清理（SKIP LOCKED，多实例并发安全）。
 *
 * 设计约束：
 * - 不使用进程内 Map，不依赖单机内存；以 PostgreSQL (storeId, nonce) 唯一约束原子消费；
 * - Nonce 命名空间绑定商店，不同商店同一 Nonce 字符串互不冲突；
 * - 只保存 Nonce、事件 ID 与过期时间，不保存请求体与密钥；
 * - 过期记录允许清理，但 WebhookEvent 业务幂等记录不在本服务清理范围内。
 */
@Injectable()
export class WebhookNonceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 原子消费 Nonce。并发请求中只有一个 INSERT 成功，其余收到 P2002 判定为重放。
   */
  async consume(input: {
    tenantId: string;
    storeId: string;
    nonce: string;
    eventId: string;
    now?: Date;
  }): Promise<NonceConsumeResult> {
    const now = input.now ?? new Date();
    try {
      await this.prisma.webhookNonce.create({
        data: {
          tenantId: input.tenantId,
          storeId: input.storeId,
          nonce: input.nonce,
          eventId: input.eventId,
          expiresAt: new Date(now.getTime() + ORDER_WEBHOOK_NONCE_TTL_SECONDS * 1000),
        },
      });
      return 'CONSUMED';
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 'REPLAY_DETECTED';
      }
      throw error;
    }
  }

  /**
   * 有上限的批量过期清理，单事务完成。
   *
   * - SELECT ... FOR UPDATE SKIP LOCKED：多 API 实例并发清理时互不阻塞、不重复删行；
   * - 单批最多 batchSize 条（默认 500），避免长事务锁表，剩余积压由后续调度周期消化；
   * - 只删除 webhook_nonces 中 expires_at 早于 now 的行，
   *   不触碰 webhook_events、订单、采购单、Outbox，不改变事件幂等保留期限。
   *
   * @returns 本批实际删除行数。
   */
  async cleanupExpired(
    now: Date = new Date(),
    batchSize: number = DEFAULT_NONCE_CLEANUP_BATCH_SIZE,
  ): Promise<number> {
    const safeBatch = Number.isInteger(batchSize) && batchSize > 0 ? batchSize : DEFAULT_NONCE_CLEANUP_BATCH_SIZE;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "webhook_nonces"
        WHERE "expires_at" < ${now}
        ORDER BY "expires_at" ASC
        LIMIT ${safeBatch}
        FOR UPDATE SKIP LOCKED
      `;
      if (rows.length === 0) return 0;
      const ids = rows.map((row) => row.id);
      return tx.$executeRaw`DELETE FROM "webhook_nonces" WHERE "id" = ANY(${ids}::uuid[])`;
    });
  }
}
