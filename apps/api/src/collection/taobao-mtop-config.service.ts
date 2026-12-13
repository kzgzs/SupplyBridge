// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { decryptCredential, encryptCredential } from '../common/credential-crypto';

export interface TaobaoMtopConfigDto {
  /** Cookie `_m_h5_tk` 明文部分（`_` 前），用于 mtop 签名 */
  token?: string;
  /** 完整 Cookie 头（`_m_h5_tk=...; cna=...`），用于价格/库存等需登录接口 */
  cookie?: string;
  enabled?: boolean;
}

/** 解密后的登录态（供 collection 采集时注入 TaobaoMtopConnector）。 */
export interface ResolvedTaobaoMtopCredential {
  token?: string;
  cookie?: string;
}

@Injectable()
export class TaobaoMtopConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async getConfig(tenantId: string) {
    const cfg = await this.prisma.taobaoMtopConfig.findUnique({ where: { tenantId } });
    if (!cfg) return { configured: false, hasToken: false, hasCookie: false, enabled: true };
    return {
      configured: true,
      hasToken: Boolean(cfg.tokenEnc),
      hasCookie: Boolean(cfg.cookieEnc),
      enabled: cfg.enabled,
    };
  }

  async saveConfig(tenantId: string, dto: TaobaoMtopConfigDto, actorId: string) {
    const existing = await this.prisma.taobaoMtopConfig.findUnique({ where: { tenantId } });
    let tokenEnc = existing?.tokenEnc ?? null;
    let cookieEnc = existing?.cookieEnc ?? null;
    if (dto.token && dto.token.trim()) tokenEnc = encryptCredential(dto.token.trim());
    if (dto.cookie && dto.cookie.trim()) cookieEnc = encryptCredential(dto.cookie.trim());
    if (!tokenEnc && !cookieEnc) {
      throw new BadRequestException('请至少填写 Cookie 或 token（_m_h5_tk）');
    }
    const row = await this.prisma.taobaoMtopConfig.upsert({
      where: { tenantId },
      update: { tokenEnc, cookieEnc, enabled: dto.enabled ?? existing?.enabled ?? true },
      create: { tenantId, tokenEnc, cookieEnc, enabled: dto.enabled ?? true },
    });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'collection.taobao.config', resourceType: 'taobao_mtop_config', targetId: row.id },
    });
    return {
      configured: true,
      hasToken: Boolean(row.tokenEnc),
      hasCookie: Boolean(row.cookieEnc),
      enabled: row.enabled,
    };
  }

  /** 读取并解密登录态；未配置或停用时返回 undefined，调用方据此决定是否走游客态。 */
  async resolveCredential(tenantId: string): Promise<ResolvedTaobaoMtopCredential | undefined> {
    const cfg = await this.prisma.taobaoMtopConfig.findUnique({ where: { tenantId } });
    if (!cfg || !cfg.enabled) return undefined;
    if (!cfg.tokenEnc && !cfg.cookieEnc) return undefined;
    const out: ResolvedTaobaoMtopCredential = {};
    if (cfg.tokenEnc) out.token = decryptCredential(cfg.tokenEnc);
    if (cfg.cookieEnc) out.cookie = decryptCredential(cfg.cookieEnc);
    return out;
  }
}
