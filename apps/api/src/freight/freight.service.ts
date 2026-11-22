// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const D = (v: string | number) => new Prisma.Decimal(v);
const num = (v: Prisma.Decimal | null | undefined) => (v == null ? 0 : Number(v));

export interface FreightTemplateDto {
  name: string;
  isDefault?: boolean;
  firstWeight?: string | number;
  firstPrice?: string | number;
  additionalWeight?: string | number;
  additionalPrice?: string | number;
  freeShippingThreshold?: string | number | null;
  remoteSurcharge?: string | number;
  currency?: string;
}

/** 第八十七阶段：运费模板 + 运费精算（首重续重 / 包邮阈值 / 偏远附加）。 */
@Injectable()
export class FreightService {
  constructor(private readonly prisma: PrismaService) {}

  list(tenantId: string) {
    return this.prisma.freightTemplate.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  }

  async getDefault(tenantId: string) {
    return (
      (await this.prisma.freightTemplate.findFirst({ where: { tenantId, isDefault: true } })) ??
      (await this.prisma.freightTemplate.findFirst({ where: { tenantId }, orderBy: { createdAt: 'asc' } }))
    );
  }

  async create(tenantId: string, dto: FreightTemplateDto) {
    if (!dto.name?.trim()) throw new BadRequestException('模板名称必填');
    if (dto.isDefault) await this.prisma.freightTemplate.updateMany({ where: { tenantId }, data: { isDefault: false } });
    return this.prisma.freightTemplate.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        isDefault: dto.isDefault ?? false,
        firstWeight: D(dto.firstWeight ?? 1),
        firstPrice: D(dto.firstPrice ?? 0),
        additionalWeight: D(dto.additionalWeight ?? 1),
        additionalPrice: D(dto.additionalPrice ?? 0),
        freeShippingThreshold: dto.freeShippingThreshold != null ? D(dto.freeShippingThreshold) : null,
        remoteSurcharge: D(dto.remoteSurcharge ?? 0),
        currency: dto.currency ?? 'CNY',
      },
    });
  }

  async update(tenantId: string, id: string, dto: Partial<FreightTemplateDto>) {
    const t = await this.prisma.freightTemplate.findFirst({ where: { id, tenantId } });
    if (!t) throw new NotFoundException('运费模板不存在');
    if (dto.isDefault) await this.prisma.freightTemplate.updateMany({ where: { tenantId }, data: { isDefault: false } });
    return this.prisma.freightTemplate.update({
      where: { id },
      data: {
        name: dto.name ?? t.name,
        isDefault: dto.isDefault ?? t.isDefault,
        firstWeight: dto.firstWeight !== undefined ? D(dto.firstWeight) : t.firstWeight,
        firstPrice: dto.firstPrice !== undefined ? D(dto.firstPrice) : t.firstPrice,
        additionalWeight: dto.additionalWeight !== undefined ? D(dto.additionalWeight) : t.additionalWeight,
        additionalPrice: dto.additionalPrice !== undefined ? D(dto.additionalPrice) : t.additionalPrice,
        freeShippingThreshold:
          dto.freeShippingThreshold === undefined ? t.freeShippingThreshold : dto.freeShippingThreshold == null ? null : D(dto.freeShippingThreshold),
        remoteSurcharge: dto.remoteSurcharge !== undefined ? D(dto.remoteSurcharge) : t.remoteSurcharge,
      },
    });
  }

  async remove(tenantId: string, id: string) {
    const t = await this.prisma.freightTemplate.findFirst({ where: { id, tenantId } });
    if (!t) throw new NotFoundException('运费模板不存在');
    await this.prisma.freightTemplate.delete({ where: { id } });
    return { success: true };
  }

  /** 纯计算：给定模板与重量/订单额/是否偏远，算运费。 */
  compute(
    t: { firstWeight: Prisma.Decimal; firstPrice: Prisma.Decimal; additionalWeight: Prisma.Decimal; additionalPrice: Prisma.Decimal; freeShippingThreshold: Prisma.Decimal | null; remoteSurcharge: Prisma.Decimal },
    input: { weight?: number; orderAmount?: number; remote?: boolean },
  ) {
    const weight = Math.max(0, input.weight ?? 0);
    const orderAmount = input.orderAmount ?? 0;
    const threshold = num(t.freeShippingThreshold);
    if (t.freeShippingThreshold != null && orderAmount >= threshold) return 0;
    const firstW = num(t.firstWeight) || 1;
    const addW = num(t.additionalWeight) || 1;
    const extraUnits = weight > firstW ? Math.ceil((weight - firstW) / addW) : 0;
    const base = num(t.firstPrice) + extraUnits * num(t.additionalPrice);
    const remote = input.remote ? num(t.remoteSurcharge) : 0;
    return Math.round((base + remote) * 100) / 100;
  }

  /** 用租户默认模板估算运费。 */
  async estimate(tenantId: string, input: { weight?: number; orderAmount?: number; remote?: boolean }) {
    const t = await this.getDefault(tenantId);
    if (!t) return { freight: 0, template: null };
    return { freight: this.compute(t, input), template: { id: t.id, name: t.name } };
  }
}