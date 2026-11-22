// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor() {
    const url = process.env.REDIS_URL;
    if (!url) {
      if (process.env.NODE_ENV === 'production') {
        // 生产环境禁止静默回退到 localhost，由启动配置校验统一拦截，这里做防御性兜底。
        throw new Error('缺少必需环境变量 REDIS_URL，生产环境拒绝使用本地默认连接');
      }
      this.client = new Redis('redis://localhost:6379', {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
      });
      return;
    }
    this.client = new Redis(url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
  }

  async ping(): Promise<string> {
    return this.client.ping();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}
