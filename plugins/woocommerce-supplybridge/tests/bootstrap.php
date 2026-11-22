<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// 单元测试引导：不加载 WordPress，仅定义退出守卫常量并加载被测类。
define('ABSPATH', true);

require dirname(__DIR__) . '/includes/class-supplybridge-signature.php';
require dirname(__DIR__) . '/includes/class-supplybridge-settings.php';
require dirname(__DIR__) . '/includes/class-supplybridge-logger.php';
require dirname(__DIR__) . '/includes/class-supplybridge-api-client.php';
require dirname(__DIR__) . '/includes/class-supplybridge-retry-queue.php';
require dirname(__DIR__) . '/includes/class-supplybridge-order-sync.php';
require dirname(__DIR__) . '/vendor/autoload.php';
