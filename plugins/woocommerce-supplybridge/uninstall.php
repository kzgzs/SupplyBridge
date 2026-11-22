<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 卸载清理：仅删除本插件选项与 Action Scheduler 任务，绝不触碰订单表。
 *
 * @package SupplyBridge
 */

if (!defined('WP_UNINSTALL_PLUGIN')) {
	exit;
}

global $wpdb;
$wpdb->query("DELETE FROM {$wpdb->options} WHERE option_name LIKE 'supplybridge\\_%'"); // phpcs:ignore WordPress.DB

if (function_exists('as_unschedule_all_actions')) {
	as_unschedule_all_actions('supplybridge_retry_sync');
}
