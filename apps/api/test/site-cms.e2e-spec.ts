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
const mailer = { isLive: () => false, send: async () => undefined };
const site = new SiteService(prisma as never, mailer as never);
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
  await prisma.siteMessage.deleteMany({ where: { page: { slug: { in: [`cms-${suffix}`, `cms2-${suffix}`, `cms3-${suffix}`, `privacy-${suffix}`, `terms-${suffix}`, `privacy-dup-${suffix}`] } } } });
  await prisma.sitePage.deleteMany({ where: { slug: { in: [`cms-${suffix}`, `cms2-${suffix}`, `cms3-${suffix}`, `privacy-${suffix}`, `terms-${suffix}`, `privacy-dup-${suffix}`] } } });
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

describe('在线留言与父子菜单', () => {
  it('留言页收留言入库；未配邮箱时 mailed=false 仍 received', async () => {
    const gb = await site.createPage({ slug: `cms3-${suffix}`, title: '在线留言', kind: 'GUESTBOOK', guestbookEmail: 'owner@test.local', published: true });
    ids.gbId = gb.id;
    const r = await site.createMessage(`cms3-${suffix}`, { name: '访客', contact: 'wx123', content: '想合作' });
    expect(r.received).toBe(true);
    expect(r.mailed).toBe(false); // mock isLive=false
    const rows = await site.listMessages(gb.id);
    expect(rows.length).toBe(1);
    expect(rows[0].contact).toBe('wx123');
    await site.updatePage(ids.pageId, { published: true });
    // 内容页（非留言页）不收留言
    await expect(site.createMessage(`cms-${suffix}`, { name: 'x', contact: 'y', content: 'z' })).rejects.toBeInstanceOf(NotFoundException);
  });
  it('拖拽排序与挂子菜单：reorder 写 parentId/navOrder，公开导航带父子', async () => {
    await site.reorder([
      { id: ids.gbId, parentId: ids.pageId, navOrder: 0 },
      { id: ids.pageId, parentId: null, navOrder: 0 },
    ]);
    const rows = await site.listPages();
    const gb = rows.find((r) => r.id === ids.gbId)!;
    expect(gb.parentId).toBe(ids.pageId);
    const pub = await site.publicSite();
    const navGb = pub.pages.find((p) => p.slug === `cms3-${suffix}`)!;
    expect(navGb.parentId).toBe(ids.pageId);
    // 防环：父挂到自己子下拒绝
    await expect(site.reorder([{ id: ids.pageId, parentId: ids.gbId, navOrder: 0 }])).rejects.toBeInstanceOf(BadRequestException);
    await site.reorder([{ id: ids.gbId, parentId: null, navOrder: 9 }]);
  });
});

describe('隐私政策/用户协议专用页', () => {
  it('发布后 publicSite.legalPages 识别两个专用类型', async () => {
    const privacy = await site.createPage({ slug: `privacy-${suffix}`, title: '隐私政策', kind: 'PRIVACY_POLICY', published: true });
    ids.privacyId = privacy.id;
    const terms = await site.createPage({ slug: `terms-${suffix}`, title: '用户协议', kind: 'USER_AGREEMENT', published: true });
    ids.termsId = terms.id;
    const pub = await site.publicSite();
    expect(pub.legalPages.PRIVACY_POLICY).toEqual({ slug: `privacy-${suffix}`, title: '隐私政策' });
    expect(pub.legalPages.USER_AGREEMENT).toEqual({ slug: `terms-${suffix}`, title: '用户协议' });
    // 专用页同样出现在公开导航里
    expect(pub.pages.some((p) => p.slug === `privacy-${suffix}`)).toBe(true);
  });
  it('同类型专用页全站唯一：重复创建拒绝', async () => {
    await expect(
      site.createPage({ slug: `privacy-dup-${suffix}`, title: '第二份隐私政策', kind: 'PRIVACY_POLICY' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('草稿态专用页不进入 legalPages；发布后恢复识别', async () => {
    await site.updatePage(ids.termsId, { published: false });
    let pub = await site.publicSite();
    expect(pub.legalPages.USER_AGREEMENT).toBeNull();
    await site.updatePage(ids.termsId, { published: true });
    pub = await site.publicSite();
    expect(pub.legalPages.USER_AGREEMENT?.slug).toBe(`terms-${suffix}`);
  });
  it('普通内容页更新为已存在的专用类型同样被拒绝', async () => {
    const plain = await site.createPage({ slug: `cms2-${suffix}`, title: '第二页', kind: 'CONTENT' });
    await expect(site.updatePage(plain.id, { kind: 'PRIVACY_POLICY' })).rejects.toBeInstanceOf(BadRequestException);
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