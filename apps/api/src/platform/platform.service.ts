// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { PasswordService } from '../auth/password.service';
import { MailerService } from '../auth/mailer.service';
import { encryptCredential } from '../common/credential-crypto';
import { resolveSmtpConfig } from '../common/smtp-config';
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
    private readonly mailer: MailerService,
  ) {}

  private readonly CACHE_PREFIXES = ['cache:*', 'sb:cache:*'];

  private async rawSettings() {
    let row = await this.prisma.platformSetting.findFirst();
    if (!row) row = await this.prisma.platformSetting.create({ data: {} });
    return row;
  }

  async getSettings() {
    const row = await this.rawSettings();
    return { ...row, smtpPassEnc: undefined, hasSmtpPass: Boolean(row.smtpPassEnc) };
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
    const cur = await this.rawSettings();
    const data: Record<string, unknown> = {
      registrationEnabled: dto.registrationEnabled ?? cur.registrationEnabled,
      seoTitle: dto.seoTitle ?? cur.seoTitle,
      seoKeywords: dto.seoKeywords ?? cur.seoKeywords,
      seoDescription: dto.seoDescription ?? cur.seoDescription,
      smtpHost: dto.smtpHost !== undefined ? (dto.smtpHost || null) : cur.smtpHost,
      smtpPort: dto.smtpPort ?? cur.smtpPort,
      smtpUser: dto.smtpUser !== undefined ? (dto.smtpUser || null) : cur.smtpUser,
      smtpFrom: dto.smtpFrom !== undefined ? (dto.smtpFrom || null) : cur.smtpFrom,
    };
    // 密码：不传=保持；非空=替换（加密存储）；空串=保持（前端约定留空不修改）
    if (dto.smtpPass) data.smtpPassEnc = encryptCredential(dto.smtpPass);
    const row = await this.prisma.platformSetting.update({ where: { id: cur.id }, data });
    await this.prisma.auditLog.create({
      data: { actorId, action: 'platform.settings.update', resourceType: 'platform_settings', targetId: row.id, metadata: { registrationEnabled: row.registrationEnabled, smtpHost: row.smtpHost } },
    });
    return this.getSettings();
  }

  /** 系统邮箱配置自检：向当前超管邮箱发一封测试邮件。 */
  async testSmtp(actorId: string) {
    const cfg = await resolveSmtpConfig(this.prisma);
    if (!this.mailer.isLive(cfg)) throw new BadRequestException('未配置系统邮箱 SMTP（后台或 .env 均未配置）');
    const actor = await this.prisma.user.findUniqueOrThrow({ where: { id: actorId } });
    await this.mailer.send(actor.email, 'SupplyBridge 系统邮箱测试', '这是一封测试邮件，收到说明系统邮箱 SMTP 配置正确。', cfg);
    await this.prisma.auditLog.create({
      data: { actorId, action: 'platform.smtp.test', resourceType: 'platform_settings', metadata: { to: actor.email } },
    });
    return { sent: true, to: actor.email };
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
        subscription: { include: { plan: true } },
      },
    });
    return tenants.map((t) => ({
      id: t.id,
      tenantNo: t.tenantNo,
      name: t.name,
      status: t.status,
      adminNote: t.adminNote ?? '',
      createdAt: t.createdAt,
      memberCount: t._count.members,
      adminEmails: t.members.map((m) => m.user.email),
      subscription: t.subscription
        ? {
            planCode: t.subscription.plan.code,
            planName: t.subscription.plan.name,
            status: t.subscription.status,
            currentPeriodEnd: t.subscription.currentPeriodEnd,
            maxStores: t.subscription.plan.maxStores,
            maxMonthlyOrders: t.subscription.plan.maxMonthlyOrders,
            priceMonthly: Number(t.subscription.plan.priceMonthly),
            currency: t.subscription.plan.currency,
          }
        : null,
    }));
  }

  /** 停用/启用租户（同步订阅状态；停用后登录与推单均被拦截）。 */
  async updateTenantStatus(tenantId: string, status: 'ACTIVE' | 'SUSPENDED', actorId: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, include: { members: true } });
    if (!tenant) throw new BadRequestException('租户不存在');
    if (status === 'SUSPENDED' && tenant.members.some((m) => m.role === 'PLATFORM_ADMIN')) {
      throw new BadRequestException('该租户含平台超管，不能停用');
    }
    const updated = await this.prisma.tenant.update({ where: { id: tenantId }, data: { status } });
    const sub = await this.prisma.tenantSubscription.findUnique({ where: { tenantId } });
    if (sub) {
      await this.prisma.tenantSubscription.update({
        where: { tenantId },
        data: { status: status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE' },
      });
    }
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'platform.tenant.status', resourceType: 'tenant', targetId: tenantId, metadata: { status } },
    });
    return { id: updated.id, status: updated.status };
  }

  /** 超管内部备注（租户不可见）。 */
  async updateTenantNote(tenantId: string, note: string, actorId: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new BadRequestException('租户不存在');
    const updated = await this.prisma.tenant.update({ where: { id: tenantId }, data: { adminNote: note || null } });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'platform.tenant.note', resourceType: 'tenant', targetId: tenantId },
    });
    return { id: updated.id, adminNote: updated.adminNote ?? '' };
  }

  /** 超管编辑租户基本信息（名称/内部备注） */
  async updateTenant(tenantId: string, dto: { name?: string; adminNote?: string }, actorId: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new BadRequestException('租户不存在');
    const name = dto.name !== undefined ? dto.name.trim() : tenant.name;
    if (name.length < 2) throw new BadRequestException('租户名称至少 2 个字');
    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { name, ...(dto.adminNote !== undefined ? { adminNote: dto.adminNote || null } : {}) },
    });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'platform.tenant.update', resourceType: 'tenant', targetId: tenantId },
    });
    return { id: updated.id, name: updated.name, adminNote: updated.adminNote ?? '' };
  }

  /** 增减服务期限（天）。无订阅时按 planCode（默认 FREE）新开一个周期。 */
  async adjustServicePeriod(tenantId: string, days: number, planCode: string | undefined, actorId: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new BadRequestException('租户不存在');
    if (!days) throw new BadRequestException('天数不能为 0');
    const DAY_MS = 24 * 60 * 60 * 1000;
    let sub = await this.prisma.tenantSubscription.findUnique({ where: { tenantId }, include: { plan: true } });
    if (!sub) {
      const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code: planCode || 'FREE' } });
      if (!plan) throw new BadRequestException('套餐不存在，请先在订阅计费页初始化套餐');
      const now = new Date();
      const end = new Date(now.getTime() + Math.max(days, 1) * DAY_MS);
      sub = await this.prisma.tenantSubscription.create({
        data: { tenantId, planId: plan.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: end },
        include: { plan: true },
      });
    } else {
      const end = new Date(sub.currentPeriodEnd.getTime() + days * DAY_MS);
      const stillValid = end.getTime() > Date.now();
      sub = await this.prisma.tenantSubscription.update({
        where: { tenantId },
        data: { currentPeriodEnd: end, status: stillValid ? 'ACTIVE' : 'PAST_DUE', trialEndsAt: null },
        include: { plan: true },
      });
    }
    await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { status: sub.currentPeriodEnd.getTime() > Date.now() ? 'ACTIVE' : 'PAST_DUE', planId: sub.planId },
    });
    await this.prisma.auditLog.create({
      data: { tenantId, actorId, action: 'platform.tenant.service-period', resourceType: 'tenant', targetId: tenantId, metadata: { days, currentPeriodEnd: sub.currentPeriodEnd } },
    });
    return { id: tenantId, planCode: sub.plan.code, currentPeriodEnd: sub.currentPeriodEnd, status: sub.status };
  }

  /** 删除租户（级联清理业务数据；含超管的租户禁止删除）。 */
  async deleteTenant(tenantId: string, actorId: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, include: { members: true } });
    if (!tenant) throw new BadRequestException('租户不存在');
    if (tenant.members.some((m) => m.role === 'PLATFORM_ADMIN')) {
      throw new BadRequestException('该租户含平台超管，不能删除');
    }
    await this.prisma.auditLog.create({
      data: { actorId, action: 'platform.tenant.delete', resourceType: 'tenant', targetId: tenantId, metadata: { name: tenant.name } },
    });
    await this.prisma.tenant.delete({ where: { id: tenantId } });
    return { deleted: true, id: tenantId };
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