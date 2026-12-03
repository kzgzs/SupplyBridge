// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { RedisService } from '../redis/redis.service';

const TTL_SECONDS = 300;
// 去除易混淆字符（0/O、1/l/I），大小写字母+数字混合
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function pick(n: number): string {
  const bytes = randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** 字母数字混合图形验证码（SVG，无第三方依赖）。
 *  注册关闭时登录必须携带；一次性使用，5 分钟过期，存 Redis。 */
@Injectable()
export class CaptchaService {
  constructor(private readonly redis: RedisService) {}

  private key(id: string): string {
    return `captcha:${id}`;
  }

  async issue(): Promise<{ captchaId: string; image: string }> {
    const code = pick(4);
    const captchaId = randomUUID();
    await this.redis.client.set(this.key(captchaId), code.toLowerCase(), 'EX', TTL_SECONDS);
    return { captchaId, image: `data:image/svg+xml;utf8,${encodeURIComponent(this.svg(code))}` };
  }

  /** 校验并立即作废（无论对错，防重放）。 */
  async verify(captchaId: string | undefined, captchaCode: string | undefined): Promise<void> {
    if (!captchaId || !captchaCode) throw new BadRequestException('请输入图形验证码');
    const expected = await this.redis.client.getdel(this.key(captchaId));
    if (!expected || expected !== captchaCode.trim().toLowerCase()) {
      throw new BadRequestException('验证码错误或已过期，请刷新重试');
    }
  }

  private svg(code: string): string {
    const colors = ['#1d4ed8', '#b91c1c', '#047857', '#7c3aed', '#b45309'];
    let chars = '';
    for (let i = 0; i < code.length; i++) {
      const x = 16 + i * 26;
      const y = 27 + (randomBytes(1)[0] % 7) - 3;
      const rot = (randomBytes(1)[0] % 40) - 20;
      chars += `<text x="${x}" y="${y}" font-size="24" font-family="Arial, sans-serif" font-weight="bold" fill="${colors[randomBytes(1)[0] % colors.length]}" transform="rotate(${rot} ${x} ${y})">${code[i]}</text>`;
    }
    let noise = '';
    for (let i = 0; i < 4; i++) {
      const b = randomBytes(8);
      noise += `<line x1="${b[0] % 120}" y1="${b[1] % 40}" x2="${b[2] % 120}" y2="${b[3] % 40}" stroke="${colors[b[4] % colors.length]}" stroke-width="1" opacity="0.5"/>`;
    }
    for (let i = 0; i < 20; i++) {
      const b = randomBytes(2);
      noise += `<circle cx="${b[0] % 120}" cy="${b[1] % 40}" r="1" fill="#94a3b8"/>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><rect width="120" height="40" fill="#f1f5f9"/>${noise}${chars}</svg>`;
  }
}