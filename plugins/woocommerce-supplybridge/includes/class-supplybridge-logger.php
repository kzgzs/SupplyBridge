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
	 * WC_Logger 没有 get_log_entries() 公开方法（旧实现导致 Call to undefined method 致命错误），
	 * 这里直接读取 WooCommerce 写在 uploads/wc-logs 下的本插件日志文件并解析行格式。
	 * WC 官方写入格式（WC_Log_Handler::format_entry，上下文 JSON 不落盘）：
	 * `2026-12-11T08:00:00+00:00 INFO 消息`；旧版 WC_Logger::add 的 legacy 格式为
	 * `12-11-2026 @ 08:00:00 - 消息`。任何环境缺失都安全返回空数组，绝不抛致命错误。
	 *
	 * @param int $limit 行数。
	 * @return array<int,array{timestamp:string,level:string,message:string}>
	 */
	public function recent(int $limit = 20): array {
		$entries = array();
		$limit   = max(1, $limit);
		$path    = $this->logFilePath();
		if (!$path || !is_file($path) || !is_readable($path)) {
			return $entries;
		}
		$lines = $this->readTail($path);
		if (empty($lines)) {
			return $entries;
		}
		// 单条日志可能含换行（堆栈）：先按「时间戳开头」聚合成条，再取最近 N 条。
		$records = array();
		foreach ($lines as $line) {
			if ('' === trim($line)) {
				continue;
			}
			if ($this->isEntryStart($line) || empty($records)) {
				$records[] = $line;
			} else {
				$records[ count($records) - 1 ] .= "\n" . $line;
			}
		}
		foreach (array_slice($records, -1 * $limit) as $record) {
			$entries[] = $this->parseLine($record);
		}
		return $entries;
	}

	/**
	 * 只读文件末尾（日志上限默认 5MB，整文件读入浪费内存）；首个不完整行丢弃。
	 *
	 * @param string $path 文件路径。
	 * @return array<int,string>
	 */
	private function readTail(string $path): array {
		$size = filesize($path);
		if (false === $size || $size <= 0) {
			return array();
		}
		$window = 64 * 1024;
		$fp     = fopen($path, 'rb');
		if (false === $fp) {
			return array();
		}
		$start = max(0, $size - $window);
		fseek($fp, $start);
		$chunk = (string) fread($fp, $size - $start);
		fclose($fp);
		if ($start > 0) {
			$nl = strpos($chunk, "\n");
			if (false === $nl) {
				return array();
			}
			$chunk = substr($chunk, $nl + 1);
		}
		$lines = preg_split('/\r\n|\n|\r/', $chunk) ?: array();
		return array_values(array_filter($lines, static function ($l) {
			return '' !== trim($l);
		}));
	}

	/**
	 * 定位本插件的 WooCommerce 日志文件绝对路径。
	 *
	 * @return string|null
	 */
	private function logFilePath(): ?string {
		// 首选 WooCommerce 全局包装函数（3.0+ 自带），内部即 WC_Log_Handler_File。
		if (function_exists('wc_get_log_file_path')) {
			$path = wc_get_log_file_path($this->handle);
			if (is_string($path) && '' !== $path) {
				return $path;
			}
		}
		if (class_exists('WC_Log_Handler_File') && method_exists('WC_Log_Handler_File', 'get_log_file_path')) {
			$path = WC_Log_Handler_File::get_log_file_path($this->handle);
			if (is_string($path) && '' !== $path) {
				return $path;
			}
		}
		return null;
	}

	/**
	 * 解析单行 WC 文件日志；不符合标准格式时按原始消息兜底展示。
	 *
	 * @param string $line 原始行。
	 * @return array{timestamp:string,level:string,message:string}|null
	 */
	private function parseLine(string $line): array {
		// 官方格式：ISO8601(c) 时间 + 大写级别 + 消息。
		if (preg_match('/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:\d{2}|Z))\s+([A-Za-z]+)\s+(.*)$/s', $line, $m)) {
			return array(
				'timestamp' => $m[1],
				'level'     => strtolower($m[2]),
				'message'   => $m[3],
			);
		}
		// legacy 格式（WC_Logger::add）：无级别。
		if (preg_match('/^(\d{2}-\d{2}-\d{4} @ \d{2}:\d{2}:\d{2}) - (.*)$/s', $line, $m)) {
			return array(
				'timestamp' => $m[1],
				'level'     => 'info',
				'message'   => $m[2],
			);
		}
		return array(
			'timestamp' => '',
			'level'     => 'info',
			'message'   => $line,
		);
	}

	/**
	 * 是否为新日志条目的起始行（带时间戳前缀）。
	 *
	 * @param string $line 行。
	 * @return bool
	 */
	private function isEntryStart(string $line): bool {
		return 1 === preg_match('/^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}|\d{2}-\d{2}-\d{4} @ )/', $line);
	}
}
