// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailerService } from '../auth/mailer.service';
import { resolveSmtpConfig } from '../common/smtp-config';
import type { CreateSitePageDto, UpdateSitePageDto } from './dto/site-page.dto';

/** 富文本入库前清洗：去脚本/iframe/事件属性/js 协议，防存储型 XSS。 */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<\s*(script|iframe|object|embed|form|style|link|meta)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|form|style|link|meta)[^>]*\/?\s*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(javascript|vbscript|data):[^"']*\2/gi, '$1=$2#$2')
    .slice(0, 200000);
}

/** 受支持的页面类型。 */
export const PAGE_KINDS = ['CONTENT', 'GUESTBOOK', 'FOOTER', 'PRIVACY_POLICY', 'USER_AGREEMENT'] as const;
/** 法务专用页：每类全站唯一，发布后被注册/付款流程识别为必勾协议。 */
export const LEGAL_KINDS = ['PRIVACY_POLICY', 'USER_AGREEMENT'] as const;
type LegalKind = (typeof LEGAL_KINDS)[number];

function normalizeKind(kind?: string): string {
  return (PAGE_KINDS as readonly string[]).includes(kind ?? '') ? kind! : 'CONTENT';
}

@Injectable()
export class SiteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
  ) {}

  /** 官网首页一次性数据：站点信息 + 已发布导航(含父子) + 公开套餐价格 */
  async publicSite() {
    const setting = await this.prisma.platformSetting.findFirst();
    const pages = await this.prisma.sitePage.findMany({
      where: { published: true },
      orderBy: [{ navOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, slug: true, title: true, navLabel: true, navOrder: true, kind: true, parentId: true },
    });
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { priceMonthly: 'asc' },
    });
    const footer = await this.prisma.sitePage.findFirst({
      where: { published: true, kind: 'FOOTER' },
      orderBy: { navOrder: 'asc' },
    });
    const visiblePages = pages.filter((p) => p.kind !== 'FOOTER');
    // 法务专用页（已发布）：注册/付款表单据此渲染必勾协议，缺哪个类型就不出对应勾选项
    const legalPages: Record<LegalKind, { slug: string; title: string } | null> = {
      PRIVACY_POLICY: null,
      USER_AGREEMENT: null,
    };
    for (const p of visiblePages) {
      if ((LEGAL_KINDS as readonly string[]).includes(p.kind) && !legalPages[p.kind as LegalKind]) {
        legalPages[p.kind as LegalKind] = { slug: p.slug, title: p.title };
      }
    }
    return {
      footerHtml: footer ? sanitizeHtml(footer.contentHtml) : '',
      siteTitle: setting?.seoTitle || 'SupplyBridge 供应链自动推单平台',
      siteDescription:
        setting?.seoDescription || '商城订单自动推单到 1688 / 自定义供应链，库存同步、物流回传、利润报表一站式搞定。',
      registrationEnabled: setting?.registrationEnabled ?? false,
      pages: visiblePages,
      legalPages,
      plans: plans.map((p) => ({
        code: p.code,
        name: p.name,
        priceMonthly: Number(p.priceMonthly),
        currency: p.currency,
        maxStores: p.maxStores,
        maxMonthlyOrders: p.maxMonthlyOrders,
        features: Array.isArray(p.features) ? p.features : [],
      })),
    };
  }

  async publicPage(slug: string) {
    const page = await this.prisma.sitePage.findUnique({ where: { slug } });
    if (!page || !page.published) throw new NotFoundException('页面不存在或未发布');
    return {
      slug: page.slug,
      title: page.title,
      kind: page.kind,
      contentHtml: sanitizeHtml(page.contentHtml),
      updatedAt: page.updatedAt,
    };
  }

  /** 访客留言：入库 + 邮件通知（接收邮箱=页面自定义邮箱，否则系统邮箱） */
  async createMessage(slug: string, dto: { name: string; contact?: string; content: string }) {
    const page = await this.prisma.sitePage.findUnique({ where: { slug } });
    if (!page || !page.published || page.kind !== 'GUESTBOOK') throw new NotFoundException('留言页不存在或未发布');
    if (!dto.name?.trim() || !dto.content?.trim()) throw new BadRequestException('称呼和留言内容必填');
    const msg = await this.prisma.siteMessage.create({
      data: {
        pageId: page.id,
        name: dto.name.trim().slice(0, 40),
        contact: (dto.contact ?? '').trim().slice(0, 80),
        content: dto.content.trim().slice(0, 2000),
      },
    });
    let mailed = false;
    try {
      const cfg = await resolveSmtpConfig(this.prisma);
      const to = page.guestbookEmail || cfg?.user || cfg?.from || '';
      if (to && cfg && this.mailer.isLive(cfg)) {
        await this.mailer.send(
          to,
          `官网留言：${msg.name}`,
          `称呼：${msg.name}\n联系方式：${msg.contact || '未留'}\n\n${msg.content}`,
          cfg,
        );
        mailed = true;
      }
    } catch {
      mailed = false;
    }
    if (mailed) await this.prisma.siteMessage.update({ where: { id: msg.id }, data: { mailed: true } });
    return { received: true, mailed };
  }

  listPages() {
    return this.prisma.sitePage.findMany({ orderBy: [{ navOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  listMessages(pageId: string) {
    return this.prisma.siteMessage.findMany({ where: { pageId }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  async createPage(dto: CreateSitePageDto) {
    const exists = await this.prisma.sitePage.findUnique({ where: { slug: dto.slug } });
    if (exists) throw new BadRequestException('slug 已存在，换一个（URL 里用的英文短名）');
    const kind = normalizeKind(dto.kind);
    await this.assertLegalKindUnique(kind, null);
    if (dto.parentId) await this.assertParent(dto.parentId, null);
    return this.prisma.sitePage.create({
      data: {
        slug: dto.slug,
        title: dto.title.trim(),
        navLabel: (dto.navLabel ?? dto.title).trim().slice(0, 20),
        navOrder: dto.navOrder ?? 0,
        published: dto.published ?? false,
        contentHtml: sanitizeHtml(dto.contentHtml ?? ''),
        kind,
        guestbookEmail: dto.guestbookEmail?.trim() || null,
        parentId: dto.parentId ?? null,
      },
    });
  }

  async updatePage(id: string, dto: UpdateSitePageDto) {
    const page = await this.prisma.sitePage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException('页面不存在');
    if (dto.parentId !== undefined && dto.parentId !== null) await this.assertParent(dto.parentId, id);
    const kind = dto.kind !== undefined ? normalizeKind(dto.kind) : page.kind;
    await this.assertLegalKindUnique(kind, id);
    return this.prisma.sitePage.update({
      where: { id },
      data: {
        title: dto.title !== undefined ? dto.title.trim() : page.title,
        navLabel: dto.navLabel !== undefined ? dto.navLabel.trim().slice(0, 20) : page.navLabel,
        navOrder: dto.navOrder ?? page.navOrder,
        published: dto.published ?? page.published,
        contentHtml: dto.contentHtml !== undefined ? sanitizeHtml(dto.contentHtml) : page.contentHtml,
        kind,
        guestbookEmail: dto.guestbookEmail !== undefined ? dto.guestbookEmail?.trim() || null : page.guestbookEmail,
        parentId: dto.parentId !== undefined ? dto.parentId : page.parentId,
      },
    });
  }

  /** 法务专用页每类全站唯一：注册/付款按类型识别，重复会导致勾选项指向歧义。 */
  private async assertLegalKindUnique(kind: string, selfId: string | null) {
    if (!(LEGAL_KINDS as readonly string[]).includes(kind)) return;
    const duplicate = await this.prisma.sitePage.findFirst({ where: { kind, NOT: selfId ? { id: selfId } : undefined } });
    if (duplicate) {
      const label = kind === 'PRIVACY_POLICY' ? '隐私政策' : '用户协议';
      throw new BadRequestException(`${label}页已存在（每个专用类型只能建一个），请编辑原页面或先删除/改型`);
    }
  }

  /** 拖拽排序/ nesting 批量落库；防环（父不能是自己或自己的后代） */
  async reorder(items: { id: string; parentId?: string | null; navOrder: number }[]) {
    const all = await this.prisma.sitePage.findMany({ select: { id: true, parentId: true } });
    const map = new Map(all.map((p) => [p.id, p.parentId]));
    for (const it of items) {
      if (!map.has(it.id)) throw new BadRequestException('页面不存在');
      if (it.parentId) {
        if (!map.has(it.parentId)) throw new BadRequestException('父页面不存在');
        let cur: string | null = it.parentId;
        while (cur) {
          if (cur === it.id) throw new BadRequestException('不能把页面拖进它自己的子菜单里');
          cur = map.get(cur) ?? null;
        }
      }
    }
    await this.prisma.$transaction(
      items.map((it) =>
        this.prisma.sitePage.update({ where: { id: it.id }, data: { parentId: it.parentId ?? null, navOrder: it.navOrder } }),
      ),
    );
    return { updated: items.length };
  }

  private async assertParent(parentId: string, selfId: string | null) {
    const parent = await this.prisma.sitePage.findUnique({ where: { id: parentId } });
    if (!parent) throw new BadRequestException('父页面不存在');
    if (selfId && parent.id === selfId) throw new BadRequestException('不能选自己当父菜单');
  }

  async deletePage(id: string) {
    const page = await this.prisma.sitePage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException('页面不存在');
    await this.prisma.sitePage.delete({ where: { id } });
    return { deleted: true };
  }
}