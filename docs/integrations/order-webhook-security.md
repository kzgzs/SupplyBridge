<!-- REBUILT (Route B) — 依据 apps/api/src/webhooks/webhook-protocol.ts、webhook-nonce.service.ts、
webhooks.controller.ts、order-ingestion.service.ts（原件）、阶段提示词 https://zy.djkz.top/zy/9935/（第37/49/50阶段）。
原文件事故清零，按已恢复源码契约重写。 -->
# 订单 Webhook 安全协议（插件 → SaaS，v2）

## 方向与区分
插件 → SaaS 订单入口，与 1688 Bridge（SaaS → 插件）方向相反、密钥共享但 Canonical 不同，
**不得混用同一组向量**。TS 与 PHP 双端对同一份 order-webhook-vectors.json 产出逐字节一致结果。

## 协议常量（集中定义，禁止在 Controller/Service 另写硬编码）
- 版本：`SB-ORDER-WEBHOOK-V2`（Canonical 第一段兼请求头值）。
- 时间戳窗口：过去/未来各 300 秒（ORDER_WEBHOOK_TIMESTAMP_WINDOW_SECONDS）。
- Nonce 持久化有效期：900 秒（ORDER_WEBHOOK_NONCE_TTL_SECONDS）；过期 Nonce 可清理，业务事件记录不清理。

## 请求头（沿用 X-SupplyBridge-* 体系）
- `x-supplybridge-protocol`
- `x-supplybridge-timestamp`
- `x-supplybridge-nonce`
- `x-supplybridge-signature`
- `x-supplybridge-api-key`

## Canonical 八段换行拼接（顺序为契约一部分，双端禁止各自调整）
```
version \n method \n path \n tenantId \n storeId \n timestamp \n nonce \n bodyHash
```
- bodyHash = SHA-256(**实际接收的原始请求体**) hex，禁止把 JSON 重新序列化后再算。
- signature = `sha256=` + HMAC-SHA256(**商店自己的 webhookSecret**, canonical) hex，禁止平台统一密钥。
- 验签：常量时间比较 timingSafeEqual，兼容带/不带 `sha256=` 前缀。

## 时间戳校验（now 由调用方注入，便于固定时间边界测试）
- 缺失/空 → WEBHOOK_TIMESTAMP_MISSING
- 非 `/^[1-9][0-9]{9}$/`（10位 Unix 秒）→ WEBHOOK_TIMESTAMP_INVALID
- 超出 ±300 秒 → WEBHOOK_TIMESTAMP_EXPIRED
不伪造事件时间。

## Nonce 防重放
- 格式白名单：`/^[0-9a-fA-F-]{8,64}$/`（与 PHP 执行器一致）。
- 持久化幂等：webhook_nonces 表记录已用 Nonce（TTL 900s），重复 Nonce 拒绝。
- 业务幂等：eventId 确定性（第52阶段），同一事件重复投递不重复处理。

## 入口路径
`POST /api/v1/webhooks/{tenantId}/{storeId}/orders`。
api-key 校验失败返回 401；验签/时间戳/Nonce 失败关闭。原始 body 经边缘网关 `proxy_request_buffering off` 透传。

## 维护
webhook-maintenance.service 周期清理过期 Nonce（不清理业务事件记录）。
