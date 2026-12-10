// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Public, Roles } from '../auth/decorators/auth.decorators';
import { SiteService } from './site.service';
import { CreateSitePageDto, GuestbookMessageDto, ReorderSitePagesDto, UpdateSitePageDto } from './dto/site-page.dto';

@Controller()
export class SiteController {
  constructor(private readonly site: SiteService) {}

  /** 官网首页公开数据（站点信息/导航/套餐价格） */
  @Public()
  @Get('public/site')
  publicSite() {
    return this.site.publicSite();
  }

  /** 官网 CMS 单页（仅已发布） */
  @Public()
  @Get('public/site/pages/:slug')
  publicPage(@Param('slug') slug: string) {
    return this.site.publicPage(slug);
  }

  /** 访客在线留言 */
  @Public()
  @Post('public/site/pages/:slug/messages')
  createMessage(@Param('slug') slug: string, @Body() dto: GuestbookMessageDto) {
    return this.site.createMessage(slug, dto);
  }

  @Roles('PLATFORM_ADMIN')
  @Get('platform/site-pages')
  listPages() {
    return this.site.listPages();
  }

  @Roles('PLATFORM_ADMIN')
  @Get('platform/site-pages/:id/messages')
  listMessages(@Param('id') id: string) {
    return this.site.listMessages(id);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('platform/site-pages/reorder')
  reorder(@Body() dto: ReorderSitePagesDto) {
    return this.site.reorder(dto.items);
  }

  @Roles('PLATFORM_ADMIN')
  @Post('platform/site-pages')
  createPage(@Body() dto: CreateSitePageDto) {
    return this.site.createPage(dto);
  }

  @Roles('PLATFORM_ADMIN')
  @Patch('platform/site-pages/:id')
  updatePage(@Param('id') id: string, @Body() dto: UpdateSitePageDto) {
    return this.site.updatePage(id, dto);
  }

  @Roles('PLATFORM_ADMIN')
  @Delete('platform/site-pages/:id')
  deletePage(@Param('id') id: string) {
    return this.site.deletePage(id);
  }
}