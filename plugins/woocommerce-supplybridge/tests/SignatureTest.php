<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */

use PHPUnit\Framework\TestCase;

class SignatureTest extends TestCase {

	private string $secret = 'test-webhook-secret';

	public function test_sign_produces_sha256_prefixed_hex(): void {
		$signature = SupplyBridge_Signature::sign('{"a":1}', $this->secret);
		$this->assertStringStartsWith('sha256=', $signature);
		$hex = substr($signature, 7);
		$this->assertSame(64, strlen($hex));
		$this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $hex);
	}

	public function test_signature_is_deterministic_and_verifies(): void {
		$raw = '{"eventId":"evt_1"}';
		$signature = SupplyBridge_Signature::sign($raw, $this->secret);
		$this->assertTrue(SupplyBridge_Signature::verify($raw, $this->secret, $signature));
	}

	public function test_verify_accepts_signature_without_prefix(): void {
		$raw = 'payload';
		$hex = hash_hmac('sha256', $raw, $this->secret);
		$this->assertTrue(SupplyBridge_Signature::verify($raw, $this->secret, $hex));
	}

	public function test_tampered_body_fails_verification(): void {
		$signature = SupplyBridge_Signature::sign('original', $this->secret);
		$this->assertFalse(SupplyBridge_Signature::verify('tampered', $this->secret, $signature));
	}

	public function test_wrong_secret_fails_verification(): void {
		$signature = SupplyBridge_Signature::sign('body', $this->secret);
		$this->assertFalse(SupplyBridge_Signature::verify('body', 'another-secret', $signature));
	}

	public function test_empty_signature_fails(): void {
		$this->assertFalse(SupplyBridge_Signature::verify('body', $this->secret, ''));
	}
}
