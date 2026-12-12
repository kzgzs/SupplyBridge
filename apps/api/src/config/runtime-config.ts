// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
/**
 * 运行期配置解析：CORS 白名单、可信代理等环境相关策略。
 *
 * 纯函数实现，便于单元测试；不读取任何密钥值。
 */
import type { Request } from 'express';

export type TrustProxyValue = number | string[] | false;

export interface RuntimeConfig {
  nodeEnv: string;
  isProduction: boolean;
  /** 已解析的 CORS 白名单，生产环境保证非空（由启动校验保证）。 */
  corsOrigins: string[];
  /** Express trust proxy 配置，默认 false，绝不无条件信任所有转发头。 */
  trustProxy: TrustProxyValue;
}

/**
 * 解析 CORS_ORIGINS（逗号分隔），返回去空白后的 Origin 数组。
 */
export function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * 解析 TRUST_PROXY：
 * - 未设置 / false / 0：不信任任何代理（默认）；
 * - 纯整数：可信代理跳数（1-10）；
 * - 其他：逗号分隔的可信 IP/CIDR 列表。
 *
 * 永远不会返回 true，避免无条件信任 X-Forwarded-For。
 */
export function parseTrustProxy(raw: string | undefined): TrustProxyValue {
  if (raw === undefined || raw.trim() === '') return false;
  const normalized = raw.trim();
  if (normalized.toLowerCase() === 'false' || normalized === '0') return false;

  if (/^\d+$/.test(normalized)) {
    const hops = Number(normalized);
    if (!Number.isInteger(hops) || hops < 1 || hops > 10) {
      throw new Error('TRUST_PROXY: 代理跳数必须是 1 到 10 之间的整数');
    }
    return hops;
  }

  const entries = normalized
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (entries.length === 0) return false;

  // 仅接受 IPv4/IPv6 地址或 CIDR，拒绝任意字符串造成的静默错误配置。
  const octet = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
  const v4Prefix = '(?:3[0-2]|[12]?\\d)';
  const ipv4OrCidr = new RegExp(`^${octet}(?:\\.${octet}){3}(?:\\/${v4Prefix})?$`);
  const ipv6OrCidr = /^[0-9a-fA-F:]+(?:\/(?:12[0-8]|1[01]\d|\d{1,2}))?$/;
  for (const entry of entries) {
    if (!ipv4OrCidr.test(entry) && !(entry.includes(':') && ipv6OrCidr.test(entry))) {
      throw new Error(`TRUST_PROXY: 非法可信代理地址或 CIDR：${entry}`);
    }
  }
  return entries;
}

export function getRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
  };
}

/**
 * 构造 Express/CORS 中间件使用的 Origin 判定函数。
 *
 * - 无 Origin 的服务端到服务端请求（如 WooCommerce 插件）直接放行；
 * - 浏览器扩展（chrome-extension:// / moz-extension://）放行——扩展 ID 每次安装不定，无法写死白名单；
 * - 开发环境保持宽松，兼容 Vite 代理与本地测试；
 * - 生产环境仅精确匹配白名单，不反射任意 Origin，不使用通配符。
 */
export function buildCorsOriginDelegate(
  config: RuntimeConfig,
): (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => void {
  return (origin, callback) => {
    if (!origin) {
      callback(null, true);
      return;
    }
    // 浏览器扩展来源：无法预知扩展 ID，仅校验协议前缀。
    if (/^(chrome-extension|moz-extension):\/\//.test(origin)) {
      callback(null, true);
      return;
    }
    if (!config.isProduction) {
      callback(null, true);
      return;
    }
    callback(null, config.corsOrigins.includes(origin));
  };
}

/** 供需要请求对象的模块复用的类型别名。 */
export type CorsRequest = Request;
