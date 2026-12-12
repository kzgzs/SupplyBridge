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

		$skus = isset($body['skus']) && is_array($body['skus']) ? $body['skus'] : array();

		// 判断是否可变商品：多个 SKU，或 SKU 带 attributes（颜色/尺码等多规格）。
		$is_variable = count($skus) > 1;
		if (!$is_variable) {
			foreach ($skus as $s) {
				if (!empty($s['attributes']) && is_array($s['attributes'])) {
					$is_variable = true;
					break;
				}
			}
		}

		$product_id = $this->find_by_source($source);
		$product    = $product_id ? wc_get_product($product_id) : null;
		if (!$product) {
			$product = $is_variable ? new WC_Product_Variable() : new WC_Product_Simple();
			$product->set_name($title);
			$product->set_status('publish');
		} else {
			$product->set_name($title);
			// 幂等更新时，若旧商品类型与目标不一致（简单↔可变），先删除旧商品再按新类型重建，
			// 确保 apply_variations 的 instanceof 判断能命中 WC_Product_Variable。
			// 注意：不能用 new WC_Product_Variable()->set_id() 原地改类型——那会丢失旧 props 且
			// 后续 save() 可能触发致命错误（空 name/status）。这里走「删旧建新」最稳妥。
			if ($is_variable && !($product instanceof WC_Product_Variable)) {
				$old_id = $product->get_id();
				wp_delete_post($old_id, true);
				$product = new WC_Product_Variable();
				$product->set_name($title);
				$product->set_status('publish');
			} elseif (!$is_variable && !($product instanceof WC_Product_Simple)) {
				$old_id = $product->get_id();
				wp_delete_post($old_id, true);
				$product = new WC_Product_Simple();
				$product->set_name($title);
				$product->set_status('publish');
			}
		}

		if (!empty($body['description'])) {
			$product->set_description(wp_kses_post((string) $body['description']));
		}

		// 详情图：侧载后以 <img> 追加到商品描述（详情图文）。
		$detail_images = isset($body['detailImages']) && is_array($body['detailImages']) ? $body['detailImages'] : array();

		// 图片：依次侧载 images，第一张作主图，其余作商品相册。
		$images = isset($body['images']) && is_array($body['images']) ? $body['images'] : array();

		// 并发下载所有图片（主图 + 详情图）到本地，再统一落媒体库，避免串行抓取导致请求超时。
		$all_image_urls = array_merge($images, $detail_images);
		$local_files     = $this->download_images_concurrently($all_image_urls);
		$sideloaded      = array(); // url -> attachment_id
		foreach ($all_image_urls as $idx => $url) {
			if (!isset($local_files[$url])) {
				continue;
			}
			$attachment_id = $this->sideload_local_file($local_files[$url], (string) $url, $title);
			if ($attachment_id) {
				$sideloaded[(string) $url] = $attachment_id;
			}
			// 清理临时文件
			@unlink($local_files[$url]);
		}

		// 详情图 HTML
		$detail_html = '';
		foreach ($detail_images as $url) {
			$attachment_id = isset($sideloaded[(string) $url]) ? $sideloaded[(string) $url] : 0;
			if (!$attachment_id) {
				continue;
			}
			$detail_src = wp_get_attachment_url($attachment_id);
			if ($detail_src) {
				$detail_html .= '<p><img class="aligncenter" src="' . esc_url($detail_src) . '" alt="' . esc_attr($title) . '" /></p>';
			}
		}
		if ($detail_html !== '') {
			// 追加到已有描述之后（保留简短描述）。
			$existing_desc = (string) $product->get_description();
			$product->set_description(wp_kses_post($existing_desc . "\n" . $detail_html));
		}

		// 主图 + 相册
		$gallery_ids = array();
		foreach ($images as $index => $url) {
			$attachment_id = isset($sideloaded[(string) $url]) ? $sideloaded[(string) $url] : 0;
			if (!$attachment_id) {
				continue;
			}
			if ($index === 0) {
				$product->set_image_id($attachment_id);
			} else {
				$gallery_ids[] = $attachment_id;
			}
		}
		if (!empty($gallery_ids)) {
			$product->set_gallery_image_ids($gallery_ids);
		}

		$product->save();
		$created_id = $product->get_id();

		// SKU 处理：可变商品建立属性+变体；简单商品仅写价格/库存。
		if ($is_variable && $product instanceof WC_Product_Variable) {
			$this->apply_variations($product, $skus, $title);
		} else {
			$first = $skus[0] ?? array();
			if (!empty($first['regularPrice'])) {
				$price = (string) $first['regularPrice'];
				if (is_numeric($price)) {
					$product->set_regular_price($price);
				}
			}
			if (!empty($first['sku'])) {
				$product->set_sku(sanitize_text_field((string) $first['sku']));
			}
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
	 * 为可变商品建立属性 + 变体。
	 *
	 * 从 SKU 的 attributes（键值对，如 [['name'=>'颜色','value'=>'红'],['name'=>'尺码','value'=>'M']]）
	 * 或 name（形如「颜色:红 / 尺码:M」）解析出属性维度，创建全局属性与变体。
	 *
	 * @param WC_Product_Variable $product 可变商品。
	 * @param array<int,array>     $skus SKU 列表。
	 * @param string               $title 商品标题。
	 * @return void
	 */
	private function apply_variations(WC_Product_Variable $product, array $skus, string $title): void {
		// 1) 解析每个 SKU 的属性键值对。
		$parsed = array();
		foreach ($skus as $sku) {
			$attrs = $this->parse_sku_attributes($sku);
			$parsed[] = array(
				'attributes' => $attrs,
				'regularPrice' => isset($sku['regularPrice']) ? (string) $sku['regularPrice'] : '',
				'sourcePrice'  => isset($sku['sourcePrice']) ? (string) $sku['sourcePrice'] : '',
				'stock'        => isset($sku['stock']) ? (int) $sku['stock'] : 0,
				'sku'          => isset($sku['sku']) ? (string) $sku['sku'] : '',
				'imageUrl'     => isset($sku['imageUrl']) ? (string) $sku['imageUrl'] : '',
			);
		}

		// 2) 汇总所有属性维度名及其取值集合。
		$dimensions = array(); // name -> ['values' => [..], 'slug' => ..]
		foreach ($parsed as $p) {
			foreach ($p['attributes'] as $attr) {
				$name  = $attr['name'];
				$value = $attr['value'];
				if ($name === '' || $value === '') {
					continue;
				}
				if (!isset($dimensions[$name])) {
					$dimensions[$name] = array('values' => array());
				}
				if (!in_array($value, $dimensions[$name]['values'], true)) {
					$dimensions[$name]['values'][] = $value;
				}
			}
		}

		// 若没有解析出任何属性维度（SKU 无 attributes 也无 name），退化为只写首个价格。
		if (empty($dimensions)) {
			$first = $parsed[0] ?? array();
			if (!empty($first['regularPrice']) && is_numeric($first['regularPrice'])) {
				$product->set_regular_price($first['regularPrice']);
			}
			$product->save();
			return;
		}

		// 3) 创建「本地属性」（custom attribute，非全局 taxonomy）。
		//    关键：天猫/淘宝的中文维度名（「配置」「套餐类型」「颜色分类」）若走全局 taxonomy
		//    （pa_ + sanitize_title），中文 sanitize 后变成 URL 编码串，变体的 attribute key/value
		//    与商品属性对不上，导致 WooCommerce 前端选规格时永远匹配不到变体，
		//    报「没有符合您的选择条件的产品」。因此统一用本地属性：name/value 原样中文、精确匹配。
		$wc_attributes = array();
		foreach ($dimensions as $name => $dim) {
			$attribute = new WC_Product_Attribute();
			$attribute->set_id(0); // 0 表示本地属性（非 taxonomy）
			$attribute->set_name($name);
			$attribute->set_options($dim['values']);
			$attribute->set_visible(true);
			$attribute->set_variation(true);
			$wc_attributes[] = $attribute;
		}
		$product->set_attributes($wc_attributes);
		$product->save();

		// 4) 删除旧变体，重建（幂等更新）。
		foreach ($product->get_children() as $child_id) {
			wp_delete_post($child_id, true);
		}

		// 5) 创建变体。
		$variation_errors = array();
		foreach ($parsed as $p) {
			if (empty($p['attributes'])) {
				continue;
			}
			try {
				$variation = new WC_Product_Variation();
				$variation->set_parent_id($product->get_id());

				// 设置属性。关键：变体 attribute 的 key 必须是「attribute_」+ sanitize_title(维度名)
				// （WooCommerce 存储变体 meta 时就是 attribute_%e9%85%8d%e7%bd%ae 这种格式）。
				// 若直接用裸中文名「配置」做 key，变体 save() 时 attribute 无法关联父商品属性，
				// 会静默失败返回 0，导致 variation_cnt=0、前端「没有符合选择条件」。
				$var_attrs = array();
				foreach ($p['attributes'] as $attr) {
					$name = $attr['name'];
					if ($name === '' || !isset($dimensions[$name])) {
						continue;
					}
					$var_attrs['attribute_' . sanitize_title($name)] = $attr['value'];
				}
				$variation->set_attributes($var_attrs);

				if ($p['regularPrice'] !== '' && is_numeric($p['regularPrice'])) {
					$variation->set_regular_price($p['regularPrice']);
				}
				$variation->set_manage_stock(true);
				$variation->set_stock_quantity($p['stock']);
				if (!empty($p['sku'])) {
					$variation->set_sku($p['sku']);
				}
				$vid = $variation->save();
				if (!$vid || $vid <= 0) {
					$variation_errors[] = array('attrs' => $var_attrs, 'save_result' => $vid, 'error' => 'save 返回 0/false');
				}
			} catch (\Throwable $e) {
				$variation_errors[] = array(
					'attrs'    => $var_attrs ?? array(),
					'error'    => $e->getMessage(),
					'file'     => $e->getFile(),
					'line'     => $e->getLine(),
				);
			}
		}

		// 6) 设置可变商品的可变价格范围。
		$prices = array();
		foreach ($parsed as $p) {
			if ($p['regularPrice'] !== '' && is_numeric($p['regularPrice'])) {
				$prices[] = (float) $p['regularPrice'];
			}
		}
		if (!empty($prices)) {
			$product->set_price((string) min($prices));
		}
		$product->save();

		// 7) 诊断日志：记录变体创建结果，便于排查「没有符合选择条件」。
		//    注意：不能依赖 $product->get_children()——WC_Product_Variable 对 children 有对象级缓存，
		//    第 4 步删除旧变体后缓存可能未失效，导致这里读到空的旧列表，误报 variation_cnt=0。
		//    这里改用直接查 DB，拿真实变体数量。
		$children = get_posts(array(
			'post_type'      => 'product_variation',
			'post_parent'    => $product->get_id(),
			'posts_per_page' => -1,
			'post_status'    => 'any',
			'fields'         => 'ids',
		));
		$sample   = array();
		foreach ($children as $i => $cid) {
			if ($i >= 2) {
				break;
			}
			$v = wc_get_product($cid);
			if (!$v) {
				continue;
			}
			// 直接读变体 post_meta，拿到真实的 attribute_* meta key（含 sanitize_title 后的 key）。
			$raw_meta = get_post_meta($cid);
			$attr_meta = array();
			foreach ($raw_meta as $k => $val) {
				if (strpos($k, 'attribute_') === 0) {
					$attr_meta[$k] = maybe_unserialize($val[0]);
				}
			}
			$sample[] = array(
				'id'           => $cid,
				'price'        => $v->get_regular_price(),
				'status'       => $v->get_status(),
				'attrs'        => $v->get_attributes(),
				'raw_attr_meta'=> $attr_meta,
			);
		}
		// 商品属性（_product_attributes），看 name/id 与 option 的原始存储。
		$product_attrs = get_post_meta($product->get_id(), '_product_attributes', true);
		$this->logger->info('变体创建完成', array(
			'product_id'      => $product->get_id(),
			'variation_cnt'   => count($children),
			'parsed_cnt'      => count($parsed),
			'dimensions'      => array_keys($dimensions),
			'price_range'     => $prices ? array(min($prices), max($prices)) : array(),
			'sample'          => $sample,
			'variation_errors'=> array_slice($variation_errors, 0, 5),
			'product_attributes' => $product_attrs,
		));
	}

	/**
	 * 从 SKU 解析属性键值对。
	 *
	 * 优先读 attributes（结构化键值对），否则从 name（「颜色:红 / 尺码:M」）解析。
	 *
	 * @param array<string,mixed> $sku SKU 数据。
	 * @return array<int,array{name:string,value:string}>
	 */
	private function parse_sku_attributes(array $sku): array {
		$result = array();

		// 1) 结构化 attributes：[['name'=>'颜色','value'=>'红'], ...]
		if (!empty($sku['attributes']) && is_array($sku['attributes'])) {
			foreach ($sku['attributes'] as $a) {
				$name  = isset($a['name']) ? trim((string) $a['name']) : '';
				$value = isset($a['value']) ? trim((string) $a['value']) : '';
				if ($name !== '' && $value !== '') {
					$result[] = array('name' => $name, 'value' => $value);
				}
			}
			if (!empty($result)) {
				return $result;
			}
		}

		// 2) 从 name 解析「颜色:红 / 尺码:M」。
		$name = isset($sku['name']) ? trim((string) $sku['name']) : '';
		if ($name === '') {
			return $result;
		}
		$parts = preg_split('/\s*[\/,，;；]\s*/', $name);
		foreach ($parts as $part) {
			if (false === strpos($part, ':')) {
				continue;
			}
			list($k, $v) = array_map('trim', explode(':', $part, 2));
			if ($k !== '' && $v !== '') {
				$result[] = array('name' => $k, 'value' => $v);
			}
		}
		return $result;
	}

	/**
	 * 确保 WooCommerce 属性 taxonomy 及其术语存在。
	 *
	 * @param string               $name 属性显示名。
	 * @param string               $slug 属性 slug（pa_xxx）。
	 * @param array<int,string>    $values 取值列表。
	 * @return void
	 */
	private function ensure_attribute_terms(string $name, string $slug, array $values): void {
		if (!function_exists('wc_create_attribute')) {
			return;
		}
		$attribute_id = wc_attribute_taxonomy_id_by_name($name);
		if (!$attribute_id) {
			$attribute_id = wc_create_attribute(array(
				'name'         => $name,
				'slug'         => sanitize_title($name),
				'type'         => 'select',
				'order_by'     => 'menu_order',
				'has_archives' => false,
			));
		}
		if (is_wp_error($attribute_id) || !$attribute_id) {
			return;
		}
		$taxonomy = wc_attribute_taxonomy_name($name);
		foreach ($values as $value) {
			if (!term_exists($value, $taxonomy)) {
				wp_insert_term($value, $taxonomy);
			}
		}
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
	 * 并发下载多张图片到本地临时文件（curl_multi），返回 url -> 临时文件路径。
	 *
	 * 淘宝/天猫 CDN 有防盗链，统一带 Referer/UA。并发抓取可大幅缩短多图下载总耗时，
	 * 避免发布请求因串行侧载而超时。
	 *
	 * @param array<int,string> $urls 图片 URL 列表。
	 * @return array<string,string> url -> 本地临时文件路径。
	 */
	private function download_images_concurrently(array $urls): array {
		if (empty($urls)) {
			return array();
		}
		$urls = array_values(array_unique(array_filter($urls, static function ($u) {
			return is_string($u) && filter_var($u, FILTER_VALIDATE_URL);
		})));

		$result = array();

		// 有 curl_multi 时并发抓取。
		if (function_exists('curl_multi_init')) {
			$result = $this->download_via_curl_multi($urls);
		}

		// 对仍未成功的 URL，用 wp_remote_get 兜底（串行）。
		foreach ($urls as $url) {
			if (isset($result[$url])) {
				continue;
			}
			$tmp = $this->download_single((string) $url);
			if ($tmp) {
				$result[$url] = $tmp;
			}
		}

		return $result;
	}

	/**
	 * curl_multi 并发下载。
	 *
	 * @param array<int,string> $urls URL 列表。
	 * @return array<string,string>
	 */
	private function download_via_curl_multi(array $urls): array {
		$result = array();
		$mh     = curl_multi_init();
		$handles = array(); // url -> curl handle
		$tmpfiles = array(); // url -> tmp path

		foreach ($urls as $url) {
			$tmp = $this->create_temp_file();
			if (!$tmp) {
				continue;
			}
			$fp = @fopen($tmp, 'wb');
			if (!$fp) {
				@unlink($tmp);
				continue;
			}
			$ch = curl_init($url);
			curl_setopt_array($ch, array(
				CURLOPT_FILE           => $fp,
				CURLOPT_FOLLOWLOCATION => true,
				CURLOPT_TIMEOUT        => 30,
				CURLOPT_CONNECTTIMEOUT => 10,
				CURLOPT_SSL_VERIFYPEER => false,
				CURLOPT_SSL_VERIFYHOST => false,
				CURLOPT_USERAGENT      => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
				CURLOPT_REFERER        => 'https://item.taobao.com/',
			));
			curl_multi_add_handle($mh, $ch);
			$handles[$url] = array('ch' => $ch, 'fp' => $fp);
			$tmpfiles[$url] = $tmp;
		}

		// 执行并发下载。
		$running = 0;
		do {
			curl_multi_exec($mh, $running);
			curl_multi_select($mh, 0.2);
		} while ($running > 0);

		foreach ($handles as $url => $h) {
			$code = (int) curl_getinfo($h['ch'], CURLINFO_HTTP_CODE);
			$err  = curl_error($h['ch']);
			fclose($h['fp']);
			curl_multi_remove_handle($mh, $h['ch']);
			curl_close($h['ch']);
			if ($code === 200 && $err === '' && filesize($tmpfiles[$url]) > 0) {
				$result[$url] = $tmpfiles[$url];
			} else {
				@unlink($tmpfiles[$url]);
			}
		}
		curl_multi_close($mh);

		return $result;
	}

	/**
	 * 在系统临时目录创建空临时文件，返回路径。
	 *
	 * 不依赖 WP 的 wp_tempnam()（该函数需 wp-admin/includes/file.php 已加载），
	 * 图片侧载走的是 curl 直接写文件，用 PHP 原生 tempnam 最稳妥。
	 *
	 * @return string 临时文件路径，失败返回空串。
	 */
	private function create_temp_file(): string {
		$dir = function_exists('sys_get_temp_dir') ? sys_get_temp_dir() : ini_get('upload_tmp_dir');
		if (!$dir) {
			$dir = '/tmp';
		}
		$tmp = @tempnam($dir, 'sbdl_');
		if (false === $tmp) {
			return '';
		}
		return $tmp;
	}

	/**
	 * 用 wp_remote_get 下载单张图片到临时文件（带 Referer 防盗链）。
	 *
	 * @param string $url 图片 URL。
	 * @return string 临时文件路径，失败返回空串。
	 */
	private function download_single(string $url): string {
		$args = array(
			'timeout'    => 30,
			'user-agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
			'headers'    => array(
				'Referer' => 'https://item.taobao.com/',
			),
			'sslverify'  => false,
		);
		$resp = wp_remote_get($url, $args);
		if (is_wp_error($resp)) {
			return '';
		}
		$code = (int) wp_remote_retrieve_response_code($resp);
		if ($code !== 200) {
			return '';
		}
		$body = wp_remote_retrieve_body($resp);
		if ($body === '') {
			return '';
		}
		$tmp = $this->create_temp_file();
		if (!$tmp) {
			return '';
		}
		if (false === @file_put_contents($tmp, $body)) {
			@unlink($tmp);
			return '';
		}
		return $tmp;
	}

	/**
	 * 把已下载的本地图片文件侧载进媒体库，返回附件 ID。
	 *
	 * @param string $local_file 本地临时文件路径。
	 * @param string $url 原始 URL（用于推断扩展名）。
	 * @param string $title 标题。
	 * @return int 附件 ID，失败返回 0。
	 */
	private function sideload_local_file(string $local_file, string $url, string $title): int {
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		$ext = $this->guess_ext_from_path($url, $local_file);
		$new_file = $local_file . '.' . $ext;
		@rename($local_file, $new_file);

		$file_array = array(
			'name'     => basename($new_file),
			'tmp_name' => $new_file,
		);
		$attach_id = media_handle_sideload($file_array, 0, $title);
		if (is_wp_error($attach_id)) {
			@unlink($new_file);
			return 0;
		}
		return (int) $attach_id;
	}

	/**
	 * 根据 URL 路径或本地文件 mime 推断图片扩展名。
	 *
	 * @param string $url 原始 URL。
	 * @param string $local_file 本地文件路径。
	 * @return string
	 */
	private function guess_ext_from_path(string $url, string $local_file): string {
		// 从 URL 后缀推断（优先）。
		$path = (string) wp_parse_url($url, PHP_URL_PATH);
		$ext  = strtolower(pathinfo($path, PATHINFO_EXTENSION));
		if (in_array($ext, array('jpg', 'jpeg', 'png', 'webp', 'gif'), true)) {
			return $ext === 'jpeg' ? 'jpg' : $ext;
		}
		// 从本地文件 mime 推断。
		if (function_exists('finfo_open')) {
			$finfo = finfo_open(FILEINFO_MIME_TYPE);
			$mime  = $finfo ? finfo_file($finfo, $local_file) : '';
			if ($finfo) {
				finfo_close($finfo);
			}
			$map = array(
				'image/jpeg' => 'jpg',
				'image/png'  => 'png',
				'image/webp' => 'webp',
				'image/gif'  => 'gif',
			);
			foreach ($map as $m => $e) {
				if (false !== stripos((string) $mime, $m)) {
					return $e;
				}
			}
		}
		return 'jpg';
	}
}
