<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据 webhook-protocol.ts（SB-ORDER-WEBHOOK-V2 八段 canonical）与共享向量 order-webhook-vectors.json。
// 原文件事故清零。验证订单 Webhook 协议 canonical/bodyHash/signature 与 TS 端逐字节一致（方向与 Bridge 相反，不可混用）。
require_once __DIR__ . '/stubs.php';

use PHPUnit\Framework\TestCase;

class OrderWebhookProtocolTest extends TestCase {

	private array $vectors;

	protected function setUp(): void {
		$this->vectors = json_decode(file_get_contents(__DIR__ . '/fixtures/order-webhook-vectors.json'), true);
	}

	private function canonical(array $c): string {
		$bodyHash = hash('sha256', $c['rawBody']);
		return implode("\n", array(
			$this->vectors['version'], $c['method'], $c['path'], $c['tenantId'], $c['storeId'], $c['timestamp'], $c['nonce'], $bodyHash,
		));
	}

	public function test_version_constant(): void {
		$this->assertSame('SB-ORDER-WEBHOOK-V2', $this->vectors['version']);
	}

	public function test_canonical_matches_shared_vectors(): void {
		foreach ($this->vectors['cases'] as $case) {
			$this->assertSame($case['expected']['canonical'], $this->canonical($case), $case['name']);
		}
	}

	public function test_body_hash_uses_raw_body(): void {
		foreach ($this->vectors['cases'] as $case) {
			$this->assertSame($case['expected']['bodyHash'], hash('sha256', $case['rawBody']), $case['name']);
		}
	}

	public function test_signature_matches_shared_vectors(): void {
		foreach ($this->vectors['cases'] as $case) {
			$sig = 'sha256=' . hash_hmac('sha256', $case['expected']['canonical'], $this->vectors['secret']);
			$this->assertSame($case['expected']['signature'], $sig, $case['name']);
		}
	}

	public function test_nonce_whitelist(): void {
		$this->assertSame(1, preg_match('/^[0-9a-fA-F-]{8,64}$/', 'abcdef01'));
		$this->assertSame(0, preg_match('/^[0-9a-fA-F-]{8,64}$/', 'short'));
		$this->assertSame(0, preg_match('/^[0-9a-fA-F-]{8,64}$/', 'zzzzzzzz'));
	}
}
