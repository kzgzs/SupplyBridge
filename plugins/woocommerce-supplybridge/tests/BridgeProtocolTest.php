<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据 alibaba-bridge.client.ts canonical/sign 契约与共享向量 alibaba-purchase-vectors.json。
// 原文件事故清零。验证 PHP 端与 TS 端对同一向量产出逐字节一致的 canonical/bodyHash/signature。
require_once __DIR__ . '/stubs.php';
require_once dirname(__DIR__) . '/includes/class-supplybridge-alibaba-executor.php';

use PHPUnit\Framework\TestCase;

class BridgeProtocolTest extends TestCase {

	private array $vectors;

	protected function setUp(): void {
		$this->vectors = json_decode(file_get_contents(__DIR__ . '/fixtures/alibaba-purchase-vectors.json'), true);
	}

	public function test_canonical_matches_shared_vectors(): void {
		foreach ($this->vectors['cases'] as $case) {
			$canonical = SupplyBridge_Alibaba_Executor::canonical(
				$this->vectors['method'], $this->vectors['path'], $this->vectors['host'],
				$case['request']['tenantId'] ?? '', $case['storeId'], $case['timestamp'], $case['nonce'], $case['expected']['bodyHash']
			);
			$this->assertSame($case['expected']['canonical'], $canonical, $case['name']);
		}
	}

	public function test_body_hash_matches_shared_vectors(): void {
		foreach ($this->vectors['cases'] as $case) {
			$this->assertSame($case['expected']['bodyHash'], SupplyBridge_Alibaba_Executor::body_hash($case['rawBody']), $case['name']);
		}
	}

	public function test_signature_matches_shared_vectors(): void {
		foreach ($this->vectors['cases'] as $case) {
			$sig = SupplyBridge_Signature::sign($case['expected']['canonical'], $this->vectors['secret']);
			$this->assertSame($case['expected']['signature'], $sig, $case['name']);
		}
	}

	public function test_canonical_is_eight_newline_segments(): void {
		$case = $this->vectors['cases'][0];
		$this->assertSame(7, substr_count($case['expected']['canonical'], "\n"));
	}
}
