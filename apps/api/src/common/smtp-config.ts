// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import type { PrismaService } from '../prisma/prisma.service';
import type { SmtpConfig } from '../auth/mailer.service';
import { decryptCredential } from './credential-crypto';

/** 解析系统邮箱配置：后台（DB）优先；未配置返回 null，由 MailerService 回退 .env。 */
export async function resolveSmtpConfig(prisma: PrismaService): Promise<SmtpConfig | null> {
  const s = await prisma.platformSetting.findFirst();
  if (!s?.smtpHost) return null;
  return {
    host: s.smtpHost,
    port: s.smtpPort,
    user: s.smtpUser,
    pass: s.smtpPassEnc ? decryptCredential(s.smtpPassEnc) : null,
    from: s.smtpFrom,
  };
}