// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { PrismaClient } from '@prisma/client';
const p = new PrismaClient();
async function main() {
const orders = await p.order.findMany({
  where: { tenantId: 'fbbbfbd2-1924-4dd9-8035-ee9abba08e08' },
  include: { purchaseOrders: true },
});
console.log(JSON.stringify(orders, null, 2));
await p.$disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
