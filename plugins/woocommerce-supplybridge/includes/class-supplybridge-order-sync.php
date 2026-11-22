<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 订单事件推送：监听 WooCommerce 订单生命周期，转换为 SaaS 订单事件。
 * 仅使用 WooCommerce CRUD API（wc_get_order），兼容 HPOS。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Order_Sync {

	public function __construct(
		private SupplyBridge_Settings $settings,
		private SupplyBridge_Api_Client $client,
		private SupplyBridge_Logger $logger,
		private SupplyBridge_Retry_Queue $retry
	) {}

	/**
	 * 将 WC 订单状态映射为 SaaS 可识别状态。
	 *
	 * @param string $wc_status WC 状态。
	 * @return string
	 */
	public function map_status(string $wc_status): string {
		$wc_status = str_replace('wc-', '', $wc_status);
		return match ($wc_status) {
			'processing' => 'PROCESSING',
			'completed'  => 'COMPLETED',
			'cancelled', 'failed' => 'CANCELLED',
			'refunded'   => 'REFUNDED',
			'on-hold'    => 'PENDING',
			'pending'    => 'PENDING',
		default      => 'PAID',
		};
	}

	/**
	 * 构造订单事件体。
	 *
	 * @param int $order_id 订单 ID。
	 * @return array<string,mixed>|null
	 */
	public function build_event(int $order_id): ?array {
		$order = wc_get_order($order_id);
		if (!$order) {
			return null;
		}

		$items = array();
		foreach ($order->get_items() as $item) {
			$product = $item->get_product();
			$sku = $product ? $product->get_sku() : '';
			if ($sku === '') {
				$this->logger->warning('订单商品缺少 SKU，已跳过该行', array('order_id' => $order_id));
				continue;
			}
			$items[] = array(
				'sku'       => $sku,
				'title'     => $item->get_name(),
				'quantity'  => $item->get_quantity(),
				'salePrice' => round((float) $item->get_product()->get_price(), 4),
			);
		}

		$event_id = $order->get_meta('_supplybridge_event_id', true);
		if (!$event_id) {
			$event_id = 'wc_evt_' . $order_id . '_' . wp_generate_uuid4();
			$order->update_meta_data('_supplybridge_event_id', $event_id);
			$order->save();
		}

		return array(
			'eventId'         => $event_id,
			'topic'           => 'order.created',
			'externalOrderId' => (string) $order->get_id(),
			'orderNumber'     => $order->get_order_number(),
			'status'          => $this->map_status($order->get_status()),
			'currency'        => $order->get_currency(),
			'items'           => $items,
			'customerRef'     => 'cust_' . substr(hash('sha256', (string) $order->get_billing_email()), 0, 10),
			'shippingAddress' => array(
				'name'    => $order->get_shipping_first_name() . ' ' . $order->get_shipping_last_name(),
				'address' => implode(', ', array_filter(array(
					$order->get_shipping_address_1(),
					$order->get_shipping_city(),
					$order->get_shipping_postcode(),
					$order->get_shipping_country(),
				))),
			),
		);
	}

	/**
	 * 推送订单。
	 *
	 * @param int  $order_id 订单 ID。
	 * @param bool $use_retry 失败时是否入重试队列。
	 * @return array{ok:bool,error:string,duplicate?:bool}
	 */
	public function push_order(int $order_id, bool $use_retry = true): array {
		if (!$this->settings->is_configured()) {
			return array('ok' => false, 'error' => '插件尚未完成配置');
		}
		$event = $this->build_event($order_id);
		if (null === $event) {
			return array('ok' => false, 'error' => '订单不存在');
		}
		$path = sprintf(
			'/api/v1/webhooks/%s/%s/orders',
			rawurlencode($this->settings->get('tenant_id')),
			rawurlencode($this->settings->get('store_id'))
		);
		$result = $this->client->post_signed($path, $event);
		if (!$result['ok'] && $use_retry) {
			$this->retry->enqueue('order', array('order_id' => $order_id));
			$this->logger->warning('订单推送失败，已安排重试', array('order_id' => $order_id));
		} elseif ($result['ok']) {
			$this->logger->info('订单事件已推送', array('order_id' => $order_id));
		}
		return array(
			'ok'        => $result['ok'],
			'error'     => $result['error'],
			'duplicate' => is_array($result['data']) ? !empty($result['data']['duplicate']) : false,
		);
	}

	/**
	 * 挂载 WooCommerce 订单钩子。
	 *
	 * @return void
	 */
	public function hooks(): void {
		add_action('woocommerce_payment_complete', function ($order_id) {
			if ('yes' === $this->settings->get('auto_push')) {
				$this->push_order((int) $order_id);
			}
		});
		add_action('woocommerce_order_status_changed', function ($order_id, $from, $to) {
			if ('yes' === $this->settings->get('auto_push') && in_array($to, array('processing', 'cancelled', 'refunded'), true)) {
				$this->push_order((int) $order_id);
			}
		}, 10, 3);
	}
}
