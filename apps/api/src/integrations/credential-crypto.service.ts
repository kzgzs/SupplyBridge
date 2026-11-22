// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

@Injectable()
export class CredentialCryptoService {
  private key(): Buffer {
    const raw = process.env.OAUTH_CREDENTIALS_KEY;
    if (!raw) throw new Error('缺少 OAUTH_CREDENTIALS_KEY，不能保存真实 OAuth 凭据');
    if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === 32) return decoded;
    throw new Error('OAUTH_CREDENTIALS_KEY 必须是 32 字节 Base64 或 64 位十六进制字符串');
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
  }

  decrypt(value: string): string {
    const [version, ivText, tagText, dataText] = value.split('.');
    if (version !== 'v1') throw new Error('不支持的 OAuth 凭据版本');
    const decipher = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(ivText, 'base64'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64')), decipher.final()]).toString('utf8');
  }

  redact(value: string): string {
    return value ? `${value.slice(0, 3)}***${value.slice(-2)}` : '';
  }

  fingerprint(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
