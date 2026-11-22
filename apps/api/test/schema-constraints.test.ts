// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { PrismaClient, Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const prisma = new PrismaClient();

const DUP_MEMBER_EMAIL = 'dup-member@t.test';

// 断言为 Prisma 唯一约束错误
const expectUniqueViolation = async (fn: () => Promise<unknown>) => {
  await expect(fn()).rejects.toMatchObject({
    code: 'P2002',
  } as Partial<Prisma.PrismaClientKnownRequestError>);
};

// 在临时租户中搭建完整链路（结束后级联删除，不污染种子数据）
async function buildFixture(suffix: string) {
  const tenant = await prisma.tenant.create({
    data: { name: `测试租户-${suffix}`, status: 'ACTIVE' },
  });
  const store = await prisma.store.create({
    data: {
      tenantId: tenant.id,
      platform: 'WOOCOMMERCE',
      externalId: `store-${suffix}`,
      name: '测试商城',
      currency: 'CNY',
    },
  });
  const supplier = await prisma.supplier.create({
    data: { tenantId: tenant.id, code: `SUP-${suffix}`, name: '测试供应商' },
  });
  const product = await prisma.product.create({
    data: {
      tenantId: tenant.id,
      storeId: store.id,
      externalId: `prod-${suffix}`,
      title: '测试商品',
      skus: {
        create: { tenantId: tenant.id, externalSku: `SKU-${suffix}` },
      },
    },
    include: { skus: true },
  });
  const sp = await prisma.supplierProduct.create({
    data: {
      tenantId: tenant.id,
      supplierId: supplier.id,
      externalProductId: `SP-${suffix}`,
      title: '测试供货商品',
      costPrice: new Prisma.Decimal('35.0000'),
      currency: 'CNY',
    },
  });
  const order = await prisma.order.create({
    data: {
      tenantId: tenant.id,
      storeId: store.id,
      externalOrderId: `ord-${suffix}`,
      status: 'PAID',
      currency: 'CNY',
    },
  });
  const orderItem = await prisma.orderItem.create({
    data: {
      tenantId: tenant.id,
      orderId: order.id,
      skuId: product.skus[0].id,
      quantity: 1,
      salePrice: new Prisma.Decimal('59.9000'),
      currency: 'CNY',
      titleSnapshot: '测试商品',
      lineTotal: new Prisma.Decimal('59.9000'),
    },
  });
  const po = await prisma.purchaseOrder.create({
    data: {
      tenantId: tenant.id,
      orderId: order.id,
      supplierId: supplier.id,
      status: 'PENDING_ACCEPTANCE',
      currency: 'CNY',
      totalCost: new Prisma.Decimal('35.0000'),
      frozenAt: new Date(),
      items: {
        create: {
          tenantId: tenant.id,
          orderItemId: orderItem.id,
          supplierProductId: sp.id,
          quantity: 1,
          costPrice: new Prisma.Decimal('35.0000'),
          currency: 'CNY',
          lineCost: new Prisma.Decimal('35.0000'),
        },
      },
    },
    include: { items: true },
  });
  return { tenant, store, supplier, product, sp, order, orderItem, po };
}

describe('第1步 数据库关键约束', () => {
  let fx: Awaited<ReturnType<typeof buildFixture>>;

  beforeAll(async () => {
    fx = await buildFixture('constraint');
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { name: { startsWith: '测试租户-' } } });
    await prisma.user.deleteMany({ where: { email: DUP_MEMBER_EMAIL } });
    await prisma.$disconnect();
  });

  // 1. 唯一约束
  it('同租户同平台同外部商城ID不可重复接入', async () => {
    await expectUniqueViolation(() =>
      prisma.store.create({
        data: {
          tenantId: fx.tenant.id,
          platform: 'WOOCOMMERCE',
          externalId: fx.store.externalId,
          name: '重复商城',
        },
      }),
    );
  });

  it('同商城同外部订单号不可重复落库（Webhook 幂等兜底）', async () => {
    await expectUniqueViolation(() =>
      prisma.order.create({
        data: {
          tenantId: fx.tenant.id,
          storeId: fx.store.id,
          externalOrderId: fx.order.externalOrderId,
          status: 'PAID',
        },
      }),
    );
  });

  it('同商城同事件ID不可重复入库（Webhook 防重放）', async () => {
    const payload = {
      tenantId: fx.tenant.id,
      storeId: fx.store.id,
      eventId: 'evt-dup',
      topic: 'order.created',
    };
    await prisma.webhookEvent.create({ data: payload });
    await expectUniqueViolation(() => prisma.webhookEvent.create({ data: { ...payload } }));
  });

  it('同一用户在同一租户不可重复成为成员', async () => {
    const user = await prisma.user.create({
      data: { email: DUP_MEMBER_EMAIL, passwordHash: 'x' },
    });
    await prisma.tenantMember.create({
      data: { tenantId: fx.tenant.id, userId: user.id, role: 'MERCHANT_STAFF' },
    });
    await expectUniqueViolation(() =>
      prisma.tenantMember.create({
        data: { tenantId: fx.tenant.id, userId: user.id, role: 'MERCHANT_STAFF' },
      }),
    );
  });

  it('一张销售订单对同一供应商不可重复生成采购单', async () => {
    await expectUniqueViolation(() =>
      prisma.purchaseOrder.create({
        data: {
          tenantId: fx.tenant.id,
          orderId: fx.order.id,
          supplierId: fx.supplier.id,
          status: 'DRAFT',
          totalCost: new Prisma.Decimal('1'),
        },
      }),
    );
  });

  // 2. 租户隔离
  it('租户 B 无法按租户归属读取租户 A 的订单', async () => {
    const tenantA = await prisma.tenant.findFirstOrThrow({ where: { name: '演示服饰店' } });
    const tenantB = await prisma.tenant.findFirstOrThrow({ where: { name: '另一家数码店' } });
    const orderA = await prisma.order.findFirstOrThrow({
      where: { tenantId: tenantA.id, orderNumber: 'ORD-90001' },
    });

    // 即便知道 A 的订单 ID，带租户 B 的 tenantId 过滤也查不到
    const leaked = await prisma.order.findFirst({
      where: { id: orderA.id, tenantId: tenantB.id },
    });
    expect(leaked).toBeNull();

    // 各自列表互不可见
    const ordersA = await prisma.order.findMany({ where: { tenantId: tenantA.id } });
    const ordersB = await prisma.order.findMany({ where: { tenantId: tenantB.id } });
    expect(ordersA.every((o) => o.tenantId === tenantA.id)).toBe(true);
    expect(ordersB.some((o) => o.id === orderA.id)).toBe(false);
  });

  // 3. 供应商归属校验
  it('供应商账号只能看到分配给自己的采购单', async () => {
    const east = await prisma.supplier.findFirstOrThrow({ where: { code: 'SUP-EAST' } });
    const south = await prisma.supplier.findFirstOrThrow({ where: { code: 'SUP-SOUTH' } });
    const eastMember = await prisma.tenantMember.findFirstOrThrow({
      where: { role: 'SUPPLIER_USER', supplierId: east.id },
    });

    // 后端按“成员所属租户 + 绑定供应商”做归属过滤
    const visible = await prisma.purchaseOrder.findMany({
      where: { tenantId: eastMember.tenantId, supplierId: eastMember.supplierId },
    });
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.every((po) => po.supplierId === east.id)).toBe(true);

    // 尝试越权读取华南仓采购单
    const southPo = await prisma.purchaseOrder.findFirstOrThrow({
      where: { supplierId: south.id },
    });
    const cross = await prisma.purchaseOrder.findFirst({
      where: { id: southPo.id, tenantId: eastMember.tenantId, supplierId: eastMember.supplierId },
    });
    expect(cross).toBeNull();
  });

  // 4. 销售价与采购价分离
  it('销售价与采购价是独立字段，不互相覆盖', async () => {
    const tenantA = await prisma.tenant.findFirstOrThrow({ where: { name: '演示服饰店' } });
    const order = await prisma.order.findFirstOrThrow({
      where: { tenantId: tenantA.id, orderNumber: 'ORD-90001' },
      include: { items: true, purchaseOrders: { include: { items: true } } },
    });
    const redSale = order.items.find((i) => i.titleSnapshot.includes('红'))!;
    const redCost = order.purchaseOrders
      .flatMap((p) => p.items)
      .find((i) => i.costPrice.equals('35.0000'))!;
    expect(redSale.salePrice.equals('59.9000')).toBe(true);
    expect(redCost.costPrice.equals('35.0000')).toBe(true);
    expect(redSale.salePrice.equals(redCost.costPrice)).toBe(false);
  });

  // 5. 采购价在下单时冻结
  it('供货价上涨后，历史采购单成本不被修改', async () => {
    // 临时链路：采购价 35 已冻结进采购明细
    const frozen = fx.po.items[0].costPrice;
    // 供应商后续调价到 99
    await prisma.supplierProduct.update({
      where: { id: fx.sp.id },
      data: { costPrice: new Prisma.Decimal('99.0000') },
    });
    const historical = await prisma.purchaseOrderItem.findUniqueOrThrow({
      where: { id: fx.po.items[0].id },
    });
    expect(historical.costPrice.equals(frozen)).toBe(true);
    expect(historical.costPrice.equals('99.0000')).toBe(false);
  });

  // 6. 一销售单拆多采购单
  it('一张销售订单可拆分给多个供应商，分别成采购单', async () => {
    const tenantA = await prisma.tenant.findFirstOrThrow({ where: { name: '演示服饰店' } });
    const order = await prisma.order.findFirstOrThrow({
      where: { tenantId: tenantA.id, orderNumber: 'ORD-90001' },
      include: { purchaseOrders: true },
    });
    expect(order.purchaseOrders.length).toBe(2);
    const suppliers = new Set(order.purchaseOrders.map((p) => p.supplierId));
    expect(suppliers.size).toBe(2);
  });
});
