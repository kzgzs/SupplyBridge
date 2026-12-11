<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */

use PHPUnit\Framework\TestCase;

/**
 * 日志读取回归：WC_Logger 不存在 get_log_entries() 方法（生产致命错误来源），
 * recent() 必须改为直接读取 wc-logs 文件并安全解析，任何缺失场景都不得抛致命错误。
 */

if (!function_exists('wc_get_log_file_path')) {
	function wc_get_log_file_path($handle) {
		return isset($GLOBALS['__sb_log_path'][$handle]) ? $GLOBALS['__sb_log_path'][$handle] : '';
	}
}

class LoggerTest extends TestCase {

	private string $logFile = '';

	protected function setUp(): void {
		$tmp = tempnam(sys_get_temp_dir(), 'sb_log_');
		$this->assertNotFalse($tmp);
		$this->logFile = $tmp;
		$GLOBALS['__sb_log_path'] = array('supplybridge' => $this->logFile);
	}

	protected function tearDown(): void {
		if (is_file($this->logFile)) {
			unlink($this->logFile);
		}
		unset($GLOBALS['__sb_log_path']);
	}

	public function test_missing_log_file_returns_empty_without_fatal(): void {
		unlink($this->logFile);
		$this->assertSame(array(), (new SupplyBridge_Logger())->recent());
	}

	public function test_recent_parses_official_wc_file_format(): void {
		// 与 WC_Log_Handler::format_entry 写出的真实格式一致：gmdate('c') + 大写级别 + 消息
		file_put_contents(
			$this->logFile,
			"2026-12-11T08:00:00+00:00 INFO 连接正常\n" .
			"2026-12-11T08:05:00+00:00 ERROR 推送失败 order_id=12\n" .
			"12-11-2026 @ 08:06:33 - 旧版 WC_Logger::add 写入的条目\n"
		);
		$entries = (new SupplyBridge_Logger())->recent();
		$this->assertCount(3, $entries);
		$this->assertSame('2026-12-11T08:00:00+00:00', $entries[0]['timestamp']);
		$this->assertSame('info', $entries[0]['level']);
		$this->assertSame('连接正常', $entries[0]['message']);
		$this->assertSame('error', $entries[1]['level']);
		$this->assertSame('推送失败 order_id=12', $entries[1]['message']);
		$this->assertSame('info', $entries[2]['level']);
		$this->assertSame('旧版 WC_Logger::add 写入的条目', $entries[2]['message']);
	}

	public function test_multiline_entry_counts_as_one_record(): void {
		file_put_contents(
			$this->logFile,
			"2026-12-11T08:00:00+00:00 INFO 第一条\n" .
			"2026-12-11T08:01:00+00:00 ERROR 堆栈开始\n#0 /wp/test.php(1)\n#1 /wp/test.php(2)\n"
		);
		$entries = (new SupplyBridge_Logger())->recent();
		$this->assertCount(2, $entries);
		$this->assertSame("堆栈开始\n#0 /wp/test.php(1)\n#1 /wp/test.php(2)", $entries[1]['message']);
	}

	public function test_large_file_reads_only_tail(): void {
		$fp = fopen($this->logFile, 'wb');
		fwrite($fp, str_repeat('x', 100 * 1024) . "\n");
		for ($i = 1; $i <= 3; $i++) {
			fwrite($fp, "2026-12-11T08:00:0{$i}+00:00 INFO 尾部第{$i}条\n");
		}
		fclose($fp);
		$entries = (new SupplyBridge_Logger())->recent(10);
		$this->assertCount(3, $entries);
		$this->assertSame('尾部第1条', $entries[0]['message']);
		$this->assertSame('尾部第3条', $entries[2]['message']);
	}

	public function test_recent_respects_limit_and_keeps_newest(): void {
		$lines = '';
		for ($i = 1; $i <= 5; $i++) {
			$lines .= "2026-12-11T08:00:0{$i}+00:00 WARNING 第{$i}条\n";
		}
		file_put_contents($this->logFile, $lines);
		$entries = (new SupplyBridge_Logger())->recent(2);
		$this->assertCount(2, $entries);
		$this->assertSame('第4条', $entries[0]['message']);
		$this->assertSame('第5条', $entries[1]['message']);
	}

	public function test_malformed_line_falls_back_to_raw_message(): void {
		file_put_contents($this->logFile, "这行没有标准前缀\n");
		$entries = (new SupplyBridge_Logger())->recent();
		$this->assertCount(1, $entries);
		$this->assertSame('这行没有标准前缀', $entries[0]['message']);
		$this->assertSame('', $entries[0]['timestamp']);
	}

	public function test_info_does_not_fatal_without_wc_logger(): void {
		// 测试环境无 wc_get_logger()，应走 error_log 兜底而不是报错
		(new SupplyBridge_Logger())->info('无 WC 环境兜底写入');
		$this->assertTrue(true);
	}
}
