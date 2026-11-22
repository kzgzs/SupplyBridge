// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface IsvConfigDto {
  mode?: 'SELF_USE' | 'ISV';
  enabled?: boolean;
  appKey?: string;
  appSecret?: string;
  serviceMarketUrl?: string;
  authorizeUrl?: string;
}

function key(): Buffer | null {
  const k = process.env.OAUTH_CREDENTIALS_KEY;
  if (!k) return null;
  const b = Buffer.from(k, 'base64');
  return b.length === 32 ? b : null;
}
function enc(plain: string): string {
  const k = key();
  if (!k) throw new BadRequestException('缺少 OAUTH_CREDENTIALS_KEY，无法加密 ISV 凭据');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${ct.toString('base64')}`;
}
function dec(blob: string): string {
  const k = key();
  if (!k) throw new BadRequestException('缺少 OAUTH_CREDENTIALS_KEY');
  const [iv, tag, ct] = blob.split('.');
  const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

/** 1688 ISV 第三方服务商模式开关（对标微信开放平台第三方平台）。
 *  - SELF_USE（默认/关闭）：每个站长用自己的 1688 应用凭据，手动填写/各自 OAuth。
 *  - ISV（开启）：平台持有一个 1688 服务市场应用（第三方服务商身份），站长只需在服务市场
 *    订购本服务后跳转/扫码授权，平台代其完成 OAuth，无需手动复制 AppKey/Secret 等字符串。
 *  该模式为备用能力：需企业主体入驻 1688 服务市场/开放平台解决方案（如跨境ERP对接）并通过审核。
 */
@Injectable()
export class IsvService {
  constructor(private readonly prisma: PrismaService) {}

  async getConfig() {
    let cfg = await this.prisma.platformIsvConfig.findFirst();
    if (!cfg) cfg = await this.prisma.platformIsvConfig.create({ data: {} });
    return { ...cfg, appSecretEnc: undefined, hasAppSecret: Boolean(cfg.appSecretEnc) };
  }

  async setConfig(dto: IsvConfigDto) {
    const cur = await this.prisma.platformIsvConfig.findFirst();
    const data: Record<string, unknown> = {
      mode: dto.mode ?? cur?.mode ?? 'SELF_USE',
      enabled: dto.enabled ?? cur?.enabled ?? false,
      appKey: dto.appKey ?? cur?.appKey ?? null,
      serviceMarketUrl: dto.serviceMarketUrl ?? cur?.serviceMarketUrl ?? null,
      authorizeUrl: dto.authorizeUrl ?? cur?.authorizeUrl ?? null,
    };
    if (dto.appSecret) data.appSecretEnc = enc(dto.appSecret);
    if (data.enabled && data.mode === 'ISV' && !data.appKey) throw new BadRequestException('开启 ISV 模式需先配置平台 appKey');
    if (cur) await this.prisma.platformIsvConfig.update({ where: { id: cur.id }, data });
    else await this.prisma.platformIsvConfig.create({ data: data as never });
    return this.getConfig();
  }

  /** 给站长的授权指引：ISV 开启→服务市场订购+一键授权；否则→自用凭据手动配置。 */
  async authorizationGuide(tenantId: string) {
    const cfg = await this.prisma.platformIsvConfig.findFirst();
    const isvOn = Boolean(cfg?.enabled && cfg.mode === 'ISV');
    if (isvOn) {
      const base = cfg!.authorizeUrl ?? 'https://open.1688.com/oauth/authorize';
      const url = `${base}${base.includes('?') ? '&' : '?'}client_id=${encodeURIComponent(cfg!.appKey ?? '')}&state=${encodeURIComponent(tenantId)}&redirect_uri=${encodeURIComponent(process.env.ALIBABA_1688_REDIRECT_URI ?? '')}`;
      return {
        mode: 'ISV',
        steps: ['在 1688 服务市场订购本服务', '点击一键授权跳转/扫码', '平台自动完成 OAuth 并绑定账号'],
        authorizeUrl: url,
        serviceMarketUrl: cfg!.serviceMarketUrl ?? 'https://fuwu.1688.com',
        manualFillRequired: false,
      };
    }
    return {
      mode: 'SELF_USE',
      steps: ['在 1688 开放平台创建自用型应用', '获取 AppKey/AppSecret', '在控制台填写并发起 OAuth 授权'],
      authorizeUrl: null,
      serviceMarketUrl: null,
      manualFillRequired: true,
    };
  }

  /** 超管查看已解密凭据（仅内部运维，审计留痕由调用方负责）。 */
  async revealSecret() {
    const cfg = await this.prisma.platformIsvConfig.findFirst();
    if (!cfg?.appSecretEnc) throw new BadRequestException('未配置 ISV appSecret');
    return { appKey: cfg.appKey, appSecret: dec(cfg.appSecretEnc) };
  }
}