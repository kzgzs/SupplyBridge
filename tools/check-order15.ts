// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
 const orders=await prisma.order.findMany({where:{externalOrderId:'15'},include:{purchaseOrders:true}});
 console.log(JSON.stringify(orders,null,2));
}
main().catch(e=>{console.error(e);process.exit(1)}).finally(()=>prisma.$disconnect());
