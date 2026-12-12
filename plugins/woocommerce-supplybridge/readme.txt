=== SupplyBridge for WooCommerce ===
Contributors: supplybridge
Tags: woocommerce, supply chain, orders, automation
Requires at least: 6.0
Tested up to: 6.7
Requires PHP: 8.0
WC requires at least: 7.0
Stable tag: 1.0.13
License: GPLv2 or later

将 WooCommerce 商城连接到 SupplyBridge 供应链自动推单平台。

== Description ==
支持订单事件推送、库存同步与物流回传。插件仅负责连接商城，业务逻辑由 SupplyBridge 后端处理。

== Installation ==
1. 上传插件目录到 /wp-content/plugins/
2. 在 WordPress 后台启用插件
3. 确保已安装并启用 WooCommerce
4. 在 WooCommerce > SupplyBridge 中配置连接

== Changelog ==
= 1.0.13 =
* 诊断日志 variation_cnt 改用直查数据库（product_variation 表），避免 WC_Product_Variable::get_children() 对象缓存导致误报变体数为 0
= 1.0.12 =
* 修复变体一个都建不出来（variation_cnt=0）导致「没有符合选择条件」：变体 attribute 的 key 改用「attribute_」+ sanitize_title(维度名) 格式，与 WooCommerce 存储变体 meta 的 key 对齐；此前用裸中文名做 key，变体 save() 静默失败返回 0
= 1.0.11 =
* 修复商品发布可能触发 wp_die() 白屏：handle_products 增加 try/catch 兜底，异常改为返回结构化错误并写日志；幂等更新类型转换改为「删旧建新」，避免 set_id() 丢失旧 props 导致 save() 致命错误
= 1.0.10 =
* 增强变体诊断：日志额外输出变体真实 attribute_* post_meta key 与商品 _product_attributes，用于精确定位「没有符合选择条件」的根因
= 1.0.9 =
* 修复幂等更新时旧商品类型不转换（simple→variable），导致变体建不出来；新增变体创建诊断日志（变体数/属性/价格），便于排查「没有符合选择条件」
= 1.0.8 =
* 修复可变商品规格选择报「没有符合您的选择条件的产品」：属性改用 WooCommerce 本地属性（非全局 taxonomy），变体 attribute 键值原样中文精确匹配，解决中文维度名 sanitize 后变体与商品属性对不上
= 1.0.5 =
* 商品发布支持详情图（detailImages）：侧载详情图后以 <img> 追加到商品描述，展示商品详情图文
= 1.0.4 =
* 修复商品发布图片缺失：图片侧载带 Referer/UA 绕过淘宝 CDN 防盗链，支持多图相册
* 商品发布支持 sourceUrl 幂等更新，避免重复创建商品
= 1.0.3 =
* 修复保存设置后表单回显为空的问题：保存动作先于表单取值渲染，导致页面仍显示旧值；现改为保存后再读取最新设置
= 1.0.2 =
* 设置页新增新手引导卡片；每个输入框下方提示参数格式、去哪获取；已填 SaaS 地址时显示「打开 SupplyBridge 控制台」直达链接
= 1.0.1 =
* 修复管理后台日志页致命错误：WC_Logger 不存在 get_log_entries()，改为直接读取 wc-logs 日志文件并安全解析，日志文件缺失或环境不完整时返回空列表不再白屏
= 0.0.0 =
* 第 0 阶段：插件骨架与依赖检查
