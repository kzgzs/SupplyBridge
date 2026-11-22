// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据：prisma/seed.ts 库存快照写法、prisma/schema.prisma InventorySnapshot。
// 原文件事故清零，按契约重写。用途：为指定供货商品写入可信库存快照（第4阶段演示）。
// 运行：pnpm exec tsx tools/seed-phase4-inventory.ts <supplierProductId> [quantity=100]
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
  const spId = process.argv[2];
  const qty = Number(process.argv[3] ?? 100);
  if (!spId) throw new Error('用法: seed-phase4-inventory.ts <supplierProductId> [quantity]');
  const sp = await prisma.supplierProduct.findUniqueOrThrow({ where: { id: spId } });
  const snap = await prisma.inventorySnapshot.create({ data: { tenantId: sp.tenantId, supplierProductId: spId, quantity: qty, trustStatus: 'TRUSTED', source: 'manual_sync', observedAt: new Date() } });
  console.log(`库存快照已写入 ${snap.id} quantity=${qty}`);
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
