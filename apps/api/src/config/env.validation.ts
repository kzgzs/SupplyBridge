// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
/**
 * 生产环境配置集中校验。
 *
 * 设计原则：
 * - 仅在 NODE_ENV=production 时强制必需变量，开发/测试保持现有本地运行方式；
 * - 失败信息只包含变量名称与原因，绝不输出变量值；
 * - 不自动生成、补全或回退任何生产密钥。
 */

export interface ProductionEnvInput {
  [key: string]: string | undefined;
}

export const PRODUCTION_REQUIRED_VARS = [
  'JWT_SECRET',
  'DATABASE_URL',
  'REDIS_URL',
  'OAUTH_CREDENTIALS_KEY',
  'CORS_ORIGINS',
] as const;

/** 已知开发占位值，生产环境显式拒绝。 */
const FORBIDDEN_SECRET_VALUES = new Set([
  'local_development_jwt_secret_change_me',
  'replace_with_a_long_random_secret_at_least_32_chars',
]);

const PLACEHOLDER_PATTERN = /(请替换|change_me|replace_with|placeholder|your_?secret)/i;
const POSTGRES_URL_PATTERN = /^postgres(?:ql)?:\/\/[^\s/]+/i;
const REDIS_URL_PATTERN = /^rediss?:\/\/[^\s/]+/i;
const ORIGIN_PATTERN = /^https?:\/\/[^\s/*]+$/i;

function isBlank(value: string | undefined): value is undefined {
  return value === undefined || value.trim() === '';
}

/** 与 CredentialCryptoService 保持一致：32 字节 Base64 或 64 位十六进制。 */
export function isValidOAuthCredentialsKey(value: string): boolean {
  if (/^[0-9a-fA-F]{64}$/.test(value)) return true;
  try {
    return Buffer.from(value, 'base64').length === 32;
  } catch {
    return false;
  }
}

/**
 * 校验生产环境变量。
 *
 * @throws Error 聚合所有不合规项，错误信息只含变量名，不含变量值。
 */
export function validateProductionEnv(env: ProductionEnvInput): void {
  if (env.NODE_ENV !== 'production') return;

  const failures: string[] = [];

  for (const name of PRODUCTION_REQUIRED_VARS) {
    if (isBlank(env[name])) failures.push(`${name}: 生产环境必需变量缺失`);
  }

  const jwtSecret = env.JWT_SECRET;
  if (!isBlank(jwtSecret)) {
    if (FORBIDDEN_SECRET_VALUES.has(jwtSecret)) {
      failures.push('JWT_SECRET: 不允许使用开发默认值');
    } else if (PLACEHOLDER_PATTERN.test(jwtSecret)) {
      failures.push('JWT_SECRET: 不允许使用占位字符串');
    } else if (jwtSecret.length < 32) {
      failures.push('JWT_SECRET: 长度至少 32 个字符');
    }
  }

  if (!isBlank(env.DATABASE_URL) && !POSTGRES_URL_PATTERN.test(env.DATABASE_URL)) {
    failures.push('DATABASE_URL: 必须是 postgresql:// 或 postgres:// 连接串');
  }

  if (!isBlank(env.REDIS_URL) && !REDIS_URL_PATTERN.test(env.REDIS_URL)) {
    failures.push('REDIS_URL: 必须是 redis:// 或 rediss:// 连接串');
  }

  if (!isBlank(env.OAUTH_CREDENTIALS_KEY) && !isValidOAuthCredentialsKey(env.OAUTH_CREDENTIALS_KEY)) {
    failures.push('OAUTH_CREDENTIALS_KEY: 必须是 32 字节 Base64 或 64 位十六进制字符串');
  }

  if (!isBlank(env.CORS_ORIGINS)) {
    const origins = env.CORS_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean);
    if (origins.length === 0) {
      failures.push('CORS_ORIGINS: 至少配置一个合法 Origin');
    }
    for (const origin of origins) {
      if (origin === '*' || origin.includes('*')) {
        failures.push('CORS_ORIGINS: 不允许使用通配符');
        break;
      }
      if (!ORIGIN_PATTERN.test(origin)) {
        failures.push(`CORS_ORIGINS: 存在非法 Origin（项序号 ${origins.indexOf(origin) + 1}）`);
        break;
      }
    }
  }

  if (failures.length > 0) {
    throw new Error(`生产环境配置校验失败，拒绝启动：\n- ${failures.join('\n- ')}`);
  }
}
