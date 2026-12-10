// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// 官网 CMS e2e：公开站点数据、页面发布门禁、富文本清洗、导航排序、租户纯数字ID。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { SiteService, sanitizeHtml } from '../src/site/site.service';
import { PlatformService } from '../src/platform/platform.service';
import { PasswordService } from '../src/auth/password.service';

const prisma = new PrismaClient();
const suffix = `${Date.now()}-${randomBytes(2).toString('hex')}`;
const site = new SiteService(prisma as never);
const platform = new PlatformService(prisma as never, { client: {} } as never, new PasswordService(), { sendMail: async () => undefined } as never);
const ids: Record<string, string> = {};

beforeAll(async () => {
  const actor = await prisma.user.create({ data: { email: `site-actor-${suffix}@test.local`, passwordHash: 'x', status: 'ACTIVE' } });
  ids.actorId = actor.id;
  const created = await platform.createTenant(
    { tenantName: `CMS租户${suffix}`, adminEmail: `cms-${suffix}@test.local`, adminPassword: 'Passw0rd!2345' },
    ids.actorId,
  );
  ids.tenantId = created.tenant.id;
  ids.userId = created.admin.id;
});

afterAll(async () => {
  await prisma.sitePage.deleteMany({ where: { slug: { in: [`cms-${suffix}`, `cms2-${suffix}`] } } });
  await prisma.tenant.deleteMany({ where: { id: ids.tenantId } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.userId, ids.actorId] } } });
  await prisma.$disconnect();
});

describe('官网公开数据', () => {
  it('publicSite 含站点信息/导航/套餐', async () => {
    const data = await site.publicSite();
    expect(typeof data.siteTitle).toBe('string');
    expect(typeof data.registrationEnabled).toBe('boolean');
    expect(Array.isArray(data.pages)).toBe(true);
    expect(data.plans.length).toBeGreaterThan(0);
    expect(typeof data.plans[0].priceMonthly).toBe('number');
  });
});

describe('CMS 页面生命周期', () => {
  it('草稿不对外可见', async () => {
    const page = await site.createPage({ slug: `cms-${suffix}`, title: '验收页面', navLabel: '验收', navOrder: 5, contentHtml: '<p>hello</p>' });
    ids.pageId = page.id;
    expect(page.published).toBe(false);
    await expect(site.publicPage(`cms-${suffix}`)).rejects.toBeInstanceOf(NotFoundException);
    const pub = await site.publicSite();
    expect(pub.pages.some((p) => p.slug === `cms-${suffix}`)).toBe(false);
  });
  it('发布后对外可见且内容清洗', async () => {
    await site.updatePage(ids.pageId, {
      published: true,
      contentHtml: '<h2>标题</h2><script>alert(1)</script><p onclick="evil()">正文</p><a href="javascript:alert(2)">x</a>',
    });
    const pub = await site.publicPage(`cms-${suffix}`);
    expect(pub.contentHtml).toContain('<h2>标题</h2>');
    expect(pub.contentHtml).not.toContain('<script');
    expect(pub.contentHtml).not.toContain('onclick');
    expect(pub.contentHtml).not.toContain('javascript:');
    const list = await site.publicSite();
    expect(list.pages.some((p) => p.slug === `cms-${suffix}`)).toBe(true);
  });
  it('导航排序与改名', async () => {
    const second = await site.createPage({ slug: `cms2-${suffix}`, title: '第二页', navOrder: 1, published: true });
    ids.page2Id = second.id;
    const list = await site.publicSite();
    const slugs = list.pages.map((p) => p.slug);
    expect(slugs.indexOf(`cms2-${suffix}`)).toBeLessThan(slugs.indexOf(`cms-${suffix}`));
    await site.updatePage(ids.pageId, { navLabel: '改名了' });
    const row = (await site.listPages()).find((p) => p.id === ids.pageId);
    expect(row!.navLabel).toBe('改名了');
  });
  it('slug 重复拒绝', async () => {
    await expect(site.createPage({ slug: `cms-${suffix}`, title: '重复页' })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('下线与删除', async () => {
    await site.updatePage(ids.pageId, { published: false });
    await expect(site.publicPage(`cms-${suffix}`)).rejects.toBeInstanceOf(NotFoundException);
    await site.deletePage(ids.page2Id);
    await expect(site.publicPage(`cms2-${suffix}`)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('富文本清洗函数', () => {
  it('去脚本/事件/js协议', () => {
    const out = sanitizeHtml('<p style-x="1" onmouseover="a()">a</p><iframe src="x"></iframe><img src="data:text/html,x">');
    expect(out).not.toContain('onmouseover');
    expect(out).not.toContain('<iframe');
    expect(out).not.toContain('data:text/html');
  });
});

describe('租户纯数字ID', () => {
  it('自增唯一且列表返回', async () => {
    const t = await prisma.tenant.findUnique({ where: { id: ids.tenantId } });
    expect(Number.isInteger(t!.tenantNo)).toBe(true);
    expect(t!.tenantNo).toBeGreaterThan(0);
    const other = await prisma.tenant.create({ data: { name: `数字ID对照${suffix}` } });
    expect(other.tenantNo).not.toBe(t!.tenantNo);
    await prisma.tenant.delete({ where: { id: other.id } });
    const list = await platform.listTenants();
    expect(list.find((r) => r.id === ids.tenantId)!.tenantNo).toBe(t!.tenantNo);
  });
});