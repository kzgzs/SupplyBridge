// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, OnModuleDestroy, OnModuleInit, Logger } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { RedisService } from '../redis/redis.service';
import { OutboxProcessor } from './outbox.processor';

export interface OutboxJobData {
  outboxId: string;
}

export type OutboxJobState =
  | 'waiting'
  | 'prioritized'
  | 'waiting-children'
  | 'active'
  | 'delayed'
  | 'completed'
  | 'failed'
  | 'unknown'
  | 'missing'
  | 'query_failed';

export interface OutboxJobInspection {
  state: OutboxJobState;
  job?: Job<OutboxJobData>;
  dataMatches?: boolean;
  error?: string;
}

@Injectable()
export class OutboxQueue implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxQueue.name);
  private readonly queue: Queue<OutboxJobData>;
  private worker?: Worker<OutboxJobData>;
  private readonly connection: IORedis;

  constructor(
    redis: RedisService,
    private readonly processor: OutboxProcessor,
  ) {
    this.connection = redis.client;
    this.queue = new Queue<OutboxJobData>('supplybridge-outbox', {
      connection: this.connection,
    });
  }

  async enqueue(outboxId: string): Promise<void> {
    const existing = await this.queue.getJob(outboxId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'completed') {
        await existing.remove();
      }
    }
    await this.queue.add(
      'process-outbox',
      { outboxId },
      {
        jobId: outboxId,
        removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
        attempts: 1,
      },
    );
  }

  async inspectJob(outboxId: string): Promise<OutboxJobInspection> {
    try {
      const job = await this.queue.getJob(outboxId);
      if (!job) return { state: 'missing' };
      const state = await job.getState();
      if (job.data?.outboxId !== outboxId) {
        return { state, job, dataMatches: false };
      }
      return { state, job, dataMatches: true };
    } catch (error) {
      return {
        state: 'query_failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async retryJob(job: Job<OutboxJobData>): Promise<void> {
    await job.retry();
  }

  onModuleInit(): void {
    this.worker = new Worker<OutboxJobData>(
      'supplybridge-outbox',
      (job: Job<OutboxJobData>) => this.processor.process(job.data.outboxId),
      { connection: this.connection },
    );
    this.worker.on('failed', (job, err) => {
      this.logger.warn(`Outbox ${job?.data.outboxId} 执行失败：${err.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
  }
}
