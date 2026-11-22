# 数据库设计文档（SupplyBridge）

第 1 步落地，基于 PostgreSQL + Prisma。模型源文件：`prisma/schema.prisma`，迁移目录：`prisma/migrations/`。

## 1. 分层与表清单（18 张业务表）

```
tenants 租户
├── users / tenant_members        用户与租户成员（角色、供应商绑定）
├── stores                        接入的商城
├── integration_accounts          平台授权凭据（加密）
├── products / product_skus       商城商品与规格
├── suppliers                     供应商
│   └── supplier_products         供货商品与采购价
│        ├── product_mappings     商城 SKU ↔ 供货商品 映射
│        └── inventory_snapshots  库存快照
├── orders / order_items          销售订单与明细（顾客付了多少钱）
├── purchase_orders / purchase_order_items   采购订单与明细（向供应商付多少钱）
│   └── shipments                 物流发货
├── webhook_events                商城事件（验签、幂等）
└── audit_logs                    审计
```

| 分组 | 表 | 说明 |
|---|---|---|
| 身份/租户 | tenants, users, tenant_members | 用户跨租户复用，成员关系带角色 |
| 接入 | stores, integration_accounts | 商城连接与加密凭据 |
| 商品 | products, product_skus, suppliers, supplier_products, product_mappings, inventory_snapshots | 商城 SKU 与多供应商供货映射 |
| 交易 | orders, order_items, purchase_orders, purchase_order_items, shipments | 销售/采购分离 + 拆单 + 物流 |
| 系统 | webhook_events, audit_logs | 幂等、防重放、审计 |

> 售后、合同、订阅、用量、价格历史、退款、同步任务等表在第 5/7 步按业务增量引入，本步不提前建空表。

## 2. 三条不可违反的规则

1. **销售与采购分开**：`order_items.sale_price` 记录顾客成交价，`purchase_order_items.cost_price` 记录采购成本；两者独立，禁止用采购价覆盖销售价。
2. **采购价在下单时冻结**：采购单创建时把成本写入 `purchase_order_items.cost_price` 与 `purchase_orders.total_cost`（`frozen_at` 记录冻结时间）；之后 `supplier_products.cost_price` 调整不影响历史采购单。
3. **每条记录必须经租户/资源校验**：所有租户业务表都带 `tenant_id` 并建索引；查询必须带 `tenant_id`。供应商用户在 `tenant_members.supplier_id` 绑定供应商，访问采购单时额外校验 `purchase_orders.supplier_id` 与该绑定一致。

## 3. 通用约定

- 主键：所有表 `id UUID`（`@db.Uuid`，默认 `uuid()`）。
- 时间：统一 `created_at` / `updated_at`（`updated_at` 自动更新）。
- 金额：`Decimal(14,4)`，禁止浮点；每行金额配套 `currency`（ISO 4217，如 `CNY`），不假设全局单一币种。
- 数量：整数 `Int`。
- 列命名：数据库使用 snake_case（`@map`），Prisma 字段使用 camelCase。
- 枚举：租户/用户/角色/商城/供应商/订单/采购单/物流/Webhook 状态均为 PostgreSQL enum，状态机非法值在数据库层即被拒绝。

## 4. 关键唯一约束与索引

| 约束 | 表 | 作用 |
|---|---|---|
| `(tenant_id, platform, external_id)` | stores | 同一外部商城不可重复接入 |
| `(store_id, external_id)` | products | 商城商品唯一 |
| `(product_id, external_sku)` | product_skus | 规格唯一 |
| `(tenant_id, code)` | suppliers | 供应商编码租户内唯一 |
| `(supplier_id, external_product_id)` | supplier_products | 供货商品唯一 |
| `(sku_id, supplier_product_id)` | product_mappings | 同一对 SKU 映射只建一条 |
| `(store_id, external_order_id)` | orders | 外部订单唯一（幂等兜底） |
| `(order_id, supplier_id)` | purchase_orders | 一单对同一供应商仅一张采购单；不同供应商 = 拆单 |
| `(purchase_order_id, order_item_id)` | purchase_order_items | 采购明细不重复对应销售明细 |
| `(purchase_order_id, tracking_number)` | shipments | 运单号不重复录入 |
| `(store_id, event_id)` | webhook_events | 平台事件 ID 唯一（防重放） |
| `(tenant_id, user_id)` | tenant_members | 成员关系唯一 |

常用索引：`tenant_id`（各业务表）、`orders(tenant_id,status)`、`purchase_orders(tenant_id,supplier_id,status)`、`inventory_snapshots(supplier_product_id,observed_at)`、`audit_logs(tenant_id,created_at)`。

外键策略：租户/订单/采购单等聚合根删除时级联删除其子表；供应商、SKU 等被引用对象删除按 `SetNull` 或限制处理（见 schema 中 `onDelete`）。生产环境后续可评估 PostgreSQL RLS，但 RLS 不替代应用层授权。

## 5. 核心关系：自动推单与拆单

```
Store ──< Order ──< OrderItem >── ProductSku <── ProductMapping ──> SupplierProduct ── Supplier
                    │                                                          │
                    └──< PurchaseOrder(supplier) ──< PurchaseOrderItem ────────┘
                              └──< Shipment
```

- 一个 `Order` 可产生多个 `PurchaseOrder`（按供应商拆分）。
- 每个 `PurchaseOrderItem` 回指其来源 `OrderItem`，保证可追溯。
- 供应商通过 `TenantMember.supplier_id` 与 `PurchaseOrder.supplier_id` 做归属校验。

## 6. 凭据与隐私

- `integration_accounts.encrypted_credentials` 存密文，应用层负责加解密，禁止进入普通业务响应或日志。
- 订单只保留脱敏客户引用 `customer_ref` 与必要履约字段；供应商仅看到自己采购单中的履约信息。

## 7. 常用命令

```bash
pnpm db:migrate     # 生成并应用迁移（开发）
pnpm db:deploy      # 生产环境仅应用已存在迁移
pnpm db:generate    # 生成 Prisma Client
pnpm db:seed        # 写入测试种子（先清空再重建）
pnpm db:reset       # 重置数据库并重新迁移+种子
pnpm db:studio      # 可视化查看数据
```

约束测试：`pnpm --filter @supplybridge/api test`（含健康检查与 10 项关键约束测试）。

## 8. 种子账号（仅本地开发）

| 角色 | 账号 | 密码 |
|---|---|---|
| 平台管理员 | admin@supplybridge.test | Admin12345 |
| 商家管理员（租户A） | owner-a@demo.test | Owner12345 |
| 华东供应商账号 | supp-east@demo.test | Supplier123 |
| 华南供应商账号 | supp-south@demo.test | Supplier123 |
| 商家管理员（租户B） | owner-b@demo.test | Owner12345 |

密码使用 Node 内置 `scrypt` 加盐哈希，非明文；第 2 步将统一为正式认证服务。
