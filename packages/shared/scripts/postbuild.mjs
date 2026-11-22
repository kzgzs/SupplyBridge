// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { mkdirSync, writeFileSync } from 'node:fs';

// 双格式产物：分别在 cjs / esm 目录写入 type 标记，避免扩展名冲突
mkdirSync('dist/cjs', { recursive: true });
mkdirSync('dist/esm', { recursive: true });
writeFileSync('dist/cjs/package.json', JSON.stringify({ type: 'commonjs' }) + '\n');
writeFileSync('dist/esm/package.json', JSON.stringify({ type: 'module' }) + '\n');
