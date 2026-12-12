<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 对 SaaS 暴露的 WooCommerce REST 回调端点（物流回写）。
 * 端点：/wp-json/supplybridge/v1/shipment
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Webhook_Endpoint {

	public const NAMESPACE = 'supplybridge/v1';

	public function __construct(
		private SupplyBridge_Settings $settings,
		private SupplyBridge_Shipment_Service $shipment,
		private SupplyBridge_Logger $logger,
		private ?SupplyBridge_Product_Service $product = null
	) {
		if ($product === null) {
			$product = new SupplyBridge_Product_Service($logger);
		}
		$this->product = $product;
	}

	/**
	 * 注册路由。
	 *
	 * @return void
	 */
	public function register(): void {
		register_rest_route(self::NAMESPACE, '/shipment', array(
			'methods'             => WP_REST_Server::CREATABLE,
			'callback'            => array($this, 'handle_shipment'),
			'permission_callback' => '__return_true', // 签名在回调内强制校验，不依赖登录态。
		));
		register_rest_route(self::NAMESPACE, '/products', array(
			'methods'             => WP_REST_Server::CREATABLE,
			'callback'            => array($this, 'handle_products'),
			'permission_callback' => '__return_true', // 签名在回调内强制校验，不依赖登录态。
		));
	}

	/**
	 * 处理物流回调。
	 *
	 * @param WP_REST_Request $request 请求。
	 * @return WP_REST_Response
	 */
	public function handle_shipment(WP_REST_Request $request): WP_REST_Response {
		$signature = (string) $request->get_header('x_supplybridge_signature');
		$raw = (string) $request->get_body();
		$valid = SupplyBridge_Signature::verify($raw, $this->settings->get('webhook_secret'), $signature);
		if (!$valid) {
			$this->logger->warning('物流回调签名校验失败');
			return new WP_REST_Response(array('ok' => false, 'error' => '签名无效'), 401);
		}

		$body = $request->get_json_params();
		if (!is_array($body)) {
			$body = array();
		}
		$result = $this->shipment->apply($body);
		return new WP_REST_Response($result, $result['ok'] ? 200 : 400);
	}

	/**
	 * 处理商品发布回调（SaaS 采集推送）。
	 *
	 * @param WP_REST_Request $request 请求。
	 * @return WP_REST_Response
	 */
	public function handle_products(WP_REST_Request $request): WP_REST_Response {
		$signature = (string) $request->get_header('x_supplybridge_signature');
		$raw = (string) $request->get_body();
		$valid = SupplyBridge_Signature::verify($raw, $this->settings->get('webhook_secret'), $signature);
		if (!$valid) {
			$this->logger->warning('商品发布回调签名校验失败');
			return new WP_REST_Response(array('ok' => false, 'error' => '签名无效'), 401);
		}

		$body = $request->get_json_params();
		if (!is_array($body)) {
			$body = array();
		}

		// 兜底捕获任何 PHP 异常/错误，避免 apply() 内部抛错触发 WordPress 核心 wp_die() 白屏，
		// 改为返回结构化错误，并把真实错误写入日志便于定位。
		try {
			$result = $this->product->apply($body);
		} catch (\Throwable $e) {
			$this->logger->error('商品发布异常', array(
				'message' => $e->getMessage(),
				'file'    => $e->getFile(),
				'line'    => $e->getLine(),
			));
			$result = array(
				'ok'    => false,
				'error' => '商品发布异常：' . $e->getMessage(),
			);
		}
		return new WP_REST_Response($result, $result['ok'] ? 200 : 400);
	}
}
