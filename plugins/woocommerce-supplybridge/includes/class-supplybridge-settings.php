<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 连接设置。所有敏感项仅存服务端选项，表单渲染时密码字段不回显明文。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Settings {

	public const OPTION_KEY = 'supplybridge_connection';

	/**
	 * 获取全部设置。
	 *
	 * @return array<string,string>
	 */
	public function all(): array {
		$defaults = array(
			'saas_url'        => '',
			'tenant_id'       => '',
			'store_id'        => '',
			'api_key'         => '',
			'webhook_secret'  => '',
			'auto_push'       => 'yes',
		);
		$saved = get_option(self::OPTION_KEY, array());
		if (!is_array($saved)) {
			$saved = array();
		}
		return wp_parse_args($saved, $defaults);
	}

	/**
	 * 获取单项。
	 *
	 * @param string $key 键名。
	 * @return string
	 */
	public function get(string $key): string {
		$all = $this->all();
		return isset($all[$key]) ? (string) $all[$key] : '';
	}

	/**
	 * 校验并保存设置。
	 *
	 * @param array<string,mixed> $input 原始输入。
	 * @return array{saved:array<string,string>,errors:array<int,string>}
	 */
	public function save(array $input): array {
		$errors = array();
		$current = $this->all();

		$saas_url = esc_url_raw((string) ($input['saas_url'] ?? ''), array('http', 'https'));
		if ($saas_url === '' || !filter_var($saas_url, FILTER_VALIDATE_URL)) {
			$errors[] = __('SaaS 地址必须是合法的 http/https URL。', 'supplybridge');
		}

		$tenant_id = sanitize_text_field((string) ($input['tenant_id'] ?? ''));
		$store_id  = sanitize_text_field((string) ($input['store_id'] ?? ''));
		if ($tenant_id === '' || $store_id === '') {
			$errors[] = __('租户 ID 与商城 ID 不能为空。', 'supplybridge');
		}

		// 密码字段留空表示沿用已保存值，避免明文回显。
		$api_key        = trim((string) ($input['api_key'] ?? ''));
		$webhook_secret = trim((string) ($input['webhook_secret'] ?? ''));
		if ($api_key === '' && $current['api_key'] === '') {
			$errors[] = __('专属 API 凭据不能为空。', 'supplybridge');
		}
		if ($webhook_secret === '' && $current['webhook_secret'] === '') {
			$errors[] = __('Webhook 签名密钥不能为空。', 'supplybridge');
		}

		$saved = array(
			'saas_url'       => untrailingslashit($saas_url),
			'tenant_id'      => $tenant_id,
			'store_id'       => $store_id,
			'api_key'        => $api_key !== '' ? $api_key : $current['api_key'],
			'webhook_secret' => $webhook_secret !== '' ? $webhook_secret : $current['webhook_secret'],
			'auto_push'      => !empty($input['auto_push']) ? 'yes' : 'no',
		);

		if (!$errors) {
			update_option(self::OPTION_KEY, $saved, false);
		}

		return array('saved' => $saved, 'errors' => $errors);
	}

	/**
	 * 是否已完成最小配置。
	 *
	 * @return bool
	 */
	public function is_configured(): bool {
		$s = $this->all();
		return $s['saas_url'] !== '' && $s['tenant_id'] !== '' && $s['store_id'] !== ''
			&& $s['api_key'] !== '' && $s['webhook_secret'] !== '';
	}
}
