<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * Plugin Name: SupplyBridge for WooCommerce
 * Plugin URI: https://github.com/kzgzs/SupplyBridge
 * Description: 将 WooCommerce 商城连接到 SupplyBridge 供应链自动推单平台，支持连接测试、订单事件推送、SKU 映射与物流回写。
 * Version: 1.0.10
 * Requires at least: 6.0
 * Requires PHP: 8.0
 * Author: SupplyBridge
 * Text Domain: supplybridge
 * WC requires at least: 7.0
 * WC tested up to: 9.4
 * License: GPL-2.0-or-later
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

define('SUPPLYBRIDGE_VERSION', '1.0.10');
define('SUPPLYBRIDGE_PLUGIN_FILE', __FILE__);
define('SUPPLYBRIDGE_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('SUPPLYBRIDGE_PLUGIN_URL', plugin_dir_url(__FILE__));

require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-signature.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-settings.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-logger.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-api-client.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-retry-queue.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-order-sync.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-sku-sync.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-shipment-service.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-product-service.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-webhook-endpoint.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-admin-page.php';
require_once SUPPLYBRIDGE_PLUGIN_DIR . 'includes/class-supplybridge-plugin.php';

// WooCommerce HPOS（自定义订单表）兼容性声明。
add_action('before_woocommerce_init', function () {
	if (class_exists(\Automattic\WooCommerce\Utilities\FeaturesUtil::class)) {
		\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
		\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('cart_checkout_blocks', __FILE__, true);
	}
});

add_action('plugins_loaded', function () {
	load_plugin_textdomain('supplybridge', false, dirname(plugin_basename(__FILE__)) . '/languages');

	if (!class_exists('WooCommerce')) {
		add_action('admin_notices', function () {
			echo '<div class="notice notice-error"><p>'
				. esc_html__('SupplyBridge 需要先安装并启用 WooCommerce。', 'supplybridge')
				. '</p></div>';
		});
		return;
	}

	$plugin = new SupplyBridge_Plugin(
		new SupplyBridge_Settings(),
		new SupplyBridge_Logger(),
		new SupplyBridge_Api_Client(new SupplyBridge_Settings(), new SupplyBridge_Logger())
	);
	$plugin->init();
});
