<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * HMAC-SHA256 签名工具。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Signature {

	/**
	 * 生成签名。
	 *
	 * @param string $raw_body 原始请求体。
	 * @param string $secret   密钥。
	 * @return string
	 */
	public static function sign(string $raw_body, string $secret): string {
		return 'sha256=' . hash_hmac('sha256', $raw_body, $secret);
	}

	/**
	 * 恒定时间比较校验签名。
	 *
	 * @param string $raw_body  原始请求体。
	 * @param string $secret    密钥。
	 * @param string $signature 待校验签名（可含 sha256= 前缀）。
	 * @return bool
	 */
	public static function verify(string $raw_body, string $secret, string $signature): bool {
		if ($signature === '') {
			return false;
		}
		if (str_starts_with($signature, 'sha256=')) {
			$signature = substr($signature, 7);
		}
		$expected = hash_hmac('sha256', $raw_body, $secret);
		return hash_equals($expected, $signature);
	}
}
