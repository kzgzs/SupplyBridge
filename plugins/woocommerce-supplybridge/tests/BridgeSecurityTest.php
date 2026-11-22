<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据 alibaba-executor 安全契约（时间戳±300/Nonce白名单/验签/防重放失败关闭）。原文件事故清零。
require_once __DIR__ . '/stubs.php';
require_once dirname(__DIR__) . '/includes/class-supplybridge-alibaba-executor.php';

use PHPUnit\Framework\TestCase;

class BridgeSecurityTest extends TestCase {

	private SupplyBridge_Alibaba_Executor $exec;
	private string $secret = 'test-webhook-secret';
	private int $now = 1700000000;

	protected function setUp(): void {
		$GLOBALS['__sb_options'] = array();
		update_option(SupplyBridge_Settings::OPTION_KEY, array(
			'saas_url' => 'https://saas.example.com', 'tenant_id' => 'tenant-1', 'store_id' => 'store-1',
			'api_key' => 'k', 'webhook_secret' => $this->secret,
		));
		$this->exec = new SupplyBridge_Alibaba_Executor(new SupplyBridge_Settings(), new SupplyBridge_Logger());
	}

	private function signedHeaders(string $raw, string $nonce = 'abcdef01', ?string $ts = null): array {
		$ts ??= (string) $this->now;
		$canonical = SupplyBridge_Alibaba_Executor::canonical('POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', 'tenant-1', 'store-1', $ts, $nonce, hash('sha256', $raw));
		return array(
			'x-sb-timestamp' => $ts, 'x-sb-nonce' => $nonce, 'x-sb-tenant' => 'tenant-1', 'x-sb-store' => 'store-1',
			'x-sb-signature' => SupplyBridge_Signature::sign($canonical, $this->secret),
		);
	}

	public function test_valid_request_passes(): void {
		$raw = '{"action":"capabilities","tenantId":"tenant-1","storeId":"store-1"}';
		$res = $this->exec->handle($this->signedHeaders($raw), $raw, 'POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', $this->now);
		$this->assertTrue($res['ok']);
	}

	public function test_expired_timestamp_rejected(): void {
		$raw = '{"action":"capabilities"}';
		$res = $this->exec->handle($this->signedHeaders($raw, 'abcdef02', (string) ($this->now - 400)), $raw, 'POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', $this->now);
		$this->assertFalse($res['ok']);
		$this->assertSame('BRIDGE_TIMESTAMP_INVALID', $res['errorCode']);
	}

	public function test_bad_nonce_rejected(): void {
		$raw = '{"action":"capabilities"}';
		$res = $this->exec->handle($this->signedHeaders($raw, 'zz'), $raw, 'POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', $this->now);
		$this->assertFalse($res['ok']);
		$this->assertSame('BRIDGE_NONCE_INVALID', $res['errorCode']);
	}

	public function test_tampered_body_rejected(): void {
		$raw = '{"action":"capabilities"}';
		$headers = $this->signedHeaders($raw, 'abcdef03');
		$res = $this->exec->handle($headers, '{"action":"createPurchaseOrder"}', 'POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', $this->now);
		$this->assertFalse($res['ok']);
		$this->assertSame('BRIDGE_SIGNATURE_INVALID', $res['errorCode']);
	}

	public function test_nonce_replay_rejected(): void {
		$raw = '{"action":"capabilities"}';
		$first = $this->exec->handle($this->signedHeaders($raw, 'abcdef04'), $raw, 'POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', $this->now);
		$this->assertTrue($first['ok']);
		$second = $this->exec->handle($this->signedHeaders($raw, 'abcdef04'), $raw, 'POST', SupplyBridge_Alibaba_Executor::PATH, 'localhost', $this->now);
		$this->assertFalse($second['ok']);
		$this->assertSame('BRIDGE_NONCE_REPLAY', $second['errorCode']);
	}
}
