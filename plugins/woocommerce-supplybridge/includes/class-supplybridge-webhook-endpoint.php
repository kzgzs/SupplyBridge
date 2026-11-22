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
		private SupplyBridge_Logger $logger
	) {}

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
}
