<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * SKU 同步：读取 WooCommerce 商品目录（CRUD API），批量上报 SaaS 供建立映射。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Sku_Sync {

	public function __construct(
		private SupplyBridge_Settings $settings,
		private SupplyBridge_Api_Client $client,
		private SupplyBridge_Logger $logger,
		private SupplyBridge_Retry_Queue $retry
	) {}

	/**
	 * 收集商城全部在售 SKU。
	 *
	 * @return array<int,array{externalId:string,sku:string,title:string,price:string}>
	 */
	public function collect(): array {
		$skus = array();
		$products = wc_get_products(array(
			'status'   => array('publish'),
			'limit'    => -1,
			'orderby'  => 'ID',
			'order'    => 'ASC',
			'return'   => 'objects',
		));
		foreach ($products as $product) {
			$children = $product->is_type('variable') ? $product->get_available_variations() : array();
			if ($children) {
				foreach ($children as $child) {
					$variation = wc_get_product($child['variation_id']);
					if ($variation && $variation->get_sku()) {
						$skus[] = array(
							'externalId' => (string) $product->get_id(),
							'sku'        => (string) $variation->get_sku(),
							'title'      => $product->get_name() . ' ' . $variation->get_name(),
							'price'      => (string) $variation->get_price(),
						);
					}
				}
			} elseif ($product->get_sku()) {
				$skus[] = array(
					'externalId' => (string) $product->get_id(),
					'sku'        => (string) $product->get_sku(),
					'title'      => $product->get_name(),
					'price'      => (string) $product->get_price(),
				);
			}
		}
		return $skus;
	}

	/**
	 * 推送全部 SKU。
	 *
	 * @param bool $use_retry 失败是否重试。
	 * @return array{ok:bool,error:string,count:int}
	 */
	public function push_all(bool $use_retry = true): array {
		if (!$this->settings->is_configured()) {
			return array('ok' => false, 'error' => '插件尚未完成配置', 'count' => 0);
		}
		$skus = $this->collect();
		$path = sprintf(
			'/api/v1/webhooks/%s/%s/skus',
			rawurlencode($this->settings->get('tenant_id')),
			rawurlencode($this->settings->get('store_id'))
		);
		$body = array(
			'eventId' => 'sku-sync-' . wp_generate_uuid4(),
			'skus'    => $skus,
		);
		$result = $this->client->post_signed($path, $body, 30);
		if (!$result['ok'] && $use_retry) {
			$this->retry->enqueue('sku', array());
		} elseif ($result['ok']) {
			$this->logger->info('SKU 目录已同步', array('count' => count($skus)));
		}
		return array('ok' => $result['ok'], 'error' => $result['error'], 'count' => count($skus));
	}
}
