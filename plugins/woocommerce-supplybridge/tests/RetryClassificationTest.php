<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据 retry-queue 指数退避与死信分类契约（MAX_ATTEMPTS=5）。原文件事故清零。
require_once __DIR__ . '/stubs.php';

use PHPUnit\Framework\TestCase;

class RetryClassificationTest extends TestCase {

	protected function setUp(): void {
		$GLOBALS['__sb_options'] = array();
		$GLOBALS['__sb_actions'] = array();
	}

	private function failingSync(): object {
		return new class {
			public function push_order($id, $retry = true): array { return array('ok' => false, 'error' => 'HTTP 500'); }
		};
	}
	private function okSync(): object {
		return new class {
			public function push_order($id, $retry = true): array { return array('ok' => true, 'error' => ''); }
		};
	}

	public function test_enqueue_schedules_action(): void {
		$queue = new SupplyBridge_Retry_Queue();
		$queue->enqueue('order', array('order_id' => 1), 1);
		$this->assertArrayHasKey(SupplyBridge_Retry_Queue::HOOK, $GLOBALS['__sb_actions']);
	}

	public function test_failure_reenqueues_with_incremented_attempts(): void {
		$queue = new SupplyBridge_Retry_Queue();
		$queue->process(array('type' => 'order', 'payload' => array('order_id' => 1), 'attempts' => 1), $this->failingSync(), new class { public function push_all($r = true) { return array('ok' => true); } }, new SupplyBridge_Logger());
		$jobs = $GLOBALS['__sb_actions'][SupplyBridge_Retry_Queue::HOOK];
		$last = end($jobs)[0];
		$this->assertSame(2, $last['attempts']);
	}

	public function test_success_does_not_reenqueue(): void {
		$queue = new SupplyBridge_Retry_Queue();
		$queue->process(array('type' => 'order', 'payload' => array('order_id' => 1), 'attempts' => 1), $this->okSync(), new class { public function push_all($r = true) { return array('ok' => true); } }, new SupplyBridge_Logger());
		$this->assertArrayNotHasKey(SupplyBridge_Retry_Queue::HOOK, $GLOBALS['__sb_actions']);
	}

	public function test_exceeding_max_attempts_goes_dead_letter(): void {
		$queue = new SupplyBridge_Retry_Queue();
		$queue->process(array('type' => 'order', 'payload' => array('order_id' => 1), 'attempts' => SupplyBridge_Retry_Queue::MAX_ATTEMPTS + 1), $this->failingSync(), new class { public function push_all($r = true) { return array('ok' => true); } }, new SupplyBridge_Logger());
		$dead = get_option('supplybridge_dead_letter', array());
		$this->assertCount(1, $dead);
		$this->assertSame('order', $dead[0]['type']);
		$this->assertArrayNotHasKey(SupplyBridge_Retry_Queue::HOOK, $GLOBALS['__sb_actions']);
	}
}
