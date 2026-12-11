<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 商品接收：接收 SaaS 采集推送的商品，通过 WooCommerce CRUD API 创建/更新商品。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Product_Service {

	public function __construct(
		private SupplyBridge_Logger $logger
	) {}

	/**
	 * 创建或更新商品（按 sourceUrl 幂等）。
	 *
	 * @param array<string,mixed> $body 商品数据。
	 * @return array{ok:bool,product_id:int,error:string}
	 */
	public function apply(array $body): array {
		if (!class_exists('WooCommerce')) {
			return array('ok' => false, 'product_id' => 0, 'error' => 'WooCommerce 未启用');
		}

		$title  = isset($body['title']) ? sanitize_text_field((string) $body['title']) : '';
		$source = isset($body['sourceUrl']) ? sanitize_text_field((string) $body['sourceUrl']) : '';
		if ($title === '') {
			return array('ok' => false, 'product_id' => 0, 'error' => '商品标题为空');
		}

		$product_id = $this->find_by_source($source);
		$product    = $product_id ? wc_get_product($product_id) : null;
		if (!$product) {
			$product = new WC_Product_Simple();
			$product->set_name($title);
			$product->set_status('publish');
		} else {
			$product->set_name($title);
		}

		if (!empty($body['description'])) {
			$product->set_description(wp_kses_post((string) $body['description']));
		}

		// 主图：取 images[0] 并侧载到媒体库。
		$images = isset($body['images']) && is_array($body['images']) ? $body['images'] : array();
		if (!empty($images)) {
			$image_id = $this->sideload_image((string) $images[0], $title);
			if ($image_id) {
				$product->set_image_id($image_id);
			}
		}

		$product->save();
		$created_id = $product->get_id();

		// SKU 变体：简单商品仅写价格/库存；多 SKU 转为可变商品（简化为首个 SKU 价格）。
		$skus = isset($body['skus']) && is_array($body['skus']) ? $body['skus'] : array();
		$first = $skus[0] ?? array();
		if (!empty($first['regularPrice'])) {
			$price = (string) $first['regularPrice'];
			if (is_numeric($price)) {
				$product->set_regular_price($price);
				$product->save();
			}
		}
		if (!empty($first['sku'])) {
			$product->set_sku(sanitize_text_field((string) $first['sku']));
			$product->save();
		}

		// 记录来源 URL 以便幂等更新。
		if ($source !== '') {
			update_post_meta($created_id, '_supplybridge_source_url', $source);
		}

		$this->logger->info('商品已发布', array('product_id' => $created_id, 'title' => $title));
		return array('ok' => true, 'product_id' => $created_id, 'error' => '');
	}

	/**
	 * 按来源 URL 查找已有商品。
	 *
	 * @param string $source 来源 URL。
	 * @return int
	 */
	private function find_by_source(string $source): int {
		if ($source === '') {
			return 0;
		}
		$found = get_posts(array(
			'post_type'      => 'product',
			'posts_per_page' => 1,
			'post_status'    => 'any',
			'meta_key'       => '_supplybridge_source_url',
			'meta_value'     => $source,
			'fields'         => 'ids',
		));
		return !empty($found) ? (int) $found[0] : 0;
	}

	/**
	 * 侧载图片到媒体库并返回附件 ID。
	 *
	 * @param string $url 图片 URL。
	 * @param string $title 商品标题（作为图片标题）。
	 * @return int
	 */
	private function sideload_image(string $url, string $title): int {
		if (!filter_var($url, FILTER_VALIDATE_URL)) {
			return 0;
		}
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';
		$id = media_sideload_image($url, 0, $title, 'id');
		return is_wp_error($id) ? 0 : (int) $id;
	}
}
