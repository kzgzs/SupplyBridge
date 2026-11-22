// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { ExecutionContext, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ThrottlerStorageUnavailableException } from './throttler-storage-unavailable.exception';

/**
 * 全局限流守卫。
 *
 * - 正常超限仍由 ThrottlerGuard 抛出 429；
 * - Redis 存储不可用/超时时转换为 503（fail-closed），
 *   响应不包含任何 Redis 连接信息或内部堆栈；
 * - 追踪键沿用框架基于 req.ip 的 tracker，配合可信代理策略获取真实客户端 IP。
 */
@Injectable()
export class FailClosedThrottlerGuard extends ThrottlerGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      return await super.canActivate(context);
    } catch (error) {
      if (error instanceof ThrottlerStorageUnavailableException) {
        throw new ServiceUnavailableException('限流服务暂时不可用，请稍后重试');
      }
      throw error;
    }
  }
}
