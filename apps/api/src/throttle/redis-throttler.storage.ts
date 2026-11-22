// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { RedisService } from '../redis/redis.service';
import { THROTTLER_REDIS_COMMAND_TIMEOUT_MS } from './throttle.policies';
import { ThrottlerStorageUnavailableException } from './throttler-storage-unavailable.exception';

/** throttler v6 未从包根导出记录类型，通过存储接口方法签名推断。 */
type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

/**
 * 基于 Redis 的全局限流存储，支持多实例共享计数。
 *
 * 故障语义（fail-closed）：
 * - Redis 命令报错或超过超时时间时抛出 ThrottlerStorageUnavailableException，
 *   由守卫转换为 503，绝不回退到进程内内存计数，绝不放行请求；
 * - 日志只记录异常名称，不记录连接地址、密码或堆栈中的敏感信息。
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);

  constructor(private readonly redisService: RedisService) {}

  private get client(): Redis {
    return this.redisService.client;
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const redisKey = `throttle:${throttlerName}:${key}`;
    try {
      const results = await this.runWithTimeout(
        this.client
          .multi()
          .incr(redisKey)
          .pexpire(redisKey, ttl)
          .pttl(redisKey)
          .exec(),
      );

      const incrResult = results?.[0];
      const pttlResult = results?.[2];
      const totalHits = Number(Array.isArray(incrResult) ? incrResult[1] : incrResult);
      const remainingTtl = Number(Array.isArray(pttlResult) ? pttlResult[1] : pttlResult);

      const isBlocked = totalHits > limit;
      return {
        totalHits,
        timeToExpire: Number.isFinite(remainingTtl) && remainingTtl > 0 ? remainingTtl : ttl,
        isBlocked,
        timeToBlockExpire: isBlocked ? blockDuration : 0,
      };
    } catch (error) {
      if (error instanceof ThrottlerStorageUnavailableException) throw error;
      this.logger.error(
        `限流 Redis 操作失败，执行 fail-closed：${error instanceof Error ? error.name : 'UnknownError'}`,
      );
      throw new ThrottlerStorageUnavailableException('error');
    }
  }

  private async runWithTimeout<T>(command: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new ThrottlerStorageUnavailableException('timeout'));
      }, THROTTLER_REDIS_COMMAND_TIMEOUT_MS);
    });
    try {
      return await Promise.race([command, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
