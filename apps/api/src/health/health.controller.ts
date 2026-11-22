// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Controller, Get, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../auth/decorators/auth.decorators';
import { HealthService } from './health.service';
import type { HealthStatus } from '@supplybridge/shared';

@Controller('health')
@Public()
// 健康探针由编排系统高频调用，不纳入业务限流；其滥用面仅为依赖状态只读探测。
@SkipThrottle()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthStatus> {
    const result = await this.healthService.check();
    // 依赖不可用时返回 503，使基于状态码的存活/就绪探针能够正确感知；
    // 响应体字段结构保持不变，兼容既有调用方。
    res.status(result.status === 'ok' ? 200 : 503);
    return result;
  }
}
