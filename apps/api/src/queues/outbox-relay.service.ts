// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxQueue } from './outbox.queue';

@Injectable()
export class OutboxRelayService implements OnModuleInit {
  private readonly logger = new Logger(OutboxRelayService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: OutboxQueue,
  ) {}

  async sweepOnce(): Promise<number> {
    const due = await this.prisma.outboxTask.findMany({
      where: { status: 'PENDING', availableAt: { lte: new Date() } },
      take: 20,
      orderBy: { availableAt: 'asc' },
    });
    let claimedCount = 0;
    for (const task of due) {
      const claimed = await this.prisma.outboxTask.updateManyAndReturn({
        where: {
          id: task.id,
          status: 'PENDING',
          availableAt: { lte: new Date() },
        },
        data: { status: 'ENQUEUED', enqueuedAt: new Date() },
      });
      if (claimed.length === 0) continue;
      claimedCount += 1;
      try {
        await this.queue.enqueue(task.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await this.prisma.outboxTask.update({
          where: { id: task.id },
          data: { lastError: `入队结果不明确：${message}` },
        });
      }
    }
    return claimedCount;
  }

  onModuleInit(): void {
    this.timer = setInterval(() => {
      this.sweepOnce().catch((e) => this.logger.warn(e instanceof Error ? e.message : String(e)));
    }, 1000);
    this.timer.unref?.();
  }
}
