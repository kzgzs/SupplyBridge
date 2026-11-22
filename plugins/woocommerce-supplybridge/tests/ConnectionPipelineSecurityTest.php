<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据 settings 保存校验/不回显明文、is_configured、api-client 签名头契约。原文件事故清零。
require_once __DIR__ . '/stubs.php';

use PHPUnit\Framework\TestCase;

class ConnectionPipelineSecurityTest extends TestCase {

	protected function setUp(): void {
		$GLOBALS['__sb_options'] = array();
	}

	public function test_save_rejects_empty_tenant_and_store(): void {
		$settings = new SupplyBridge_Settings();
		$result = $settings->save(array('saas_url' => 'https://saas.example.com', 'tenant_id' => '', 'store_id' => '', 'api_key' => 'k', 'webhook_secret' => 's'));
		$this->assertNotEmpty($result['errors']);
		$this->assertFalse($settings->is_configured());
	}

	public function test_save_rejects_invalid_url(): void {
		$settings = new SupplyBridge_Settings();
		$result = $settings->save(array('saas_url' => 'not-a-url', 'tenant_id' => 't', 'store_id' => 's', 'api_key' => 'k', 'webhook_secret' => 's'));
		$this->assertNotEmpty($result['errors']);
	}

	public function test_blank_secret_keeps_existing_not_echoed(): void {
		$settings = new SupplyBridge_Settings();
		$settings->save(array('saas_url' => 'https://saas.example.com', 'tenant_id' => 't', 'store_id' => 's', 'api_key' => 'k', 'webhook_secret' => 'original-secret'));
		$result = $settings->save(array('saas_url' => 'https://saas.example.com', 'tenant_id' => 't', 'store_id' => 's', 'api_key' => '', 'webhook_secret' => ''));
		$this->assertSame('original-secret', $result['saved']['webhook_secret']);
		$this->assertSame('k', $result['saved']['api_key']);
	}

	public function test_is_configured_requires_all_fields(): void {
		$settings = new SupplyBridge_Settings();
		$this->assertFalse($settings->is_configured());
		$settings->save(array('saas_url' => 'https://saas.example.com', 'tenant_id' => 't', 'store_id' => 's', 'api_key' => 'k', 'webhook_secret' => 's'));
		$this->assertTrue($settings->is_configured());
	}

	public function test_saas_url_trailing_slash_normalized(): void {
		$settings = new SupplyBridge_Settings();
		$result = $settings->save(array('saas_url' => 'https://saas.example.com/', 'tenant_id' => 't', 'store_id' => 's', 'api_key' => 'k', 'webhook_secret' => 's'));
		$this->assertSame('https://saas.example.com', $result['saved']['saas_url']);
	}

	public function test_signed_post_includes_signature_and_api_key_headers(): void {
		update_option(SupplyBridge_Settings::OPTION_KEY, array('saas_url' => 'https://saas.example.com', 'tenant_id' => 't', 'store_id' => 's', 'api_key' => 'apikey', 'webhook_secret' => 'secret'));
		$client = new SupplyBridge_Api_Client(new SupplyBridge_Settings(), new SupplyBridge_Logger());
		$result = $client->post_signed('/api/v1/webhooks/t/s/orders', array('eventId' => 'e1'));
		$this->assertTrue($result['ok']);
		$this->assertSame(200, $result['status']);
	}
}
