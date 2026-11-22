<!-- REBUILT (Route B) — 依据 apps/api/src/integrations/connectors/alibaba-1688/*（原件）、
credential-crypto.service.ts、alibaba-account-router.service.ts、connector-sdk.ts、
阶段提示词 https://zy.djkz.top/zy/9935/ A3（第31/33/35/36阶段）与总规划 https://zy.djkz.top/zy/9926/。
原文件事故清零，按已恢复源码契约重写。 -->
# 1688 商家自配置连接器（Bridge 模式）

## 架构决策（必须延续）
- 第30阶段后不再以「统一 1688 服务商授权」为开发前提。
- 第31阶段确定**商家自配置 Bridge 模式**：商家按自身情况配置 1688 账号与授权凭据。
- 无真实授权时只能使用 MOCK（source=`MOCK_1688_LOCAL`）；真实本地执行 source=`ALIBABA_1688_LOCAL`。
- `GENERAL` 与 `FENXIAO` 两种业务模式必须分开；createPurchaseOrder 必填 mode，插件端白名单失败关闭。
- SaaS 侧不提供任何启用真实采购的开关，门禁 `liveProcurementEnabled` 恒为 false。

## 调用方向与 endpoint
SaaS → 商家 WordPress 插件：`POST {baseUrl}/wp-json/supplybridge/v1/alibaba-executor`。
传输安全：生产必须 HTTPS；仅非生产且 localhost/127.0.0.1/::1 允许 HTTP。禁止跨域重定向（redirect:'manual'，3xx 直接阻止）。超时默认 15s（AbortController）。

## 签名协议（SaaS → 插件，与订单 Webhook 方向相反、Canonical 不同，不可混用向量）
Canonical 八段换行拼接（顺序为契约一部分）：
```
method \n path \n host \n tenantId \n storeId \n timestamp \n nonce \n bodyHash
```
- bodyHash = SHA-256(原始请求体 JSON 字符串) hex。
- signature = `sha256=` + HMAC-SHA256(webhookSecret, canonical) hex。
- 请求头：`X-SB-Timestamp`（Unix 秒）、`X-SB-Nonce`（randomUUID）、`X-SB-Tenant`、`X-SB-Store`、`X-SB-Signature`、`Content-Type: application/json`。
- TS 与 PHP 双端对同一份固定向量（alibaba-purchase-vectors.json）产出逐字节一致结果。

## Bridge Action 集合
capabilities / gateStatus / testConnection / getOfferDetail / getOfferSkus / queryInventory / previewOrder / createPurchaseOrder / getPurchaseOrderStatus / cancelPurchaseOrder / fetchShipment。

## 请求/响应模型
请求 AlibabaBridgeRequest：action、tenantId/storeId/supplierId/supplierProductId、idempotencyKey、offerId/specId/quantity、mode（GENERAL/FENXIAO）、fenxiaoRelationship（含资格三态）、preview、createItems。
响应 AlibabaBridgeResponse：ok、source（MOCK_1688_LOCAL/ALIBABA_1688_LOCAL）、result、errorCode、error、retryable、checkedAt。

## 门禁状态模型（只读）
AlibabaGateState：MOCK / LIVE_DISABLED / NOT_CONFIGURED / CREDENTIAL_UNVERIFIED / CREDENTIAL_INVALID / TAMPERED_MODE_FAIL_CLOSED。
- 单商店视图 scope=STORE（显式 storeId）。
- 租户聚合视图 scope=TENANT_AGGREGATE：逐商店枚举租户内全部 WooCommerce 商店，绝不 findFirst 静默取第一个；顶层 state 按最保守优先级收敛：
  TAMPERED_MODE_FAIL_CLOSED > CREDENTIAL_INVALID > NOT_CONFIGURED > CREDENTIAL_UNVERIFIED > LIVE_DISABLED > MOCK。

## 凭据安全（第33/35阶段）
- AppSecret AES-256-GCM 加密（OAUTH_CREDENTIALS_KEY），密钥不返回前端，日志脱敏。
- HMAC + 时间戳 + Nonce + 租户上下文验证。
- Nonce 生命周期、持久化幂等、未知采购结果处理（不得伪造真实成功）、租户校验。

## 账号路由与绑定
- 商店级账号绑定优先于租户级默认账号（alibaba-account-router.service）。
- 租户级账号共享开关 sharedAcrossStores；商店级账号不参与共享。
- 绑定管理仅 MERCHANT_ADMIN 可操作。

## MOCK 纪律
无真实平台授权时只能 MOCK，不得把 MOCK 结果伪装成真实平台成功。
