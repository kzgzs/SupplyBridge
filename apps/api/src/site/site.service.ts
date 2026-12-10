// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateSitePageDto, UpdateSitePageDto } from './dto/site-page.dto';

/** 富文本入库前清洗：去脚本/iframe/事件属性/js 协议，防存储型 XSS。
 *  内容仅超管可写，清洗是第二道保险；前端渲染前还会再洗一次。 */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<\s*(script|iframe|object|embed|form|style|link|meta)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|form|style|link|meta)[^>]*\/?\s*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(javascript|vbscript|data):[^"']*\2/gi, '$1=$2#$2')
    .slice(0, 200000);
}

@Injectable()
export class SiteService {
  constructor(private readonly prisma: PrismaService) {}

  /** 官网首页一次性数据：站点信息 + 已发布导航 + 公开套餐价格（营销区） */
  async publicSite() {
    const setting = await this.prisma.platformSetting.findFirst();
    const pages = await this.prisma.sitePage.findMany({
      where: { published: true },
      orderBy: [{ navOrder: 'asc' }, { createdAt: 'asc' }],
      select: { slug: true, title: true, navLabel: true, navOrder: true },
    });
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { priceMonthly: 'asc' },
    });
    return {
      siteTitle: setting?.seoTitle || 'SupplyBridge 供应链自动推单平台',
      siteDescription:
        setting?.seoDescription || '商城订单自动推单到 1688 / 自定义供应链，库存同步、物流回传、利润报表一站式搞定。',
      registrationEnabled: setting?.registrationEnabled ?? false,
      pages,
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
    return { slug: page.slug, title: page.title, contentHtml: sanitizeHtml(page.contentHtml), updatedAt: page.updatedAt };
  }

  listPages() {
    return this.prisma.sitePage.findMany({ orderBy: [{ navOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  async createPage(dto: CreateSitePageDto) {
    const exists = await this.prisma.sitePage.findUnique({ where: { slug: dto.slug } });
    if (exists) throw new BadRequestException('slug 已存在，换一个（URL 里用的英文短名）');
    return this.prisma.sitePage.create({
      data: {
        slug: dto.slug,
        title: dto.title.trim(),
        navLabel: (dto.navLabel ?? dto.title).trim().slice(0, 20),
        navOrder: dto.navOrder ?? 0,
        published: dto.published ?? false,
        contentHtml: sanitizeHtml(dto.contentHtml ?? ''),
      },
    });
  }

  async updatePage(id: string, dto: UpdateSitePageDto) {
    const page = await this.prisma.sitePage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException('页面不存在');
    return this.prisma.sitePage.update({
      where: { id },
      data: {
        title: dto.title !== undefined ? dto.title.trim() : page.title,
        navLabel: dto.navLabel !== undefined ? dto.navLabel.trim().slice(0, 20) : page.navLabel,
        navOrder: dto.navOrder ?? page.navOrder,
        published: dto.published ?? page.published,
        contentHtml: dto.contentHtml !== undefined ? sanitizeHtml(dto.contentHtml) : page.contentHtml,
      },
    });
  }

  async deletePage(id: string) {
    const page = await this.prisma.sitePage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException('页面不存在');
    await this.prisma.sitePage.delete({ where: { id } });
    return { deleted: true };
  }
}