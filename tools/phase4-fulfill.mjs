// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据：apps/api/src 发货/履约接口契约、order-fulfillment.e2e-spec.ts 闭环、
// 阶段提示词 https://zy.djkz.top/zy/9935/ 第4阶段。原文件事故清零，按契约重写。
// 用途：以商家身份登录并对指定采购单触发发货（演示第4阶段履约闭环）。
// 运行：node tools/phase4-fulfill.mjs <email> <password> <purchaseOrderId> [carrier] [trackingNumber]
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000/api/v1';
const [email, password, poId, carrier = '顺丰速运', tracking = `SF${Date.now()}`] = process.argv.slice(2);
if (!email || !password || !poId) { console.error('用法: phase4-fulfill.mjs <email> <password> <purchaseOrderId> [carrier] [trackingNumber]'); process.exit(1); }
const login = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
if (!login.ok) { console.error('登录失败', login.status, await login.text()); process.exit(1); }
const { accessToken } = await login.json();
const res = await fetch(`${BASE}/purchase-orders/${poId}/ship`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ carrier, trackingNumber: tracking }) });
console.log('发货响应', res.status, await res.text());
process.exit(res.ok ? 0 : 1);
