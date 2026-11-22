<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 基于 WC_Logger 的连接日志，绝不记录密钥/签名等敏感信息。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Logger {

	private string $handle = 'supplybridge';

	/**
	 * 写日志前脱敏。
	 *
	 * @param string $level   级别。
	 * @param string $message 内容。
	 * @param array<mixed> $context 上下文。
	 * @return void
	 */
	public function log(string $level, string $message, array $context = array()): void {
		if (!function_exists('wc_get_logger')) {
			error_log('[supplybridge] ' . $message); // phpcs:ignore WordPress.PHP.DevelopmentFunctions
			return;
		}
		// 主动剔除可能的密钥字段。
		foreach (array('api_key', 'webhook_secret', 'authorization', 'signature') as $sensitive) {
			unset($context[$sensitive]);
		}
		wc_get_logger()->log($level, $message, array_merge(array('source' => $this->handle), $context));
	}

	public function info(string $message, array $context = array()): void {
		$this->log('info', $message, $context);
	}

	public function warning(string $message, array $context = array()): void {
		$this->log('warning', $message, $context);
	}

	public function error(string $message, array $context = array()): void {
		$this->log('error', $message, $context);
	}

	/**
	 * 读取最近日志条目（管理后台展示）。
	 *
	 * @param int $limit 行数。
	 * @return array<int,array{timestamp:string,level:string,message:string}>
	 */
	public function recent(int $limit = 20): array {
		$entries = array();
		if (!function_exists('wc_get_logger')) {
			return $entries;
		}
		$logs = wc_get_logger()->get_log_entries($this->handle, array('per_page' => $limit));
		foreach ($logs as $entry) {
			$entries[] = array(
				'timestamp' => $entry->datetime ?? '',
				'level'     => $entry->level ?? '',
				'message'   => $entry->message ?? '',
			);
		}
		return $entries;
	}
}
