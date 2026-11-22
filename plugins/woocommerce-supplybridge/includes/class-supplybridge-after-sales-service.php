<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * REBUILT (Route B) — WooCommerce 售后（退款/退货）事件同步到 SaaS 售后模块。
 * 依据：apps/api/src/after-sales/after-sales.controller.ts 与 dto.ts（原件）、
 * class-supplybridge-api-client.php / order-sync.php（完好）、阶段提示词 https://zy.djkz.top/zy/9935/（售后与采购异常）。
 * 原文件事故清零，按契约重写。仅使用 WooCommerce CRUD API（wc_get_order），兼容 HPOS，不直接写 WC 表。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_After_Sales_Service {

	public function __construct(
		private SupplyBridge_Settings $settings,
		private SupplyBridge_Api_Client $client,
		private SupplyBridge_Logger $logger
	) {}

	/** WC 退款状态映射为 SaaS 售后类型。 */
	public function map_type(string $wc_status): string {
		return match ($wc_status) {
			'completed' => 'REFUND',
			'cancelled', 'failed' => 'CANCELLED',
			default => 'RETURN_REFUND',
		};
	}

	/**
	 * 由 WC 订单构造售后申请体。
	 *
	 * @return array<string,mixed>|null
	 */
	public function build_application(int $order_id, string $reason = ''): ?array {
		$order = wc_get_order($order_id);
		if (!$order) {
			return null;
		}
		$items = array();
		foreach ($order->get_items() as $item) {
			$product = $item->get_product();
			$sku = $product ? $product->get_sku() : '';
			if ($sku === '') {
				continue;
			}
			$items[] = array(
				'sku'      => $sku,
				'quantity' => $item->get_quantity(),
				'title'    => $item->get_name(),
			);
		}
		return array(
			'externalOrderId' => (string) $order->get_id(),
			'orderNumber'     => $order->get_order_number(),
			'type'            => $this->map_type($order->get_status()),
			'reason'          => $reason !== '' ? $reason : '客户售后申请',
			'currency'        => $order->get_currency(),
			'items'           => $items,
		);
	}

	/**
	 * 推送售后申请到 SaaS（签名 webhook 通道）。
	 *
	 * @return array{ok:bool,error:string}
	 */
	public function push_application(int $order_id, string $reason = ''): array {
		if (!$this->settings->is_configured()) {
			return array('ok' => false, 'error' => '插件尚未完成配置');
		}
		$application = $this->build_application($order_id, $reason);
		if (null === $application) {
			return array('ok' => false, 'error' => '订单不存在');
		}
		$path = sprintf(
			'/api/v1/webhooks/%s/%s/after-sales',
			rawurlencode($this->settings->get('tenant_id')),
			rawurlencode($this->settings->get('store_id'))
		);
		$result = $this->client->post_signed($path, $application);
		if ($result['ok']) {
			$this->logger->info('售后申请已推送', array('order_id' => $order_id));
		} else {
			$this->logger->warning('售后申请推送失败', array('order_id' => $order_id, 'error' => $result['error']));
		}
		return array('ok' => $result['ok'], 'error' => $result['error']);
	}

	/** 挂载 WooCommerce 退款钩子。 */
	public function hooks(): void {
		add_action('woocommerce_order_refunded', function ($order_id) {
			$this->push_application((int) $order_id, '订单退款');
		}, 10, 1);
	}
}
