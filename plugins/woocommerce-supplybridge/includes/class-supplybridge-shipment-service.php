<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 物流回写：接收 SaaS 回调后通过 WC 订单 CRUD 添加物流信息并更新状态。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Shipment_Service {

	public function __construct(private SupplyBridge_Logger $logger) {}

	/**
	 * 将物流信息写入 WooCommerce 订单。
	 *
	 * @param array<string,mixed> $payload 回调负载。
	 * @return array{ok:bool,error:string}
	 */
	public function apply(array $payload): array {
		$external_order_id = isset($payload['externalOrderId']) ? (int) $payload['externalOrderId'] : 0;
		$carrier = isset($payload['carrier']) ? sanitize_text_field((string) $payload['carrier']) : '';
		$tracking_number = isset($payload['trackingNumber']) ? sanitize_text_field((string) $payload['trackingNumber']) : '';

		if ($external_order_id <= 0 || $carrier === '' || $tracking_number === '') {
			return array('ok' => false, 'error' => '缺少订单号、物流公司或运单号');
		}

		$order = wc_get_order($external_order_id);
		if (!$order) {
			return array('ok' => false, 'error' => 'WooCommerce 订单不存在');
		}

		$note = sprintf(
			/* translators: 1: carrier, 2: tracking number */
			__('SupplyBridge 已发货：%1$s，运单号 %2$s', 'supplybridge'),
			$carrier,
			$tracking_number
		);
		$order->add_order_note($note);
		$order->update_status('processing', __('供应商已发货，物流信息已回写。', 'supplybridge'));
		$order->save();

		$this->logger->info('物流信息已回写订单', array('order_id' => $external_order_id));
		return array('ok' => true, 'error' => '');
	}
}
