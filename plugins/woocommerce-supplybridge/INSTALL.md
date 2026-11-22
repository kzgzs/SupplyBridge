# SupplyBridge for WooCommerce 安装与使用

本插件将 WooCommerce 商城接入 SupplyBridge 供应链自动推单平台。插件只负责商城连接、订单事件推送、SKU 目录上报与物流信息回写；采购、供应商匹配等业务逻辑由 SupplyBridge 后端处理。

## 一、环境要求

- WordPress ≥ 6.0，PHP ≥ 8.0
- WooCommerce ≥ 7.0（兼容 HPOS 自定义订单表）
- 商城站点可通过公网 HTTPS 访问（生产环境）
- 已在 SupplyBridge 后台创建租户与商城，并取得：租户 ID、商城 ID、专属 API 凭据、Webhook 签名密钥

## 二、安装

1. 将 `woocommerce-supplybridge` 目录上传到 `/wp-content/plugins/`。
2. 在 WordPress 后台「插件」页面启用 **SupplyBridge for WooCommerce**。
3. 进入 **WooCommerce → SupplyBridge**。
4. 填写：
   - **SaaS 地址**：SupplyBridge API 地址（如 `https://api.example.com`）
   - **租户 ID / 商城 ID**：由 SupplyBridge 后台提供
   - **专属 API 凭据 / Webhook 签名密钥**：由 SupplyBridge 后台提供（密码框不回显，留空表示不修改）
   - **自动推单**：勾选后订单支付即自动推送
5. 点击「保存设置」，再点击「连接测试」验证。连接成功后，商城站点地址会自动上报 SupplyBridge，用于物流回写。

## 三、功能

- **连接测试**：校验地址、凭据与签名。
- **同步 SKU 目录**：读取 WooCommerce 商品/变体（CRUD API），批量上报以建立商品映射。
- **订单事件推送**：订单支付后自动推送到 SupplyBridge；支持手动重新推送指定订单。
- **物流信息回写**：供应商发货后，SupplyBridge 以签名回调本插件，订单自动添加物流备注并更新状态。

## 四、本地联调（Docker）

仓库根目录已提供完整环境：

```bash
docker compose up -d postgres redis mariadb wordpress
docker compose run --rm wp-cli   # 安装 WordPress 与 WooCommerce
```

- 商城地址：http://localhost:8080（管理员 admin / Admin12345）
- 插件目录已绑定挂载，启用后在设置页填写 SaaS 地址 `http://host.docker.internal:3000`。

## 五、测试

```bash
# 安装 PHPUnit（需要 Composer）
php ../../tools/composer.phar update --working-dir=.
vendor/bin/phpunit
```

## 六、安全说明

- 所有回调强制 HMAC-SHA256 签名校验，不依赖登录态。
- 凭据仅存服务端选项，不输出到页面、浏览器或普通日志。
- 日志自动剔除 api_key、webhook_secret、signature 等敏感字段。
- 插件使用 WooCommerce CRUD API，不直接操作订单数据表，并声明 HPOS 兼容。
