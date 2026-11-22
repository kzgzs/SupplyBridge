// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import type { HealthCheckResult, HealthStatus } from '@supplybridge/shared';

/** 公开探针不向外暴露依赖内部错误细节（主机、端口、驱动信息等）。 */
const DEPENDENCY_ERROR_MESSAGE = 'dependency unavailable';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);
  private readonly startedAt = Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  private async timedCheck(check: () => Promise<unknown>): Promise<HealthCheckResult> {
    const started = Date.now();
    try {
      await check();
      return { status: 'ok', latencyMs: Date.now() - started };
    } catch (error) {
      // 仅记录异常名称用于内部排查，不把原始错误消息返回给未授权客户端。
      this.logger.warn(
        `依赖健康检查失败：${error instanceof Error ? error.name : 'UnknownError'}`,
      );
      return {
        status: 'down',
        latencyMs: Date.now() - started,
        error: DEPENDENCY_ERROR_MESSAGE,
      };
    }
  }

  async check(): Promise<HealthStatus> {
    const database = await this.timedCheck(() => this.prisma.$queryRaw`SELECT 1`);
    const redisCheck = await this.timedCheck(() => this.redis.ping());
    const checks: Record<string, HealthCheckResult> = {
      database,
      redis: redisCheck,
      queue: redisCheck.status === 'ok'
        ? { status: 'ok', latencyMs: redisCheck.latencyMs }
        : { status: 'down', latencyMs: redisCheck.latencyMs, error: DEPENDENCY_ERROR_MESSAGE },
    };
    const status = Object.values(checks).some((check) => check.status !== 'ok')
      ? 'degraded'
      : 'ok';
    return {
      status,
      service: 'supplybridge-api',
      timestamp: new Date().toISOString(),
      uptime: Math.floor((Date.now() - this.startedAt) / 1000),
      checks,
    };
  }
}
