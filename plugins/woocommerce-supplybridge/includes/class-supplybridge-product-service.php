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

		// 详情图：侧载后以 <img> 追加到商品描述（详情图文）。
		$detail_images = isset($body['detailImages']) && is_array($body['detailImages']) ? $body['detailImages'] : array();
		$detail_html   = '';
		foreach ($detail_images as $url) {
			$detail_image_id = $this->sideload_image((string) $url, $title);
			if (!$detail_image_id) {
				continue;
			}
			$detail_src = wp_get_attachment_url($detail_image_id);
			if ($detail_src) {
				$detail_html .= '<p><img class="aligncenter" src="' . esc_url($detail_src) . '" alt="' . esc_attr($title) . '" /></p>';
			}
		}
		if ($detail_html !== '') {
			// 追加到已有描述之后（保留简短描述）。
			$existing_desc = (string) $product->get_description();
			$product->set_description(wp_kses_post($existing_desc . "\n" . $detail_html));
		}

		// 图片：依次侧载 images，第一张作主图，其余作商品相册。
		$images = isset($body['images']) && is_array($body['images']) ? $body['images'] : array();
		$gallery_ids = array();
		foreach ($images as $index => $url) {
			$image_id = $this->sideload_image((string) $url, $title);
			if (!$image_id) {
				continue;
			}
			if ($index === 0) {
				$product->set_image_id($image_id);
			} else {
				$gallery_ids[] = $image_id;
			}
		}
		if (!empty($gallery_ids)) {
			$product->set_gallery_image_ids($gallery_ids);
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
	 * 淘宝/天猫 CDN 有防盗链（校验 Referer/UA），用 wp_remote_get 带上 Referer 抓取，
	 * 成功后落媒体库；失败返回 0。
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

		$host = (string) wp_parse_url($url, PHP_URL_HOST);

		// 先尝试 WP 原生侧载；失败则带 Referer 手动抓取重试。
		$id = media_sideload_image($url, 0, $title, 'id');
		if (!is_wp_error($id) && is_int($id) && $id > 0) {
			return (int) $id;
		}

		$args = array(
			'timeout'     => 30,
			'user-agent'  => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
			'headers'     => array(
				'Referer' => 'https://item.taobao.com/',
			),
			'sslverify'   => false,
		);
		$resp = wp_remote_get($url, $args);
		if (is_wp_error($resp)) {
			$this->logger->warning('图片抓取失败', array('url' => $url, 'error' => $resp->get_error_message()));
			return 0;
		}
		$code = (int) wp_remote_retrieve_response_code($resp);
		if ($code !== 200) {
			$this->logger->warning('图片抓取非 200', array('url' => $url, 'status' => $code));
			return 0;
		}
		$body = wp_remote_retrieve_body($resp);
		if ($body === '') {
			return 0;
		}

		// 写入临时文件后走媒体库处理。
		$ext = $this->guess_ext($url, $resp);
		$tmp = wp_tempnam($url);
		if (!$tmp) {
			return 0;
		}
		$tmp_file = $tmp . '.' . $ext;
		// wp_tempnam 已创建文件，先删再用正确扩展名写入。
		@unlink($tmp);
		if (false === @file_put_contents($tmp_file, $body)) {
			@unlink($tmp_file);
			return 0;
		}

		$file_array = array(
			'name'     => basename($tmp_file),
			'tmp_name' => $tmp_file,
		);
		$attach_id = media_handle_sideload($file_array, 0, $title);
		if (is_wp_error($attach_id)) {
			@unlink($tmp_file);
			return 0;
		}
		return (int) $attach_id;
	}

	/**
	 * 根据响应 Content-Type 或 URL 推断图片扩展名。
	 *
	 * @param string $url 图片 URL。
	 * @param array|WP_Error $resp wp_remote_get 响应。
	 * @return string
	 */
	private function guess_ext(string $url, $resp): string {
		$content_type = is_wp_error($resp) ? '' : (string) wp_remote_retrieve_header($resp, 'content-type');
		$map = array(
			'image/jpeg' => 'jpg',
			'image/png'  => 'png',
			'image/webp' => 'webp',
			'image/gif'  => 'gif',
		);
		foreach ($map as $mime => $ext) {
			if (false !== stripos($content_type, $mime)) {
				return $ext;
			}
		}
		// 从 URL 后缀推断。
		$path = (string) wp_parse_url($url, PHP_URL_PATH);
		$ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
		if (in_array($ext, array('jpg', 'jpeg', 'png', 'webp', 'gif'), true)) {
			return $ext === 'jpeg' ? 'jpg' : $ext;
		}
		return 'jpg';
	}
}
