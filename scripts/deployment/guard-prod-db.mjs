#!/usr/bin/env node
// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) — 依据：根 package.json 的 db:migrate/db:seed/db:reset 前置调用约定、
// apps/api/Dockerfile「runtime 不执行 migrate/seed/reset，数据库变更由运维独立操作」注释、
// 总体规划 https://zy.djkz.top/zy/9926/ 的环境隔离原则。原文件事故清零，按契约重写。
//
// 用途：执行 prisma migrate dev / db seed / migrate reset 前的生产环境护栏。
// 用法：node scripts/deployment/guard-prod-db.mjs <db:migrate|db:seed|db:reset>
// 退出码：0=放行；1=拒绝。
// 拒绝条件（任一）：NODE_ENV=production；SUPPLYBRIDGE_ENV=production/staging；
//   DATABASE_URL 主机非本地回环；DATABASE_URL 缺失或无法解析。
// 豁免：SUPPLYBRIDGE_ALLOW_PROD_DB_OPS=I_UNDERSTAND_THE_RISK（人工显式设置，仍打印警告）。

const cmd = process.argv[2] ?? '(unknown)';

function fail(msg) {
  process.stderr.write(`\n[guard-prod-db] 拒绝执行 ${cmd}：${msg}\n`);
  process.stderr.write('[guard-prod-db] 如确需在受控环境操作，请由运维显式设置 SUPPLYBRIDGE_ALLOW_PROD_DB_OPS=I_UNDERSTAND_THE_RISK。\n\n');
  process.exit(1);
}

if (process.env.SUPPLYBRIDGE_ALLOW_PROD_DB_OPS === 'I_UNDERSTAND_THE_RISK') {
  process.stderr.write(`[guard-prod-db] 警告：已启用生产库操作豁免开关，继续执行 ${cmd}。请确认你正在受控环境操作。\n`);
  process.exit(0);
}

const nodeEnv = (process.env.NODE_ENV ?? '').toLowerCase();
const sbEnv = (process.env.SUPPLYBRIDGE_ENV ?? '').toLowerCase();
if (nodeEnv === 'production') fail('NODE_ENV=production');
if (sbEnv === 'production' || sbEnv === 'staging') fail(`SUPPLYBRIDGE_ENV=${sbEnv}`);

const url = process.env.DATABASE_URL;
if (!url) fail('DATABASE_URL 未设置，无法判定为本地开发库');

let host;
try {
  host = new URL(url).hostname.toLowerCase();
} catch {
  fail('DATABASE_URL 无法解析');
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal']);
if (!LOCAL_HOSTS.has(host)) fail(`DATABASE_URL 主机 ${host} 非本地回环，视为生产/远程库`);

process.stdout.write(`[guard-prod-db] 放行 ${cmd}（本地开发库 ${host}）。\n`);
process.exit(0);
