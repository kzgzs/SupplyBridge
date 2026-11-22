// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据：prisma/seed.ts 数据约定、prisma/schema.prisma、
// apps/api/test/order-fulfillment.e2e-spec.ts 的租户/商城/供应商/映射建链方式、阶段提示词 https://zy.djkz.top/zy/9935/ 第4阶段。
// 原文件事故清零，按契约重写。用途：为第4阶段发货闭环演示建立最小数据链（租户/商城/供应商/供货商品/映射）。
// 运行：pnpm exec tsx tools/phase4-setup.ts
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const prisma = new PrismaClient();
const D = (v: string) => new Prisma.Decimal(v);
const suffix = randomBytes(3).toString('hex');
const hash = (p: string) => { const s = randomBytes(8).toString('hex'); return `scrypt$${s}$${scryptSync(p, s, 64).toString('hex')}`; };

async function main() {
  const tenant = await prisma.tenant.create({ data: { name: `P4演示租户-${suffix}`, status: 'ACTIVE', planId: 'standard' } });
  const owner = await prisma.user.create({ data: { email: `p4-owner-${suffix}@demo.test`, name: 'P4老板', status: 'ACTIVE', passwordHash: hash('Owner12345') } });
  await prisma.tenantMember.create({ data: { tenantId: tenant.id, userId: owner.id, role: 'MERCHANT_ADMIN' } });
  const store = await prisma.store.create({ data: { tenantId: tenant.id, platform: 'WOOCOMMERCE', externalId: `p4-store-${suffix}`, name: 'P4商城', currency: 'CNY', webhookSecret: `p4-secret-${suffix}`, apiKey: `p4-key-${suffix}` } });
  const supplier = await prisma.supplier.create({ data: { tenantId: tenant.id, code: `P4-SUP-${suffix}`, name: 'P4供应商' } });
  const sp = await prisma.supplierProduct.create({ data: { tenantId: tenant.id, supplierId: supplier.id, externalProductId: `p4-sp-${suffix}`, title: 'P4供货商品', costPrice: D('35.0000'), currency: 'CNY', minOrderQty: 1 } });
  const product = await prisma.product.create({ data: { tenantId: tenant.id, storeId: store.id, externalId: `p4-p-${suffix}`, title: 'P4销售商品', skus: { create: { tenantId: tenant.id, externalSku: `P4-SKU-${suffix}` } } }, include: { skus: true } });
  await prisma.productMapping.create({ data: { tenantId: tenant.id, skuId: product.skus[0].id, supplierProductId: sp.id, priority: 1, safetyStock: 5, maxPurchasePrice: D('40.0000') } });
  console.log(JSON.stringify({ tenantId: tenant.id, storeId: store.id, supplierId: supplier.id, supplierProductId: sp.id, skuId: product.skus[0].id, externalSku: product.skus[0].externalSku, webhookSecret: store.webhookSecret, apiKey: store.apiKey, ownerEmail: owner.email }, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
