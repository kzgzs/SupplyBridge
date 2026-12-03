// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { PasswordService } from '../auth/password.service';
import type { CreateTenantDto, UpdatePlatformSettingsDto } from './dto/platform.dto';

/** 平台级设置与运营（仅 PLATFORM_ADMIN）：
 *  - 注册开关（默认关闭，防滥注册；关闭时登录需图形验证码，租户由超管创建）
 *  - SEO（站点标题/关键词/描述，前端运行时注入 meta）
 *  - 一键清空应用缓存（仅 cache:* / sb:cache:* 命名空间；绝不触碰登录态、限流、OAuth state、BullMQ 队列） */
@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly passwords: PasswordService,
  ) {}

  private readonly CACHE_PREFIXES = ['cache:*', 'sb:cache:*'];

  async getSettings() {
    let row = await this.prisma.platformSetting.findFirst();
    if (!row) row = await this.prisma.platformSetting.create({ data: {} });
    return row;
  }

  /** 公开设置：登录页与 SEO 注入使用，不含任何敏感信息。 */
  async publicSettings() {
    const s = await this.getSettings();
    return {
      registrationEnabled: s.registrationEnabled,
      seoTitle: s.seoTitle,
      seoKeywords: s.seoKeywords,
      seoDescription: s.seoDescription,
    };
  }

  async updateSettings(dto: UpdatePlatformSettingsDto, actorId: string) {
    const cur = await this.getSettings();
    const row = await this.prisma.platformSetting.update({
      where: { id: cur.id },
      data: {
        registrationEnabled: dto.registrationEnabled ?? cur.registrationEnabled,
        seoTitle: dto.seoTitle ?? cur.seoTitle,
        seoKeywords: dto.seoKeywords ?? cur.seoKeywords,
        seoDescription: dto.seoDescription ?? cur.seoDescription,
      },
    });
    await this.prisma.auditLog.create({
      data: { actorId, action: 'platform.settings.update', resourceType: 'platform_settings', targetId: row.id, metadata: { registrationEnabled: row.registrationEnabled } },
    });
    return row;
  }

  /** 超管创建租户及其管理员账号（注册关闭时的唯一开户通道）。 */
  async createTenant(dto: CreateTenantDto, actorId: string) {
    const email = dto.adminEmail.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new BadRequestException('该邮箱已存在用户，不能重复开户');
    const passwordHash = await this.passwords.hash(dto.adminPassword);
    const result = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({ data: { name: dto.tenantName, status: 'ACTIVE' } });
      const user = await tx.user.create({
        data: { email, passwordHash, name: dto.adminName ?? null, status: 'ACTIVE' },
      });
      await tx.tenantMember.create({
        data: { tenantId: tenant.id, userId: user.id, role: 'MERCHANT_ADMIN', status: 'ACTIVE' },
      });
      await tx.auditLog.create({
        data: { tenantId: tenant.id, actorId, action: 'platform.tenant.create', resourceType: 'tenant', targetId: tenant.id, metadata: { adminEmail: email } },
      });
      return { tenant, user };
    });
    return {
      tenant: { id: result.tenant.id, name: result.tenant.name, status: result.tenant.status, createdAt: result.tenant.createdAt },
      admin: { id: result.user.id, email: result.user.email, name: result.user.name },
    };
  }

  async listTenants() {
    const tenants = await this.prisma.tenant.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        _count: { select: { members: true } },
        members: { where: { role: 'MERCHANT_ADMIN' }, select: { user: { select: { email: true } } }, take: 3 },
      },
    });
    return tenants.map((t) => ({
      id: t.id,
      name: t.name,
      status: t.status,
      createdAt: t.createdAt,
      memberCount: t._count.members,
      adminEmails: t.members.map((m) => m.user.email),
    }));
  }

  /** 一键清空应用缓存：SCAN 只匹配缓存命名空间，逐批删除；返回删除数量。 */
  async clearCache(actorId: string): Promise<{ deleted: number }> {
    let deleted = 0;
    for (const pattern of this.CACHE_PREFIXES) {
      const keys: string[] = [];
      for await (const batch of this.redis.client.scanStream({ match: pattern, count: 200 })) {
        keys.push(...(batch as string[]));
      }
      for (let i = 0; i < keys.length; i += 200) {
        deleted += await this.redis.client.del(...keys.slice(i, i + 200));
      }
    }
    await this.prisma.auditLog.create({
      data: { actorId, action: 'platform.cache.clear', resourceType: 'redis_cache', metadata: { deleted } },
    });
    return { deleted };
  }
}