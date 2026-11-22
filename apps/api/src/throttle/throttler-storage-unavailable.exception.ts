// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
/**
 * 限流存储（Redis）不可用时抛出的内部异常。
 *
 * 由 FailClosedThrottlerGuard 转换为 HTTP 503，
 * 异常信息不包含 Redis 地址、密码或连接细节。
 */
export class ThrottlerStorageUnavailableException extends Error {
  constructor(readonly reason: 'error' | 'timeout') {
    super(reason === 'timeout' ? '限流存储响应超时' : '限流存储不可用');
    this.name = 'ThrottlerStorageUnavailableException';
  }
}
