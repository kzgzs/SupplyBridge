// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Body, Controller, Get, Post, Put, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { CaptchaService } from './captcha.service';
import { ProfileService } from './profile.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/auth.decorators';
import { LoginDto, RefreshDto, RegisterDto, SwitchTenantDto, UpdateProfileDto, VerifyEmailDto } from './dto/auth.dto';
import type { AccessTokenPayload } from './auth.types';
import { TokenService } from './token.service';
import { AUTH_THROTTLE_OVERRIDES } from '../throttle/throttle.policies';

@Controller('auth')
// Webhook 命名策略与认证路由无关，全局默认策略在各方法上按需覆盖。
@SkipThrottle({ webhook: true })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
    private readonly captcha: CaptchaService,
    private readonly profile: ProfileService,
  ) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Get('captcha')
  captchaImage() {
    return this.captcha.issue();
  }

  @Public()
  @Throttle({ default: { ...AUTH_THROTTLE_OVERRIDES.register } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @Throttle({ default: { ...AUTH_THROTTLE_OVERRIDES.login } })
  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto, req.ip ?? 'unknown');
  }

  @Public()
  @Throttle({ default: { ...AUTH_THROTTLE_OVERRIDES.refresh } })
  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.tokens.refresh(dto.refreshToken);
  }

  @Get('me')
  me(@CurrentUser() user: AccessTokenPayload) {
    return this.auth.me(user.sub);
  }

  @Post('switch-tenant')
  switch(@CurrentUser() user: AccessTokenPayload, @Body() dto: SwitchTenantDto) {
    return this.auth.switchTenant(user.sub, dto);
  }

  @Post('logout')
  async logout(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: { refreshToken?: string },
  ) {
    await this.auth.logout(body.refreshToken, user.jti!, user.exp!);
    return { success: true };
  }

  // ===== 租户资料（真实姓名/微信/支付宝/手机预留 + 邮箱验证）=====

  @Get('profile')
  getProfile(@CurrentUser() user: AccessTokenPayload) {
    return this.profile.get(user.sub);
  }

  @Put('profile')
  updateProfile(@CurrentUser() user: AccessTokenPayload, @Body() dto: UpdateProfileDto) {
    return this.profile.update(user.sub, dto);
  }

  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('profile/email-code')
  sendEmailCode(@CurrentUser() user: AccessTokenPayload) {
    return this.profile.sendEmailCode(user.sub);
  }

  @Post('profile/email-verify')
  verifyEmail(@CurrentUser() user: AccessTokenPayload, @Body() dto: VerifyEmailDto) {
    return this.profile.verifyEmail(user.sub, dto.code);
  }
}
