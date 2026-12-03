// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, type TenantMember, type TenantRole, type User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CaptchaService } from './captcha.service';
import { LoginRateLimiterService } from './login-rate-limiter.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';
import type { JwtUser, TokenPair } from './auth.types';
import { LoginDto, RegisterDto, SwitchTenantDto } from './dto/auth.dto';

const rolePriority: Record<TenantRole, number> = {
  MERCHANT_ADMIN: 0,
  MERCHANT_STAFF: 1,
  SUPPLIER_USER: 2,
  PLATFORM_ADMIN: 3,
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly limiter: LoginRateLimiterService,
    private readonly captcha: CaptchaService,
  ) {}

  private toJwtUser(membership: TenantMember, email: string): JwtUser {
    return {
      sub: membership.userId,
      email,
      membershipId: membership.id,
      tenantId: membership.tenantId,
      role: membership.role,
      supplierId: membership.supplierId,
    };
  }

  private async defaultMembership(userId: string): Promise<TenantMember | null> {
    const memberships = await this.prisma.tenantMember.findMany({
      where: { userId, status: 'ACTIVE', tenant: { status: { in: ['TRIALING', 'ACTIVE'] } } },
      orderBy: { role: 'asc' },
    });
    return memberships.sort((a, b) => rolePriority[a.role] - rolePriority[b.role])[0] ?? null;
  }

  private serializeUser(user: User, membership: TenantMember) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      status: user.status,
      activeMembership: {
        id: membership.id,
        tenantId: membership.tenantId,
        role: membership.role,
        supplierId: membership.supplierId,
      },
    };
  }

  async register(dto: RegisterDto) {
    const settings = await this.prisma.platformSetting.findFirst();
    if (!settings?.registrationEnabled) {
      throw new ForbiddenException('平台已关闭注册，请联系平台管理员开通账号');
    }
    const email = dto.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new BadRequestException('邮箱已被注册');

    const passwordHash = await this.passwords.hash(dto.password);
    const result = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: { name: dto.tenantName, status: 'TRIALING' },
      });
      const user = await tx.user.create({
        data: { email, passwordHash, name: dto.name ?? null, status: 'ACTIVE' },
      });
      const membership = await tx.tenantMember.create({
        data: { tenantId: tenant.id, userId: user.id, role: 'MERCHANT_ADMIN', status: 'ACTIVE' },
      });
      return { tenant, user, membership };
    });
    const tokenPair = await this.tokens.issue(this.toJwtUser(result.membership, email));
    return { ...tokenPair, user: this.serializeUser(result.user, result.membership) };
  }

  async login(dto: LoginDto, ip: string) {
    const email = dto.email.toLowerCase();
    try {
      await this.limiter.assertAllowed(ip, email);
    } catch {
      throw new ForbiddenException('登录失败次数过多，请 15 分钟后再试');
    }

    // 注册关闭时：超管与租户共用登录表单，必须携带图形验证码（一次性）
    const settings = await this.prisma.platformSetting.findFirst();
    if (!settings?.registrationEnabled) {
      await this.captcha.verify(dto.captchaId, dto.captchaCode);
    }

    const user = await this.prisma.user.findUnique({ where: { email } });
    const membership = user ? await this.defaultMembership(user.id) : null;
    const passwordOk = user ? await this.passwords.verify(dto.password, user.passwordHash) : false;
    if (!user || user.status !== 'ACTIVE' || !membership || !passwordOk) {
      await this.limiter.recordFailure(ip, email);
      throw new UnauthorizedException('邮箱或密码错误');
    }

    await this.limiter.reset(ip, email);
    const tokenPair = await this.tokens.issue(this.toJwtUser(membership, email));
    return { ...tokenPair, user: this.serializeUser(user, membership) };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          where: { status: 'ACTIVE' },
          include: { tenant: true, supplier: { select: { id: true, name: true } } },
          orderBy: { role: 'asc' },
        },
      },
    });
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      status: user.status,
      memberships: user.memberships.map((m) => ({
        id: m.id,
        tenantId: m.tenantId,
        tenantName: m.tenant.name,
        tenantStatus: m.tenant.status,
        role: m.role,
        supplierId: m.supplierId,
        supplierName: m.supplier?.name ?? null,
      })),
    };
  }

  async switchTenant(userId: string, dto: SwitchTenantDto): Promise<TokenPair> {
    const membership = await this.prisma.tenantMember.findFirst({
      where: { userId, tenantId: dto.tenantId, status: 'ACTIVE' },
      include: { user: true },
    });
    if (!membership) throw new ForbiddenException('不属于该租户，无法切换');
    return this.tokens.issue(this.toJwtUser(membership, membership.user.email));
  }

  async logout(refreshToken: string | undefined, jti: string, exp: number): Promise<void> {
    if (refreshToken) await this.tokens.revokeRefresh(refreshToken);
    await this.tokens.denyAccess(jti, exp);
  }
}
