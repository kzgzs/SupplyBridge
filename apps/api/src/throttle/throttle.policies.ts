// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
/**
 * 全局限流策略参数（@nestjs/throttler v6）。
 *
 * 两层结构：
 * - default：全局基础策略，认证路由通过 @Throttle 按路由覆盖（计数键含路由，互不影响）；
 * - webhook：Webhook V2 独立命名策略，覆盖订单事件突发与重试，
 *   不替代 HMAC/Nonce/幂等强认证。
 *
 * 依据：
 * - default 300/60s：管理后台常规交互（列表、表单、轮询）的正常突发上限；
 * - 注册 10/60s：防批量注册，单 IP 每分钟 10 次足够人工使用；
 * - 刷新 30/60s：访问令牌 15 分钟有效，正常客户端刷新频率远低于此；
 * - 登录 20/60s：叠加在现有 5 次失败/15 分钟 IP+email 登录限流之上的粗粒度入口防护；
 * - webhook 600/60s：按商店吸收订单事件突发与平台重试。
 *
 * ttl 单位为毫秒（throttler v6 约定）。
 */
export const THROTTLER_POLICIES = [
  { name: 'default', ttl: 60_000, limit: 300 },
  { name: 'webhook', ttl: 60_000, limit: 600 },
] as const;

/** 认证路由的 default 策略覆盖值（通过 @Throttle 应用）。 */
export const AUTH_THROTTLE_OVERRIDES = {
  register: { ttl: 60_000, limit: 10 },
  login: { ttl: 60_000, limit: 20 },
  refresh: { ttl: 60_000, limit: 30 },
} as const;

export const THROTTLER_NAMES = {
  default: 'default',
  webhook: 'webhook',
} as const;

/** 限流 Redis 命令最长等待时间，避免故障时请求无限挂起。 */
export const THROTTLER_REDIS_COMMAND_TIMEOUT_MS = 1_000;
