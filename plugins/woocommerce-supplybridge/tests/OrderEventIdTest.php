<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据 order-sync build_event 的 eventId 持久化幂等契约（_supplybridge_event_id）。原文件事故清零。
require_once __DIR__ . '/stubs.php';

use PHPUnit\Framework\TestCase;

class SB_Fake_Product {
	public function __construct(private string $sku, private string $price) {}
	public function get_sku(): string { return $this->sku; }
	public function get_price(): string { return $this->price; }
}
class SB_Fake_Item {
	public function __construct(private SB_Fake_Product $product, private string $name, private int $qty) {}
	public function get_product(): SB_Fake_Product { return $this->product; }
	public function get_name(): string { return $this->name; }
	public function get_quantity(): int { return $this->qty; }
}
class SB_Fake_Order {
	public array $meta = array();
	public int $saveCount = 0;
	public function get_items(): array { return array(new SB_Fake_Item(new SB_Fake_Product('SKU-1', '59.9'), 'T 恤', 2)); }
	public function get_meta($key, $single = true) { return $this->meta[$key] ?? ''; }
	public function update_meta_data($key, $value): void { $this->meta[$key] = $value; }
	public function save(): void { $this->saveCount++; }
	public function get_id(): int { return 90001; }
	public function get_order_number(): string { return 'ORD-90001'; }
	public function get_status(): string { return 'processing'; }
	public function get_currency(): string { return 'CNY'; }
	public function get_billing_email(): string { return 'buyer@example.com'; }
	public function get_shipping_first_name(): string { return '张'; }
	public function get_shipping_last_name(): string { return '三'; }
	public function get_shipping_address_1(): string { return '测试路1号'; }
	public function get_shipping_city(): string { return '南阳'; }
	public function get_shipping_postcode(): string { return '473000'; }
	public function get_shipping_country(): string { return 'CN'; }
}
if (!function_exists('wc_get_order')) {
	function wc_get_order($id) { return $GLOBALS['__sb_fake_order'] ?? false; }
}

class OrderEventIdTest extends TestCase {

	private SupplyBridge_Order_Sync $sync;
	private SB_Fake_Order $order;

	protected function setUp(): void {
		$GLOBALS['__sb_options'] = array();
		update_option(SupplyBridge_Settings::OPTION_KEY, array('saas_url' => 'https://saas.example.com', 'tenant_id' => 't', 'store_id' => 's', 'api_key' => 'k', 'webhook_secret' => 'sec'));
		$this->order = new SB_Fake_Order();
		$GLOBALS['__sb_fake_order'] = $this->order;
		$settings = new SupplyBridge_Settings();
		$logger = new SupplyBridge_Logger();
		$this->sync = new SupplyBridge_Order_Sync($settings, new SupplyBridge_Api_Client($settings, $logger), $logger, new SupplyBridge_Retry_Queue());
	}

	public function test_event_id_generated_and_persisted(): void {
		$event = $this->sync->build_event(90001);
		$this->assertNotEmpty($event['eventId']);
		$this->assertStringStartsWith('wc_evt_90001_', $event['eventId']);
		$this->assertSame($event['eventId'], $this->order->meta['_supplybridge_event_id']);
	}

	public function test_event_id_stable_across_calls(): void {
		$first = $this->sync->build_event(90001);
		$second = $this->sync->build_event(90001);
		$this->assertSame($first['eventId'], $second['eventId']);
		$this->assertSame(1, $this->order->saveCount);
	}

	public function test_status_mapping(): void {
		$this->assertSame('PROCESSING', $this->sync->map_status('wc-processing'));
		$this->assertSame('CANCELLED', $this->sync->map_status('wc-cancelled'));
		$this->assertSame('REFUNDED', $this->sync->map_status('wc-refunded'));
		$this->assertSame('COMPLETED', $this->sync->map_status('completed'));
	}

	public function test_customer_ref_is_hashed_not_plain_email(): void {
		$event = $this->sync->build_event(90001);
		$this->assertStringStartsWith('cust_', $event['customerRef']);
		$this->assertStringNotContainsString('buyer@example.com', $event['customerRef']);
	}

	public function test_missing_order_returns_null(): void {
		$GLOBALS['__sb_fake_order'] = false;
		$this->assertNull($this->sync->build_event(12345));
	}
}
