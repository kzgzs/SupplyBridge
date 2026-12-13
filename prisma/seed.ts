// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
/**
 * 第 1 步种子数据：平台管理员、两个租户、商城、供应商、商品映射、
 * 一张销售订单拆成两张供应商采购单（含价格冻结）、物流、库存、Webhook、审计。
 * 运行：pnpm db:seed（tsx 执行；开发环境先清空再重建，保证幂等）
 */
import { PrismaClient, Prisma, type TenantRole } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const prisma = new PrismaClient();

// 使用 Node 内置 scrypt 做密码哈希，第 2 步将统一为正式认证服务的同一算法
function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

const D = (v: string | number) => new Prisma.Decimal(v);

async function wipe() {
  // 子表 -> 父表顺序删除
  await prisma.auditLog.deleteMany();
  await prisma.webhookEvent.deleteMany();
  await prisma.shipment.deleteMany();
  await prisma.purchaseOrderItem.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.inventorySnapshot.deleteMany();
  await prisma.productMapping.deleteMany();
  await prisma.supplierProduct.deleteMany();
  await prisma.productSku.deleteMany();
  await prisma.product.deleteMany();
  await prisma.integrationAccount.deleteMany();
  await prisma.store.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.tenantMember.deleteMany();
  await prisma.user.deleteMany();
  await prisma.tenant.deleteMany();
}

async function seed() {
  await wipe();

  // ---------- 平台租户 + 平台管理员 ----------
  const platform = await prisma.tenant.create({
    data: {
      name: 'SupplyBridge 平台',
      status: 'ACTIVE',
      planId: 'platform',
      members: {
        create: {
          role: 'PLATFORM_ADMIN' as TenantRole,
          user: {
            create: {
              email: 'admin@supplybridge.test',
              passwordHash: hashPassword('Admin12345'),
              name: '平台管理员',
            },
          },
        },
      },
    },
    include: { members: true },
  });

  const mkUser = (email: string, name: string, pwd: string) =>
    prisma.user.create({
      data: { email, name, passwordHash: hashPassword(pwd) },
    });

  // ---------- 租户 A：演示服饰商家 ----------
  const tenantA = await prisma.tenant.create({
    data: { name: '演示服饰店', status: 'ACTIVE', planId: 'standard' },
  });
  const ownerA = await mkUser('owner-a@demo.test', '服饰店老板', 'Owner12345');
  await prisma.tenantMember.create({
    data: { tenantId: tenantA.id, userId: ownerA.id, role: 'MERCHANT_ADMIN' },
  });

  const storeA = await prisma.store.create({
    data: {
      tenantId: tenantA.id,
      platform: 'WOOCOMMERCE',
      externalId: 'wc-store-001',
      name: '服饰店 WooCommerce 商城',
      currency: 'CNY',
      webhookSecret: 'cs_demo_wh_secret_a',
    },
  });
  await prisma.integrationAccount.create({
    data: {
      tenantId: tenantA.id,
      storeId: storeA.id,
      provider: 'WOOCOMMERCE',
      encryptedCredentials: 'enc:wc_ck_cs_demo_a',
    },
  });
  // 演示 1688 采购账号（演示链路用；真实上线请在后台换绑真实授权）
  const alibabaAccountA = await prisma.integrationAccount.create({
    data: {
      tenantId: tenantA.id,
      storeId: storeA.id,
      provider: 'ALIBABA_1688',
      encryptedCredentials: 'enc:demo_alibaba_a',
      status: 'ACTIVE',
    },
  });

  // 两个供应商（演示拆单）
  const supplierEast = await prisma.supplier.create({
    data: {
      tenantId: tenantA.id,
      code: 'SUP-EAST',
      name: '华东仓储供应商',
      contactName: '东仓联系人',
      contactEmail: 'east@supplier.test',
      settings: { alibaba1688: { accountId: alibabaAccountA.id, allowedModes: ['GENERAL', 'FENXIAO'] } },
    },
  });
  const supplierSouth = await prisma.supplier.create({
    data: {
      tenantId: tenantA.id,
      code: 'SUP-SOUTH',
      name: '华南仓储供应商',
      contactName: '南仓联系人',
      contactEmail: 'south@supplier.test',
      settings: { alibaba1688: { accountId: alibabaAccountA.id, allowedModes: ['GENERAL', 'FENXIAO'] } },
    },
  });

  // 供应商账号（绑定各自供应商）
  const suppEastUser = await mkUser('supp-east@demo.test', '华东仓账号', 'Supplier123');
  await prisma.tenantMember.create({
    data: {
      tenantId: tenantA.id,
      userId: suppEastUser.id,
      role: 'SUPPLIER_USER',
      supplierId: supplierEast.id,
    },
  });
  const suppSouthUser = await mkUser('supp-south@demo.test', '华南仓账号', 'Supplier123');
  await prisma.tenantMember.create({
    data: {
      tenantId: tenantA.id,
      userId: suppSouthUser.id,
      role: 'SUPPLIER_USER',
      supplierId: supplierSouth.id,
    },
  });

  // 商品与 SKU
  const product = await prisma.product.create({
    data: {
      tenantId: tenantA.id,
      storeId: storeA.id,
      externalId: 'p-1001',
      title: '基础款纯棉 T 恤',
      skus: {
        create: [
          { tenantId: tenantA.id, externalSku: 'TS-RED-M', attributes: { color: '红', size: 'M' } },
          { tenantId: tenantA.id, externalSku: 'TS-BLUE-M', attributes: { color: '蓝', size: 'M' } },
        ],
      },
    },
    include: { skus: true },
  });
  const skuRed = product.skus.find((s) => s.externalSku === 'TS-RED-M')!;
  const skuBlue = product.skus.find((s) => s.externalSku === 'TS-BLUE-M')!;

  // 供货商品：红 T 由华东仓供，蓝 T 由华南仓供
  const spEast = await prisma.supplierProduct.create({
    data: {
      tenantId: tenantA.id,
      supplierId: supplierEast.id,
      externalProductId: 'EAST-TS-RED',
      title: '纯棉 T 恤 红 M',
      costPrice: D('35.0000'),
      currency: 'CNY',
      minOrderQty: 1,
    },
  });
  const spSouth = await prisma.supplierProduct.create({
    data: {
      tenantId: tenantA.id,
      supplierId: supplierSouth.id,
      externalProductId: 'SOUTH-TS-BLUE',
      title: '纯棉 T 恤 蓝 M',
      costPrice: D('36.5000'),
      currency: 'CNY',
      minOrderQty: 1,
    },
  });

  // 商品映射（含优先级、安全库存、最高采购价）
  await prisma.productMapping.create({
    data: {
      tenantId: tenantA.id,
      skuId: skuRed.id,
      supplierProductId: spEast.id,
      priority: 1,
      safetyStock: 10,
      maxPurchasePrice: D('40.0000'),
      externalSpecId: 'SPEC-EAST-RED-M',
      externalSkuId: 'SKU-EAST-RED-M',
    },
  });
  await prisma.productMapping.create({
    data: {
      tenantId: tenantA.id,
      skuId: skuBlue.id,
      supplierProductId: spSouth.id,
      priority: 1,
      safetyStock: 10,
      maxPurchasePrice: D('40.0000'),
      externalSpecId: 'SPEC-SOUTH-BLUE-M',
      externalSkuId: 'SKU-SOUTH-BLUE-M',
    },
  });

  // 库存快照
  await prisma.inventorySnapshot.create({
    data: {
      tenantId: tenantA.id,
      supplierProductId: spEast.id,
      quantity: 120,
      trustStatus: 'TRUSTED',
      source: 'manual_sync',
      observedAt: new Date(),
    },
  });
  await prisma.inventorySnapshot.create({
    data: {
      tenantId: tenantA.id,
      supplierProductId: spSouth.id,
      quantity: 0,
      trustStatus: 'TRUSTED',
      source: 'manual_sync',
      observedAt: new Date(),
    },
  });

  // ---------- 销售订单：红 T x2 + 蓝 T x3 ----------
  const order = await prisma.order.create({
    data: {
      tenantId: tenantA.id,
      storeId: storeA.id,
      externalOrderId: 'wc-order-90001',
      orderNumber: 'ORD-90001',
      status: 'PROCESSING',
      currency: 'CNY',
      totalSaleAmount: D('298.5000'),
      customerRef: 'cust_****',
      shippingAddress: {
        receiverName: '张三',
        phone: '13800000000',
        provinceName: '河南省',
        cityName: '南阳市',
        districtName: '卧龙区',
        detailAddress: '某路1号',
        postcode: '473000',
      },
      placedAt: new Date(),
    },
  });
  const itemRed = await prisma.orderItem.create({
    data: {
      tenantId: tenantA.id,
      orderId: order.id,
      skuId: skuRed.id,
      quantity: 2,
      salePrice: D('59.9000'),
      currency: 'CNY',
      titleSnapshot: '纯棉 T 恤 红 M',
      lineTotal: D('119.8000'),
    },
  });
  const itemBlue = await prisma.orderItem.create({
    data: {
      tenantId: tenantA.id,
      orderId: order.id,
      skuId: skuBlue.id,
      quantity: 3,
      salePrice: D('59.9000'),
      currency: 'CNY',
      titleSnapshot: '纯棉 T 恤 蓝 M',
      lineTotal: D('178.7000'),
    },
  });

  // ---------- 拆单：两张采购单，采购价在此冻结 ----------
  const poEast = await prisma.purchaseOrder.create({
    data: {
      tenantId: tenantA.id,
      orderId: order.id,
      supplierId: supplierEast.id,
      status: 'SHIPPED',
      currency: 'CNY',
      totalCost: D('70.0000'),
      frozenAt: new Date(),
      acceptedAt: new Date(),
      shippedAt: new Date(),
      items: {
        create: {
          tenantId: tenantA.id,
          orderItemId: itemRed.id,
          supplierProductId: spEast.id,
          quantity: 2,
          costPrice: D('35.0000'),
          currency: 'CNY',
          lineCost: D('70.0000'),
        },
      },
    },
  });
  const poSouth = await prisma.purchaseOrder.create({
    data: {
      tenantId: tenantA.id,
      orderId: order.id,
      supplierId: supplierSouth.id,
      status: 'PENDING_ACCEPTANCE',
      currency: 'CNY',
      totalCost: D('109.5000'),
      frozenAt: new Date(),
      items: {
        create: {
          tenantId: tenantA.id,
          orderItemId: itemBlue.id,
          supplierProductId: spSouth.id,
          quantity: 3,
          costPrice: D('36.5000'),
          currency: 'CNY',
          lineCost: D('109.5000'),
        },
      },
    },
  });

  // 华东仓采购单已发货
  await prisma.shipment.create({
    data: {
      tenantId: tenantA.id,
      purchaseOrderId: poEast.id,
      carrier: '顺丰速运',
      trackingNumber: 'SF1234567890',
      status: 'SHIPPED',
      shippedAt: new Date(),
    },
  });

  // 订单接收的 Webhook 事件（已验签、已处理）
  await prisma.webhookEvent.create({
    data: {
      tenantId: tenantA.id,
      storeId: storeA.id,
      eventId: 'wc_evt_90001_created',
      topic: 'order.created',
      payload: { externalOrderId: 'wc-order-90001' },
      signatureValid: true,
      status: 'PROCESSED',
      processedAt: new Date(),
      receivedAt: new Date(),
    },
  });

  await prisma.auditLog.create({
    data: {
      tenantId: tenantA.id,
      actorId: ownerA.id,
      action: 'purchase_order.auto_dispatched',
      resourceType: 'order',
      targetId: order.id,
      metadata: { purchaseOrderCount: 2 },
    },
  });

  // ---------- 租户 B：用于租户隔离验证（独立数据） ----------
  const tenantB = await prisma.tenant.create({
    data: { name: '另一家数码店', status: 'ACTIVE', planId: 'standard' },
  });
  const ownerB = await mkUser('owner-b@demo.test', '数码店老板', 'Owner12345');
  await prisma.tenantMember.create({
    data: { tenantId: tenantB.id, userId: ownerB.id, role: 'MERCHANT_ADMIN' },
  });
  const storeB = await prisma.store.create({
    data: {
      tenantId: tenantB.id,
      platform: 'WOOCOMMERCE',
      externalId: 'wc-store-002',
      name: '数码店 WooCommerce 商城',
      currency: 'CNY',
    },
  });
  await prisma.order.create({
    data: {
      tenantId: tenantB.id,
      storeId: storeB.id,
      externalOrderId: 'wc-order-b-0001',
      orderNumber: 'ORD-B-0001',
      status: 'PAID',
      currency: 'CNY',
      totalSaleAmount: D('999.0000'),
    },
  });

  console.log('种子完成：');
  console.log(`  平台租户=${platform.id} 管理员=admin@supplybridge.test / Admin12345`);
  console.log(`  租户A=${tenantA.name} 订单=${order.orderNumber} 拆分为 2 张采购单`);
  console.log(`  租户B=${tenantB.name}（用于隔离测试）`);
}

seed()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
