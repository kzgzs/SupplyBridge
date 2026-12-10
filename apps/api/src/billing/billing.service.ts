// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordService } from '../auth/password.service';

const D = (v: string | number) => new Prisma.Decimal(v);
const DAY_MS = 24 * 60 * 60 * 1000;

export interface OnboardDto {
  email: string;
  password: string;
  tenantName: string;
  name?: string;
}
export interface PlanDto {
  code: string;
  name: string;
  maxStores?: number;
  maxMonthlyOrders?: number;
  priceMonthly?: string | number;
  currency?: string;
  features?: string[];
  isActive?: boolean;
}

/** 第八十五阶段：订阅计费 + 自助开通 + 用量限额 + 试用到期治理。
 *  限额仅对“已存在订阅记录”的租户生效；历史/测试租户无订阅记录时不计量（fail-open），
 *  以保证既有业务与测试不受影响；新开通租户默认进入 TRIALING 订阅并被计量。 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  /** 幂等初始化默认套餐（免费/基础/专业）。 */
  async ensureDefaultPlans() {
    const defaults: PlanDto[] = [
      { code: 'FREE', name: '免费版', maxStores: 1, maxMonthlyOrders: 50, priceMonthly: 0, features: ['basic'] },
      { code: 'BASIC', name: '基础版', maxStores: 3, maxMonthlyOrders: 1000, priceMonthly: 99, features: ['basic', 'reports'] },
      { code: 'PRO', name: '专业版', maxStores: 20, maxMonthlyOrders: 20000, priceMonthly: 299, features: ['basic', 'reports', 'multi-platform', 'priority-support'] },
    ];
    for (const p of defaults) {
      await this.prisma.subscriptionPlan.upsert({
        where: { code: p.code },
        update: {},
        create: {
          code: p.code,
          name: p.name,
          maxStores: p.maxStores ?? 1,
          maxMonthlyOrders: p.maxMonthlyOrders ?? 100,
          priceMonthly: D(p.priceMonthly ?? 0),
          currency: p.currency ?? 'CNY',
          features: p.features ?? [],
        },
      });
    }
    return this.listPlans();
  }

  listPlans() {
    return this.prisma.subscriptionPlan.findMany({ orderBy: { priceMonthly: 'asc' } });
  }

  async createPlan(dto: PlanDto) {
    if (!dto.code?.trim() || !dto.name?.trim()) throw new BadRequestException('套餐 code 与名称必填');
    const exists = await this.prisma.subscriptionPlan.findUnique({ where: { code: dto.code } });
    if (exists) throw new BadRequestException('套餐 code 已存在');
    return this.prisma.subscriptionPlan.create({
      data: {
        code: dto.code.trim(),
        name: dto.name.trim(),
        maxStores: dto.maxStores ?? 1,
        maxMonthlyOrders: dto.maxMonthlyOrders ?? 100,
        priceMonthly: D(dto.priceMonthly ?? 0),
        currency: dto.currency ?? 'CNY',
        features: dto.features ?? [],
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updatePlan(code: string, dto: Partial<PlanDto>) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code } });
    if (!plan) throw new NotFoundException('套餐不存在');
    const newCode = dto.code !== undefined ? dto.code.trim() : plan.code;
    if (!newCode) throw new BadRequestException('套餐代码不能为空');
    if (newCode !== code && (await this.prisma.subscriptionPlan.findUnique({ where: { code: newCode } }))) {
      throw new BadRequestException('套餐代码已存在，换一个');
    }
    return this.prisma.subscriptionPlan.update({
      where: { code },
      data: {
        code: newCode,
        name: dto.name ?? plan.name,
        maxStores: dto.maxStores ?? plan.maxStores,
        maxMonthlyOrders: dto.maxMonthlyOrders ?? plan.maxMonthlyOrders,
        priceMonthly: dto.priceMonthly !== undefined ? D(dto.priceMonthly) : plan.priceMonthly,
        features: (dto.features ?? plan.features) as Prisma.InputJsonValue,
        isActive: dto.isActive ?? plan.isActive,
      },
    });
  }

  /** 超管删除套餐；有租户在用则拒绝（改为停用） */
  async deletePlan(code: string) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code } });
    if (!plan) throw new NotFoundException('套餐不存在');
    const used = await this.prisma.tenantSubscription.count({ where: { planId: plan.id } });
    if (used > 0) throw new BadRequestException(`该套餐还有 ${used} 个租户在用，不能删除；可编辑里把「启用」关掉代替删除`);
    await this.prisma.subscriptionPlan.delete({ where: { code } });
    return { deleted: true };
  }

  async getSubscription(tenantId: string) {
    return this.prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
  }

  /** 超管为租户指派套餐并开启一个计费周期。 */
  async assignPlan(tenantId: string, planCode: string, periodDays = 30, status: 'TRIALING' | 'ACTIVE' = 'ACTIVE') {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code: planCode } });
    if (!plan) throw new NotFoundException('套餐不存在');
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('租户不存在');
    const now = new Date();
    const end = new Date(now.getTime() + periodDays * DAY_MS);
    const sub = await this.prisma.tenantSubscription.upsert({
      where: { tenantId },
      update: { planId: plan.id, status, currentPeriodStart: now, currentPeriodEnd: end },
      create: { tenantId, planId: plan.id, status, currentPeriodStart: now, currentPeriodEnd: end, trialEndsAt: status === 'TRIALING' ? end : null },
      include: { plan: true },
    });
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { planId: plan.id, status: status === 'TRIALING' ? 'TRIALING' : 'ACTIVE' } });
    return sub;
  }

  /** 续费：顺延一个周期（模拟支付成功回调）。 */
  async renew(tenantId: string, periodDays = 30) {
    const sub = await this.getSubscription(tenantId);
    if (!sub) throw new NotFoundException('租户无订阅，请先指派套餐');
    const base = sub.currentPeriodEnd.getTime() > Date.now() ? sub.currentPeriodEnd.getTime() : Date.now();
    const end = new Date(base + periodDays * DAY_MS);
    const updated = await this.prisma.tenantSubscription.update({
      where: { tenantId },
      data: { currentPeriodEnd: end, status: 'ACTIVE', trialEndsAt: null },
      include: { plan: true },
    });
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { status: 'ACTIVE' } });
    return updated;
  }

  /** 试用/周期到期治理：把过期订阅置为 PAST_DUE（超管或定时任务调用）。 */
  async expireOverdue(now = new Date()) {
    const overdue = await this.prisma.tenantSubscription.findMany({
      where: { status: { in: ['TRIALING', 'ACTIVE'] }, currentPeriodEnd: { lt: now } },
    });
    for (const sub of overdue) {
      await this.prisma.tenantSubscription.update({ where: { id: sub.id }, data: { status: 'PAST_DUE' } });
      await this.prisma.tenant.update({ where: { id: sub.tenantId }, data: { status: 'PAST_DUE' } });
    }
    return { expired: overdue.length };
  }

  /** 自助开通：注册 → 试用租户 + 管理员 + 默认免费试用订阅。 */
  async onboard(dto: OnboardDto) {
    const email = dto.email?.trim().toLowerCase();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('邮箱格式不正确');
    if (!dto.password || dto.password.length < 10) throw new BadRequestException('密码至少 10 位');
    if (!dto.tenantName?.trim()) throw new BadRequestException('店铺/租户名称必填');
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) throw new BadRequestException('该邮箱已注册');
    await this.ensureDefaultPlans();
    const free = await this.prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } });
    const now = new Date();
    const trialEnd = new Date(now.getTime() + 14 * DAY_MS);
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email, name: dto.name ?? null, status: 'ACTIVE', passwordHash: await this.passwords.hash(dto.password) },
      });
      const tenant = await tx.tenant.create({ data: { name: dto.tenantName.trim(), status: 'TRIALING', planId: free!.id } });
      await tx.tenantMember.create({ data: { tenantId: tenant.id, userId: user.id, role: 'MERCHANT_ADMIN', status: 'ACTIVE' } });
      const subscription = await tx.tenantSubscription.create({
        data: { tenantId: tenant.id, planId: free!.id, status: 'TRIALING', currentPeriodStart: now, currentPeriodEnd: trialEnd, trialEndsAt: trialEnd },
      });
      return { userId: user.id, tenantId: tenant.id, subscriptionId: subscription.id, trialEndsAt: trialEnd };
    });
    return { ...result, email, message: '开通成功，请用该邮箱登录控制台开始 14 天试用' };
  }

  /** 商店数限额（无订阅记录=不计量）。 */
  async assertStoreQuota(tenantId: string) {
    const sub = await this.getSubscription(tenantId);
    if (!sub) return;
    if (sub.status === 'SUSPENDED' || sub.status === 'CANCELLED') throw new ForbiddenException('订阅已停用，无法新增商城');
    const count = await this.prisma.store.count({ where: { tenantId } });
    if (count >= sub.plan.maxStores) throw new ForbiddenException(`已达套餐商城上限（${sub.plan.maxStores}），请升级套餐`);
  }

  /** 周期内单量限额（无订阅记录=不计量）。 */
  async assertOrderQuota(tenantId: string) {
    const sub = await this.getSubscription(tenantId);
    if (!sub) return;
    if (sub.status === 'SUSPENDED' || sub.status === 'CANCELLED') throw new ForbiddenException('订阅已停用，暂停推单');
    if (sub.status === 'PAST_DUE') throw new ForbiddenException('订阅已过期，请续费后继续推单');
    const count = await this.prisma.order.count({
      where: { tenantId, createdAt: { gte: sub.currentPeriodStart, lt: sub.currentPeriodEnd } },
    });
    if (count >= sub.plan.maxMonthlyOrders) throw new ForbiddenException(`已达套餐周期单量上限（${sub.plan.maxMonthlyOrders}），请升级套餐`);
  }
}