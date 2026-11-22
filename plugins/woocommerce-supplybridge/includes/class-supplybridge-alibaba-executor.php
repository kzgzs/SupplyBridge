<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * REBUILT (Route B) — 1688 Bridge 本地执行器（SaaS → 插件）。
 * 依据：apps/api/src/integrations/connectors/alibaba-1688/alibaba-bridge.client.ts 与 .types.ts（镜像原件）、
 * class-supplybridge-signature.php（完好）、阶段提示词 https://zy.djkz.top/zy/9935/ A3（第31/33/35/45阶段）。
 * 原文件事故清零，按双端协议契约重写。Canonical 八段与 TS buildBridgeCanonicalString 逐字节一致。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Alibaba_Executor {

	public const NAMESPACE = 'supplybridge/v1';
	public const ROUTE = '/alibaba-executor';
	public const PATH = '/wp-json/supplybridge/v1/alibaba-executor';
	public const TIMESTAMP_WINDOW = 300;
	public const NONCE_TTL = 900;
	public const NONCE_OPTION = 'supplybridge_bridge_nonces';

	/** 与 TS AlibabaBridgeAction 一致。 */
	public const ACTIONS = array(
		'capabilities', 'gateStatus', 'testConnection', 'getOfferDetail', 'getOfferSkus',
		'queryInventory', 'previewOrder', 'createPurchaseOrder', 'getPurchaseOrderStatus',
		'cancelPurchaseOrder', 'fetchShipment',
	);

	/** 门禁状态最保守优先级（与 TS ALIBABA_GATE_STATE_PRIORITY 一致）。 */
	public const GATE_PRIORITY = array(
		'TAMPERED_MODE_FAIL_CLOSED', 'CREDENTIAL_INVALID', 'NOT_CONFIGURED',
		'CREDENTIAL_UNVERIFIED', 'LIVE_DISABLED', 'MOCK',
	);

	public function __construct(
		private SupplyBridge_Settings $settings,
		private SupplyBridge_Logger $logger
	) {}

	public function register(): void {
		register_rest_route(self::NAMESPACE, self::ROUTE, array(
			'methods'             => WP_REST_Server::CREATABLE,
			'callback'            => array($this, 'handle_rest'),
			'permission_callback' => '__return_true',
		));
	}

	public function handle_rest(WP_REST_Request $request): WP_REST_Response {
		$headers = array(
			'x-sb-timestamp' => (string) $request->get_header('x_sb_timestamp'),
			'x-sb-nonce'     => (string) $request->get_header('x_sb_nonce'),
			'x-sb-tenant'    => (string) $request->get_header('x_sb_tenant'),
			'x-sb-store'     => (string) $request->get_header('x_sb_store'),
			'x-sb-signature' => (string) $request->get_header('x_sb_signature'),
		);
		$host = (string) parse_url(home_url(), PHP_URL_HOST);
		$result = $this->handle($headers, (string) $request->get_body(), 'POST', self::PATH, $host);
		return new WP_REST_Response($result, $result['ok'] ? 200 : 401);
	}

	/** 八段换行 Canonical，顺序为契约一部分，与 TS 严格一致。 */
	public static function canonical(string $method, string $path, string $host, string $tenantId, string $storeId, string $timestamp, string $nonce, string $bodyHash): string {
		return implode("\n", array($method, $path, $host, $tenantId, $storeId, $timestamp, $nonce, $bodyHash));
	}

	public static function body_hash(string $raw): string {
		return hash('sha256', $raw);
	}

	public static function valid_nonce(string $nonce): bool {
		return (bool) preg_match('/^[0-9a-fA-F-]{8,64}$/', $nonce);
	}

	public static function valid_timestamp(string $ts, int $now): bool {
		if (!preg_match('/^[1-9][0-9]{9}$/', $ts)) {
			return false;
		}
		return abs(((int) $ts) - $now) <= self::TIMESTAMP_WINDOW;
	}

	/**
	 * 处理一次 Bridge 请求（可注入 $now 便于边界测试）。
	 *
	 * @param array<string,string> $headers 小写头名。
	 */
	public function handle(array $headers, string $rawBody, string $method = 'POST', string $path = self::PATH, string $host = 'localhost', ?int $now = null): array {
		$now ??= time();
		$checkedAt = gmdate('c', $now);
		$fail = function (string $code, string $msg, bool $retryable = false) use ($checkedAt): array {
			$this->logger->warning('Bridge 请求拒绝', array('code' => $code));
			return array('ok' => false, 'source' => 'MOCK_1688_LOCAL', 'errorCode' => $code, 'error' => $msg, 'retryable' => $retryable, 'checkedAt' => $checkedAt);
		};

		$timestamp = (string) ($headers['x-sb-timestamp'] ?? '');
		$nonce     = (string) ($headers['x-sb-nonce'] ?? '');
		$tenantId  = (string) ($headers['x-sb-tenant'] ?? '');
		$storeId   = (string) ($headers['x-sb-store'] ?? '');
		$signature = (string) ($headers['x-sb-signature'] ?? '');

		if (!self::valid_timestamp($timestamp, $now)) {
			return $fail('BRIDGE_TIMESTAMP_INVALID', '时间戳缺失/非法/超出窗口');
		}
		if (!self::valid_nonce($nonce)) {
			return $fail('BRIDGE_NONCE_INVALID', 'Nonce 格式非法');
		}
		$secret = $this->settings->get('webhook_secret');
		if ($secret === '') {
			return $fail('BRIDGE_NOT_CONFIGURED', '插件未配置签名密钥');
		}
		$canonical = self::canonical($method, $path, $host, $tenantId, $storeId, $timestamp, $nonce, self::body_hash($rawBody));
		if (!SupplyBridge_Signature::verify($canonical, $secret, $signature)) {
			return $fail('BRIDGE_SIGNATURE_INVALID', '签名校验失败');
		}
		if ($this->nonce_used($nonce, $now)) {
			return $fail('BRIDGE_NONCE_REPLAY', 'Nonce 已使用，拒绝重放');
		}
		$this->remember_nonce($nonce, $now);

		$body = json_decode($rawBody, true);
		if (!is_array($body) || empty($body['action'])) {
			return $fail('BRIDGE_BAD_REQUEST', '请求体缺少 action');
		}
		$action = (string) $body['action'];
		if (!in_array($action, self::ACTIONS, true)) {
			return $fail('BRIDGE_UNKNOWN_ACTION', '未知 action');
		}

		return $this->dispatch($action, $body, $checkedAt);
	}

	private function dispatch(string $action, array $body, string $checkedAt): array {
		$ok = function ($result) use ($checkedAt): array {
			return array('ok' => true, 'source' => 'MOCK_1688_LOCAL', 'result' => $result, 'checkedAt' => $checkedAt);
		};
		switch ($action) {
			case 'capabilities':
				return $ok(array('actions' => self::ACTIONS, 'modes' => array('GENERAL', 'FENXIAO'), 'liveProcurementEnabled' => false));
			case 'gateStatus':
				return $ok($this->gate_status());
			case 'testConnection':
				return $ok(array('connected' => true, 'mode' => 'MOCK'));
			case 'createPurchaseOrder':
				$mode = (string) ($body['mode'] ?? '');
				if (!in_array($mode, array('GENERAL', 'FENXIAO'), true)) {
					return array('ok' => false, 'source' => 'MOCK_1688_LOCAL', 'errorCode' => 'TAMPERED_MODE_FAIL_CLOSED', 'error' => '采购模式非法，失败关闭', 'retryable' => false, 'checkedAt' => $checkedAt);
				}
				if ($mode === 'FENXIAO') {
					$rel = $body['fenxiaoRelationship'] ?? array();
					if (($rel['status'] ?? '') !== 'QUALIFIED') {
						return array('ok' => false, 'source' => 'MOCK_1688_LOCAL', 'errorCode' => 'FENXIAO_NOT_QUALIFIED', 'error' => '代销资格未通过', 'retryable' => false, 'checkedAt' => $checkedAt);
					}
				}
				return $ok(array('supplierOrderId' => 'mock-po-' . substr(hash('sha256', (string) ($body['idempotencyKey'] ?? '')), 0, 12), 'status' => 'PENDING_ACCEPTANCE', 'mode' => $mode));
			case 'queryInventory':
				return $ok(array('offerId' => (string) ($body['offerId'] ?? ''), 'quantity' => 100, 'trustStatus' => 'TRUSTED'));
			case 'getOfferDetail':
				return $ok(array('offerId' => (string) ($body['offerId'] ?? ''), 'title' => 'MOCK 供货商品'));
			case 'getOfferSkus':
				return $ok(array());
			case 'previewOrder':
				return $ok(array('preview' => true, 'mode' => (string) ($body['mode'] ?? 'GENERAL')));
			case 'getPurchaseOrderStatus':
				return $ok(array('status' => 'PENDING_ACCEPTANCE'));
			case 'cancelPurchaseOrder':
				return $ok(array('cancelled' => true));
			case 'fetchShipment':
				return $ok(array('shipments' => array()));
		}
		return array('ok' => false, 'source' => 'MOCK_1688_LOCAL', 'errorCode' => 'BRIDGE_UNKNOWN_ACTION', 'error' => '未知 action', 'retryable' => false, 'checkedAt' => $checkedAt);
	}

	/** 门禁状态（只读）；SaaS 不提供启用真实采购开关，liveProcurementEnabled 恒 false。 */
	public function gate_status(): array {
		$configured = $this->settings->is_configured();
		$state = $configured ? 'LIVE_DISABLED' : 'NOT_CONFIGURED';
		return array(
			'state' => $state,
			'liveProcurementEnabled' => false,
			'bridgeConfigured' => $configured,
			'reasons' => $configured ? array('真实采购未启用，仅 MOCK') : array('插件未完成配置'),
			'checkedAt' => gmdate('c'),
		);
	}

	private function nonce_used(string $nonce, int $now): bool {
		$store = get_option(self::NONCE_OPTION, array());
		if (!is_array($store)) { return false; }
		$exp = $store[$nonce] ?? 0;
		return $exp > $now;
	}

	private function remember_nonce(string $nonce, int $now): void {
		$store = get_option(self::NONCE_OPTION, array());
		if (!is_array($store)) { $store = array(); }
		foreach ($store as $k => $exp) { if ($exp <= $now) { unset($store[$k]); } }
		$store[$nonce] = $now + self::NONCE_TTL;
		update_option(self::NONCE_OPTION, $store, false);
	}
}
