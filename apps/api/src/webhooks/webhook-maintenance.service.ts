// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import type IORedis from 'ioredis';
import { RedisService } from '../redis/redis.service';
import {
  DEFAULT_NONCE_CLEANUP_BATCH_SIZE,
  WebhookNonceService,
} from './webhook-nonce.service';

/**
 * 第五十阶段：Webhook 运维维护任务。
 *
 * 复用项目既有 BullMQ + Redis 基础设施（与 Outbox 队列同一套连接），
 * 不引入 @nestjs/schedule 等新调度框架：
 * - Repeatable Job 由 Redis 单点调度，多 API 实例只会有一个 Worker 抢到每次执行，
 *   清理 SQL 本身再以 FOR UPDATE SKIP LOCKED 兜底，保证多实例并发安全；
 * - 每 5 分钟一个周期，单批删除上限 500 条过期 Nonce；
 * - 任务异常只记录脱敏日志，绝不抛出到模块生命周期，避免 API 启动失败或重启循环；
 * - 日志只含执行时间与删除数量，不记录 Nonce 明文、签名或请求内容。
 */
export const MAINTENANCE_QUEUE_NAME = 'supplybridge-webhook-maintenance';
export const CLEANUP_JOB_NAME = 'cleanup-webhook-nonces';
export const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

@Injectable()
export class WebhookMaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookMaintenanceService.name);
  private readonly connection: IORedis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    redis: RedisService,
    private readonly nonces: WebhookNonceService,
  ) {
    this.connection = redis.client;
  }

  onModuleInit(): void {
    try {
      this.queue = new Queue(MAINTENANCE_QUEUE_NAME, { connection: this.connection });
      // BullMQ v6 Job Scheduler：固定 scheduler id 幂等 upsert，重复启动不会产生多份调度。
      this.queue
        .upsertJobScheduler(
          CLEANUP_JOB_NAME,
          { every: CLEANUP_INTERVAL_MS },
          {
            name: CLEANUP_JOB_NAME,
            data: {},
            opts: {
              removeOnComplete: { age: 60 * 60, count: 200 },
              removeOnFail: { age: 24 * 60 * 60, count: 200 },
              attempts: 1,
            },
          },
        )
        .catch((error: unknown) => {
          this.logger.warn(
            `Nonce 清理调度注册失败（不影响 Webhook 接收）：${error instanceof Error ? error.message : String(error)}`,
          );
        });

      this.worker = new Worker(
        MAINTENANCE_QUEUE_NAME,
        async (job: Job) => {
          if (job.name !== CLEANUP_JOB_NAME) return;
          await this.runCleanupTick();
        },
        { connection: this.connection },
      );
      this.worker.on('failed', (job, err) => {
        this.logger.warn(
          `Nonce 清理任务执行失败（已隔离，不影响 Webhook 接收）：${err.message}`,
        );
      });
    } catch (error) {
      // 调度初始化失败不能阻断 API 启动；Webhook 接收与持久幂等不依赖本任务。
      this.logger.warn(
        `Webhook 维护调度初始化失败（不影响 Webhook 接收）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
  }

  /**
   * 单次清理执行点：独立成方法便于单元测试异常隔离，不依赖 BullMQ 运行时。
   * 失败时吞掉异常并返回 0，保证调度 Worker 不会因清理错误进入失败风暴。
   */
  async runCleanupTick(now: Date = new Date()): Promise<number> {
    try {
      const deleted = await this.nonces.cleanupExpired(now, DEFAULT_NONCE_CLEANUP_BATCH_SIZE);
      if (deleted > 0) {
        this.logger.log(`过期 Webhook Nonce 清理完成，本批删除 ${deleted} 条（上限 ${DEFAULT_NONCE_CLEANUP_BATCH_SIZE}）`);
      }
      return deleted;
    } catch (error) {
      this.logger.warn(
        `过期 Nonce 清理失败并已跳过本周期：${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }
}
