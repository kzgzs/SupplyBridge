# SupplyBridge 单链接铺货采集扩展

浏览器扩展（Chrome / Edge），在淘宝/天猫商品页一键采集商品标题、图片、SKU、价格，回传到 SupplyBridge 后台，实现单链接铺货。

## 为什么用浏览器扩展

淘宝/天猫对服务器直连的商品页有严格反爬（返回登录墙/风控页），服务器无法稳定抓到商品数据。浏览器扩展运行在**已登录用户的浏览器**里，能访问完整的商品 DOM，从而绕开风控，稳定采集。

## 安装

1. 打开 Chrome 或 Edge，地址栏输入 `chrome://extensions`（Edge 为 `edge://extensions`）。
2. 打开右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本目录 `apps/browser-extension`。
4. 固定扩展图标到工具栏。

## 配置

1. 点击扩展图标，展开「设置」。
2. **后端地址**：填 SupplyBridge 后端地址，默认 `https://sb.djkz.top`（本地环境填 `http://localhost:13000`）。
3. **登录 Token**：在 SupplyBridge 后台登录后，打开浏览器开发者工具（F12）→ Network，找任意一个 `/api/` 请求，复制请求头里 `Authorization: Bearer xxx` 的 `xxx`（不含 `Bearer ` 前缀）粘贴进去。

## 使用

1. 用浏览器打开一个淘宝/天猫商品详情页（保持登录态）。
2. 点击扩展图标 → 「一键采集当前商品」。
3. 成功后，到 SupplyBridge 后台「商城与连接 → 采集」里查看采集到的商品，改零售价，选目标商城发布。

## 目录结构

```
manifest.json   扩展清单（MV3）
background.js   后台 service worker：注入脚本提取 + 回传接口
content.js      内容脚本：从商品页 DOM 提取标题/图片/SKU/价格
popup.html      弹窗 UI
popup.js        弹窗逻辑（采集按钮 + 设置）
icons/          图标
```
