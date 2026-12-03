// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** 凭据加密（AES-256-GCM，密钥 OAUTH_CREDENTIALS_KEY），与 ISV 凭据同一套约定。 */
function key(): Buffer | null {
  const k = process.env.OAUTH_CREDENTIALS_KEY;
  if (!k) return null;
  const b = Buffer.from(k, 'base64');
  return b.length === 32 ? b : null;
}

export function encryptCredential(plain: string): string {
  const k = key();
  if (!k) throw new BadRequestException('缺少 OAUTH_CREDENTIALS_KEY，无法加密凭据');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${ct.toString('base64')}`;
}

export function decryptCredential(blob: string): string {
  const k = key();
  if (!k) throw new BadRequestException('缺少 OAUTH_CREDENTIALS_KEY，无法解密凭据');
  const [iv, tag, ct] = blob.split('.');
  const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}