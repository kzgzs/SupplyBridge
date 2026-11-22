// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { TenantRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordService } from '../auth/password.service';
import { CreateMemberDto, UpdateMemberDto } from './dto/tenant-members.dto';

@Injectable()
export class TenantMembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  private assertManagedRole(role: TenantRole) {
    if (role === 'PLATFORM_ADMIN') throw new ForbiddenException('不能在业务租户中创建平台管理员');
  }

  private async assertSupplier(tenantId: string, supplierId?: string | null) {
    if (!supplierId) return;
    const supplier = await this.prisma.supplier.findFirst({ where: { id: supplierId, tenantId } });
    if (!supplier) throw new BadRequestException('供应商不属于当前租户');
  }

  async list(tenantId: string) {
    return this.prisma.tenantMember.findMany({
      where: { tenantId },
      include: {
        user: { select: { id: true, email: true, name: true, status: true } },
        supplier: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(tenantId: string, dto: CreateMemberDto) {
    this.assertManagedRole(dto.role);
    if (dto.role === 'SUPPLIER_USER') {
      if (!dto.supplierId) throw new BadRequestException('供应商用户必须绑定供应商');
      await this.assertSupplier(tenantId, dto.supplierId);
    }
    const email = dto.email.toLowerCase();
    let user = await this.prisma.user.findUnique({ where: { email } });

    return this.prisma.$transaction(async (tx) => {
      if (!user) {
        const password = dto.password ?? `${email}+Member2026`;
        if (password.length < 10) throw new BadRequestException('初始密码至少 10 位');
        user = await tx.user.create({
          data: {
            email,
            name: dto.name ?? null,
            status: 'ACTIVE',
            passwordHash: await this.passwords.hash(password),
          },
        });
      }
      const exists = await tx.tenantMember.findUnique({
        where: { tenantId_userId: { tenantId, userId: user.id } },
      });
      if (exists) throw new BadRequestException('该用户已是租户成员');
      return tx.tenantMember.create({
        data: {
          tenantId,
          userId: user.id,
          role: dto.role,
          supplierId: dto.role === 'SUPPLIER_USER' ? dto.supplierId : null,
          status: 'ACTIVE',
        },
        include: { user: true },
      });
    });
  }

  async getOwned(tenantId: string, membershipId: string) {
    const member = await this.prisma.tenantMember.findFirst({
      where: { id: membershipId, tenantId },
    });
    if (!member) throw new NotFoundException('租户成员不存在');
    return member;
  }

  async update(tenantId: string, id: string, actorMembershipId: string, dto: UpdateMemberDto) {
    const member = await this.getOwned(tenantId, id);
    if (id === actorMembershipId && (dto.role || dto.status)) {
      throw new BadRequestException('不能修改自己的角色或状态');
    }
    if (dto.role) this.assertManagedRole(dto.role);
    const role = dto.role ?? member.role;
    const supplierId = Object.prototype.hasOwnProperty.call(dto, 'supplierId')
      ? dto.supplierId
      : member.supplierId;
    if (role === 'SUPPLIER_USER') await this.assertSupplier(tenantId, supplierId);
    return this.prisma.tenantMember.update({
      where: { id },
      data: { role, status: dto.status, supplierId: role === 'SUPPLIER_USER' ? supplierId : null },
    });
  }

  async remove(tenantId: string, id: string, actorMembershipId: string) {
    if (id === actorMembershipId) throw new BadRequestException('不能移除自己');
    await this.getOwned(tenantId, id);
    await this.prisma.tenantMember.delete({ where: { id } });
    return { success: true };
  }
}
