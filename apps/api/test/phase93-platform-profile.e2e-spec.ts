// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 第九十三阶段 e2e：平台注册开关、图形验证码登录、超管创建租户、SEO 设置、
// 一键清空缓存（只清缓存命名空间）、租户资料与邮箱验证（离线模式）。实库+实 Redis（dev）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { RedisService } from '../src/redis/redis.service';
import { PasswordService } from '../src/auth/password.service';
import { TokenService } from '../src/auth/token.service';
import { LoginRateLimiterService } from '../src/auth/login-rate-limiter.service';
import { CaptchaService } from '../src/auth/captcha.service';
import { AuthService } from '../src/auth/auth.service';
import { ProfileService } from '../src/auth/profile.service';
import { MailerService } from '../src/auth/mailer.service';
import { PlatformService } from '../src/platform/platform.service';
import { BillingService } from '../src/billing/billing.service';
import { SiteService } from '../src/site/site.service';

const prisma = new PrismaClient();
const redis = new RedisService();
const passwords = new PasswordService();
const tokens = new TokenService(new JwtService({ secret: process.env.JWT_SECRET, signOptions: { algorithm: 'HS256' } }), redis);
const limiter = new LoginRateLimiterService(redis);
const captcha = new CaptchaService(redis);
const auth = new AuthService(prisma, passwords, tokens, limiter, captcha);
const mailer = new MailerService();
const profile = new ProfileService(prisma, redis, mailer);
const platform = new PlatformService(prisma, redis, passwords, mailer);
const billing = new BillingService(prisma, passwords);
const site = new SiteService(prisma, mailer);

const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const createdUserIds: string[] = [];
const createdTenantIds: string[] = [];
const createdPlanCodes: string[] = [];
const createdPageSlugs: string[] = [];
const issuedRefreshTokens: string[] = [];
let ipSeq = 0;
const freshIp = () => `10.93.0.${++ipSeq}`;

async function setRegistration(enabled: boolean) {
  const cur = await platform.getSettings();
  await prisma.platformSetting.update({ where: { id: cur.id }, data: { registrationEnabled: enabled } });
}

async function captchaPair() {
  const { captchaId } = await captcha.issue();
  const code = await redis.client.get(`captcha:${captchaId}`);
  return { captchaId, captchaCode: code! };
}

beforeAll(async () => {
  delete process.env.SMTP_HOST; // 邮箱验证走离线模式
  // 根 .env 未必含凭据加密密钥（本地容器经 docker env 注入）；测试自备 32 字节密钥
  process.env.OAUTH_CREDENTIALS_KEY ??= Buffer.alloc(32, 7).toString('base64');
  const actor = await prisma.user.create({
    data: { email: `p93-actor-${suffix}@demo.test`, name: '平台管理员', status: 'ACTIVE', passwordHash: await passwords.hash('ActorPass12345') },
  });
  createdUserIds.push(actor.id);
  await setRegistration(false);
});

afterAll(async () => {
  for (const t of issuedRefreshTokens) await tokens.revokeRefresh(t);
  await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
  await prisma.subscriptionPlan.deleteMany({ where: { code: { in: createdPlanCodes } } });
  await prisma.sitePage.deleteMany({ where: { slug: { in: createdPageSlugs } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.platformSetting.deleteMany({});
  await redis.client.del('cache:p93-test', 'sb:cache:p93-test', 'auth:p93-keep');
  for (const uid of createdUserIds) {
    await redis.client.del(`profile:emailcode:${uid}`, `profile:emailcode:cooldown:${uid}`);
  }
  await redis.onModuleDestroy();
  await prisma.$disconnect();
});

describe('平台设置与注册开关', () => {
  it('默认注册关闭；publicSettings 只暴露公开字段', async () => {
    const pub = await platform.publicSettings();
    expect(pub.registrationEnabled).toBe(false);
    expect(Object.keys(pub).sort()).toEqual(['registrationEnabled', 'seoDescription', 'seoKeywords', 'seoTitle']);
  });

  it('超管更新 SEO 与注册开关并留审计', async () => {
    await platform.updateSettings(
      { seoTitle: 'SupplyBridge 测试站', seoKeywords: '供应链,推单', seoDescription: '测试描述', registrationEnabled: false },
      createdUserIds[0],
    );
    const pub = await platform.publicSettings();
    expect(pub.seoTitle).toBe('SupplyBridge 测试站');
    expect(pub.seoKeywords).toBe('供应链,推单');
    const audit = await prisma.auditLog.findFirst({ where: { actorId: createdUserIds[0], action: 'platform.settings.update' } });
    expect(audit).toBeTruthy();
  });

  it('注册关闭时自助注册被拒绝', async () => {
    await setRegistration(false);
    await expect(
      auth.register({ email: `p93-reg-${suffix}@demo.test`, password: 'Register12345', tenantName: '自助租户' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('注册打开时自助注册恢复可用', async () => {
    await setRegistration(true);
    const r = await auth.register({ email: `p93-reg-${suffix}@demo.test`, password: 'Register12345', tenantName: '自助租户' });
    createdUserIds.push(r.user.id);
    createdTenantIds.push(r.user.activeMembership.tenantId);
    issuedRefreshTokens.push(r.refreshToken);
    expect(r.user.activeMembership.role).toBe('MERCHANT_ADMIN');
    await setRegistration(false);
  });
});

describe('图形验证码登录（注册关闭时）', () => {
  const email = `p93-login-${suffix}@demo.test`;
  const password = 'LoginPass12345';
  let tenantId = '';

  beforeAll(async () => {
    const r = await platform.createTenant({ tenantName: `登录租户-${suffix}`, adminEmail: email, adminPassword: password }, createdUserIds[0]);
    createdTenantIds.push(r.tenant.id);
    createdUserIds.push(r.admin.id);
    tenantId = r.tenant.id;
  });

  it('缺验证码直接拒绝', async () => {
    await expect(auth.login({ email, password }, freshIp())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('错误验证码拒绝且一次性作废', async () => {
    const { captchaId } = await captcha.issue();
    await expect(auth.login({ email, password, captchaId, captchaCode: 'zzzz' }, freshIp())).rejects.toThrow('验证码错误');
    // 同一验证码已被作废，即使补对也失败
    await expect(auth.login({ email, password, captchaId, captchaCode: 'zzzz' }, freshIp())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('正确验证码（不区分大小写）登录成功', async () => {
    const pair = await captchaPair();
    const r = await auth.login({ email, password, captchaId: pair.captchaId, captchaCode: pair.captchaCode.toUpperCase() }, freshIp());
    issuedRefreshTokens.push(r.refreshToken);
    expect(r.user.activeMembership.tenantId).toBe(tenantId);
    expect(r.accessToken).toBeTruthy();
  });

  it('注册打开时无需验证码', async () => {
    await setRegistration(true);
    const r = await auth.login({ email, password }, freshIp());
    issuedRefreshTokens.push(r.refreshToken);
    expect(r.accessToken).toBeTruthy();
    await setRegistration(false);
  });
});

describe('超管创建租户', () => {
  it('创建租户+管理员并出现在租户列表', async () => {
    const r = await platform.createTenant(
      { tenantName: `超管开户-${suffix}`, adminEmail: `p93-created-${suffix}@demo.test`, adminPassword: 'CreatedPass123', adminName: '开户管理员' },
      createdUserIds[0],
    );
    createdTenantIds.push(r.tenant.id);
    createdUserIds.push(r.admin.id);
    expect(r.tenant.status).toBe('ACTIVE');
    const list = await platform.listTenants();
    const row = list.find((t) => t.id === r.tenant.id);
    expect(row?.adminEmails).toContain(`p93-created-${suffix}@demo.test`);
    expect(row?.memberCount).toBe(1);
  });

  it('重复邮箱拒绝开户', async () => {
    await expect(
      platform.createTenant({ tenantName: '重复', adminEmail: `p93-created-${suffix}@demo.test`, adminPassword: 'CreatedPass123' }, createdUserIds[0]),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('一键清空缓存', () => {
  it('只清缓存命名空间，登录态等其它键不受影响', async () => {
    await redis.client.set('cache:p93-test', '1', 'EX', 300);
    await redis.client.set('sb:cache:p93-test', '1', 'EX', 300);
    await redis.client.set('auth:p93-keep', '1', 'EX', 300);
    const r = await platform.clearCache(createdUserIds[0]);
    expect(r.deleted).toBeGreaterThanOrEqual(2);
    expect(await redis.client.exists('cache:p93-test')).toBe(0);
    expect(await redis.client.exists('sb:cache:p93-test')).toBe(0);
    expect(await redis.client.exists('auth:p93-keep')).toBe(1);
  });
});

describe('租户资料与邮箱验证', () => {
  const uid = () => createdUserIds[0];

  it('保存真实姓名/微信/支付宝/手机号', async () => {
    const r = await profile.update(uid(), { realName: '张三', wechatId: 'wx_test', alipayAccount: 'pay@demo.test', phone: '13800000000', name: '昵称' });
    expect(r.realName).toBe('张三');
    expect(r.wechatId).toBe('wx_test');
    expect(r.alipayAccount).toBe('pay@demo.test');
    expect(r.phone).toBe('13800000000');
    expect(r.phoneVerifiedAt).toBeNull();
    expect(r.phoneVerificationAvailable).toBe(false);
  });

  it('离线模式发码：返回 6 位验证码；60 秒内重发被拒', async () => {
    const r = await profile.sendEmailCode(uid());
    expect(r.delivered).toBe(false);
    expect(r.offlineCode).toMatch(/^\d{6}$/);
    await expect(profile.sendEmailCode(uid())).rejects.toThrow('60 秒');
  });

  it('错误验证码拒绝；正确验证码完成验证；已验证禁止再发码', async () => {
    await expect(profile.verifyEmail(uid(), '000000')).rejects.toBeInstanceOf(BadRequestException);
    const code = await redis.client.get(`profile:emailcode:${uid()}`);
    const r = await profile.verifyEmail(uid(), code!);
    expect(r.emailVerifiedAt).toBeTruthy();
    await expect(profile.sendEmailCode(uid())).rejects.toThrow('已验证');
  });
});

describe('系统邮箱（后台 SMTP 配置）', () => {
  let smtpUserId = '';

  beforeAll(async () => {
    const u = await prisma.user.create({
      data: { email: `p93-smtp-${suffix}@demo.test`, status: 'ACTIVE', passwordHash: 'x' },
    });
    smtpUserId = u.id;
    createdUserIds.push(u.id);
  });

  it('保存 SMTP：密码加密存储、接口不回显明文、公开设置不泄露', async () => {
    await platform.updateSettings(
      { smtpHost: 'smtp.invalid.example', smtpPort: 465, smtpUser: 'noreply@example.com', smtpPass: 'FakeAuthCode123', smtpFrom: 'noreply@example.com' },
      createdUserIds[0],
    );
    const s = await platform.getSettings();
    expect(s.smtpHost).toBe('smtp.invalid.example');
    expect(s.hasSmtpPass).toBe(true);
    expect((s as Record<string, unknown>).smtpPassEnc).toBeUndefined();
    const pub = await platform.publicSettings();
    expect(Object.keys(pub).some((k) => k.toLowerCase().includes('smtp'))).toBe(false);
    const raw = await prisma.platformSetting.findFirst();
    expect(raw!.smtpPassEnc).toBeTruthy();
    expect(raw!.smtpPassEnc).not.toContain('FakeAuthCode123');
  });

  it('DB 配置优先：发码走真实发送路径（假主机发送失败如实报错，而非离线返回码）', async () => {
    await expect(profile.sendEmailCode(smtpUserId)).rejects.toThrow('邮件发送失败');
  });

  it('清除 host 后回退离线模式；未配置时测试邮件被拒', async () => {
    await platform.updateSettings({ smtpHost: '' }, createdUserIds[0]);
    const r = await profile.sendEmailCode(smtpUserId);
    expect(r.delivered).toBe(false);
    expect(r.offlineCode).toMatch(/^\d{6}$/);
    delete process.env.SMTP_HOST;
    await expect(platform.testSmtp(createdUserIds[0])).rejects.toThrow('未配置系统邮箱');
  });
});

describe('v1.6.0：租户编辑 / 套餐改码 / 页脚页', () => {
  it('超管编辑租户名称与备注并留审计；过短名称拒绝', async () => {
    const tid = createdTenantIds[createdTenantIds.length - 1];
    const r = await platform.updateTenant(tid, { name: `改名租户-${suffix}`, adminNote: '内部备注' }, createdUserIds[0]);
    expect(r.name).toBe(`改名租户-${suffix}`);
    expect(r.adminNote).toBe('内部备注');
    const audit = await prisma.auditLog.findFirst({ where: { actorId: createdUserIds[0], action: 'platform.tenant.update', targetId: tid } });
    expect(audit).toBeTruthy();
    await expect(platform.updateTenant(tid, { name: 'x' }, createdUserIds[0])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('套餐代码可修改；改成已存在代码被拒', async () => {
    const hex = randomBytes(2).toString('hex').toUpperCase();
    const a = `T93A${hex}`;
    const b = `T93B${hex}`;
    const c = `T93C${hex}`;
    createdPlanCodes.push(a, b, c);
    await billing.createPlan({ code: a, name: '改码甲', maxStores: 1, maxMonthlyOrders: 10, priceMonthly: 0, currency: 'CNY', features: [], isActive: true });
    await billing.createPlan({ code: c, name: '占位丙', maxStores: 1, maxMonthlyOrders: 10, priceMonthly: 0, currency: 'CNY', features: [], isActive: true });
    const r = await billing.updatePlan(a, { code: b, name: '改码乙' });
    expect(r.code).toBe(b);
    expect(r.name).toBe('改码乙');
    await expect(billing.updatePlan(b, { code: c })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('页脚类型页面：公开接口返回 footerHtml 且不出现在导航列表', async () => {
    const slug = `p93-foot-${randomBytes(2).toString('hex')}`;
    createdPageSlugs.push(slug);
    await site.createPage({ slug, title: '页脚', navLabel: '页脚', kind: 'FOOTER', contentHtml: '<p>自定义页脚内容</p>', published: true });
    const pub = await site.publicSite();
    expect(pub.footerHtml).toContain('自定义页脚内容');
    expect(pub.pages.some((p) => p.slug === slug)).toBe(false);
  });
});