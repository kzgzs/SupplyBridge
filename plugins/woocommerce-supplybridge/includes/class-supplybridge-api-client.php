<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * SaaS API HTTP 客户端：连接测试、订单事件推送、SKU 同步。
 * 所有请求使用 HMAC 签名 + 凭据头，密钥不进入日志。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Api_Client {

	public function __construct(
		private SupplyBridge_Settings $settings,
		private SupplyBridge_Logger $logger
	) {}

	/**
	 * 发起带签名的 POST 请求。
	 *
	 * @param string               $path  API 路径。
	 * @param array<string,mixed>  $body  请求体。
	 * @param int                  $timeout 超时秒。
	 * @return array{ok:bool,status:int,data:mixed,error:string}
	 */
	public function post_signed(string $path, array $body, int $timeout = 15): array {
		$raw = wp_json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
		if ($raw === false) {
			return array('ok' => false, 'status' => 0, 'data' => null, 'error' => '请求体序列化失败');
		}

		$signature = SupplyBridge_Signature::sign($raw, $this->settings->get('webhook_secret'));
		$response = wp_safe_remote_post(
			$this->settings->get('saas_url') . $path,
			array(
				'timeout'  => $timeout,
				'headers'  => array(
					'Content-Type'              => 'application/json',
					'X-SupplyBridge-Signature'  => $signature,
					'X-SupplyBridge-Api-Key'    => $this->settings->get('api_key'),
				),
				'body'     => $raw,
				// 仅允许本地/HTTPS 回环等安全地址由 wp_safe_remote_post 控制。
			)
		);

		if (is_wp_error($response)) {
			$code = $response->get_error_code();
			$this->logger->warning('SaaS 请求失败', array('path' => $path, 'code' => $code));
			return array('ok' => false, 'status' => 0, 'data' => null, 'error' => $response->get_error_message());
		}

		$status = wp_remote_retrieve_response_code($response);
		$raw_body = wp_remote_retrieve_body($response);
		$data = json_decode($raw_body, true);
		$ok = $status >= 200 && $status < 300;
		if (!$ok) {
			$this->logger->warning('SaaS 返回非成功状态', array('path' => $path, 'status' => $status));
		}
		return array(
			'ok'     => $ok,
			'status' => $status,
			'data'   => $data,
			'error'  => $ok ? '' : ('HTTP ' . $status),
		);
	}

	/**
	 * 连接测试。
	 *
	 * @return array{ok:bool,error:string}
	 */
	public function test_connection(): array {
		$settings = $this->settings->all();
		$body = array(
			'eventId'   => 'connect-' . wp_generate_uuid4(),
			'topic'     => 'connect.test',
			'timestamp' => current_time('c'),
			'siteUrl'   => home_url(),
		);
		$path = sprintf(
			'/api/v1/webhooks/%s/%s/connect-test',
			rawurlencode($settings['tenant_id']),
			rawurlencode($settings['store_id'])
		);
		$result = $this->post_signed($path, $body, 10);
		if ($result['ok']) {
			$this->logger->info('连接测试成功');
		}
		return array('ok' => $result['ok'], 'error' => $result['error']);
	}
}
