// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { type CanActivate, type ExecutionContext, Injectable, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TenantRole } from '@prisma/client';
import { ROLES_KEY } from '../decorators/auth.decorators';
import type { AccessTokenPayload } from '../auth.types';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<TenantRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles?.length) return true;
    const user = context.switchToHttp().getRequest().user as AccessTokenPayload;
    // 平台超管在自己租户内同时具备租户全部功能（继承商户侧权限）
    if (user.role === 'PLATFORM_ADMIN' && roles.some((r) => r !== 'PLATFORM_ADMIN')) return true;
    if (!roles.includes(user.role)) {
      throw new ForbiddenException('当前角色无权执行该操作');
    }
    return true;
  }
}
