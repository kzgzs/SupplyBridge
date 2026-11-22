<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据 alibaba-executor dispatch/门禁/模式白名单契约。原文件事故清零。
require_once __DIR__ . '/stubs.php';
require_once dirname(__DIR__) . '/includes/class-supplybridge-alibaba-executor.php';

use PHPUnit\Framework\TestCase;

class AlibabaExecutorTest extends TestCase {

	private SupplyBridge_Alibaba_Executor $exec;
	private string $secret = 'test-webhook-secret';
	private int $now = 1700000000;
	private int $seq = 0;

	protected function setUp(): void {
		$GLOBALS['__sb_options'] = array();
		update_option(SupplyBridge_Settings::OPTION_KEY, array(
			'saas_url' => 'https://saas.example.com', 'tenant_id' => 'tenant-1', 'store_id' => 'store-1',
			'api_key' => 'k', 'webhook_secret' => $this->secret,
		));
		$this->exec = new SupplyBridge_Alibaba_Executor(new SupplyBridge_Settings(), new SupplyBridge_Logger());
	}

	private function call(array $body): array {
		$this->seq++;
		$raw = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
		$nonce = sprintf('abcdef%02x', $this->seq);
		$ts = (string) $this->now;
		$canonical = SupplyBridge_Alibaba_Executor::canonical('POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', 'tenant-1', 'store-1', $ts, $nonce, hash('sha256', $raw));
		$headers = array('x-sb-timestamp' => $ts, 'x-sb-nonce' => $nonce, 'x-sb-tenant' => 'tenant-1', 'x-sb-store' => 'store-1', 'x-sb-signature' => SupplyBridge_Signature::sign($canonical, $this->secret));
		return $this->exec->handle($headers, $raw, 'POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', $this->now);
	}

	public function test_capabilities_lists_actions_and_modes(): void {
		$res = $this->call(array('action' => 'capabilities'));
		$this->assertTrue($res['ok']);
		$this->assertContains('createPurchaseOrder', $res['result']['actions']);
		$this->assertSame(array('GENERAL', 'FENXIAO'), $res['result']['modes']);
		$this->assertFalse($res['result']['liveProcurementEnabled']);
	}

	public function test_gate_status_live_disabled_when_configured(): void {
		$res = $this->call(array('action' => 'gateStatus'));
		$this->assertTrue($res['ok']);
		$this->assertFalse($res['result']['liveProcurementEnabled']);
		$this->assertSame('LIVE_DISABLED', $res['result']['state']);
	}

	public function test_create_general_ok(): void {
		$res = $this->call(array('action' => 'createPurchaseOrder', 'mode' => 'GENERAL', 'idempotencyKey' => 'idem-1', 'createItems' => array(array('offerId' => 'o1', 'quantity' => 1))));
		$this->assertTrue($res['ok']);
		$this->assertSame('GENERAL', $res['result']['mode']);
	}

	public function test_invalid_mode_fail_closed(): void {
		$res = $this->call(array('action' => 'createPurchaseOrder', 'mode' => 'HACKED'));
		$this->assertFalse($res['ok']);
		$this->assertSame('TAMPERED_MODE_FAIL_CLOSED', $res['errorCode']);
	}

	public function test_fenxiao_requires_qualified(): void {
		$bad = $this->call(array('action' => 'createPurchaseOrder', 'mode' => 'FENXIAO', 'fenxiaoRelationship' => array('status' => 'PENDING')));
		$this->assertFalse($bad['ok']);
		$this->assertSame('FENXIAO_NOT_QUALIFIED', $bad['errorCode']);
		$good = $this->call(array('action' => 'createPurchaseOrder', 'mode' => 'FENXIAO', 'fenxiaoRelationship' => array('status' => 'QUALIFIED')));
		$this->assertTrue($good['ok']);
	}

	public function test_unknown_action_rejected(): void {
		$res = $this->call(array('action' => 'dropTable'));
		$this->assertFalse($res['ok']);
		$this->assertSame('BRIDGE_UNKNOWN_ACTION', $res['errorCode']);
	}

	public function test_source_is_mock_without_real_credentials(): void {
		$res = $this->call(array('action' => 'testConnection'));
		$this->assertSame('MOCK_1688_LOCAL', $res['source']);
	}
}
