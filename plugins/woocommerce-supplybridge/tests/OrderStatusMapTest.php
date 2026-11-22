<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */

use PHPUnit\Framework\TestCase;

class OrderStatusMapTest extends TestCase {

	private function sync(): SupplyBridge_Order_Sync {
		// map_status 是纯映射逻辑；构造依赖不会被调用，用真实无副作用对象装配。
		$settings = new SupplyBridge_Settings();
		$logger = new SupplyBridge_Logger();
		$client = new SupplyBridge_Api_Client($settings, $logger);
		$retry = new SupplyBridge_Retry_Queue();
		return new SupplyBridge_Order_Sync($settings, $client, $logger, $retry);
	}

	public static function statusProvider(): array {
		return array(
			array('processing', 'PROCESSING'),
			array('wc-processing', 'PROCESSING'),
			array('completed', 'COMPLETED'),
			array('cancelled', 'CANCELLED'),
			array('failed', 'CANCELLED'),
			array('refunded', 'REFUNDED'),
			array('on-hold', 'PENDING'),
			array('pending', 'PENDING'),
		);
	}

	/**
	 * @dataProvider statusProvider
	 */
	public function test_map_status(string $input, string $expected): void {
		$this->assertSame($expected, $this->sync()->map_status($input));
	}
}
