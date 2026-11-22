// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
const fs = require('fs');
const j = JSON.parse(fs.readFileSync('phase-plan.json','utf8'));
let t = j.content.rendered;
t = t.replace(/<br\s*\/?>/g,'\n').replace(/<\/(p|h\d|li|pre|tr)>/g,'\n').replace(/<[^>]+>/g,' ');
t = t.replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#0?39;/g,"'");
t = t.replace(/[ \t]+/g,' ').replace(/\n\s+/g,'\n').trim();
fs.writeFileSync('phase-plan.txt', t);
