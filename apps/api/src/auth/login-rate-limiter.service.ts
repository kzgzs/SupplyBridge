// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

const WINDOW_SECONDS = 15 * 60;
const MAX_FAILURES = 5;

@Injectable()
export class LoginRateLimiterService {
  constructor(private readonly redis: RedisService) {}

  private key(ip: string, email: string): string {
    return `auth:login:fail:${ip}:${email.toLowerCase()}`;
  }

  async assertAllowed(ip: string, email: string): Promise<void> {
    const count = Number((await this.redis.client.get(this.key(ip, email))) ?? 0);
    if (count >= MAX_FAILURES) {
      const error = new Error('登录失败次数过多，请 15 分钟后再试');
      error.name = 'LOGIN_RATE_LIMITED';
      throw error;
    }
  }

  async recordFailure(ip: string, email: string): Promise<void> {
    const key = this.key(ip, email);
    const count = await this.redis.client.incr(key);
    if (count === 1) await this.redis.client.expire(key, WINDOW_SECONDS);
  }

  async reset(ip: string, email: string): Promise<void> {
    await this.redis.client.del(this.key(ip, email));
  }
}
