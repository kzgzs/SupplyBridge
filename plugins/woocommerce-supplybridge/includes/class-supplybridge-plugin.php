<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 插件主类：装配各组件并挂载。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Plugin {

	private SupplyBridge_Settings $settings;
	private SupplyBridge_Logger $logger;
	private SupplyBridge_Api_Client $client;
	private SupplyBridge_Retry_Queue $retry;
	private SupplyBridge_Order_Sync $order_sync;
	private SupplyBridge_Sku_Sync $sku_sync;
	private SupplyBridge_Shipment_Service $shipment_service;
	private SupplyBridge_Webhook_Endpoint $endpoint;
	private SupplyBridge_Admin_Page $admin_page;

	public function __construct(
		SupplyBridge_Settings $settings,
		SupplyBridge_Logger $logger,
		SupplyBridge_Api_Client $client
	) {
		$this->settings = $settings;
		$this->logger = $logger;
		$this->client = $client;
		$this->retry = new SupplyBridge_Retry_Queue();
		$this->order_sync = new SupplyBridge_Order_Sync($settings, $client, $logger, $this->retry);
		$this->sku_sync = new SupplyBridge_Sku_Sync($settings, $client, $logger, $this->retry);
		$this->shipment_service = new SupplyBridge_Shipment_Service($logger);
		$this->endpoint = new SupplyBridge_Webhook_Endpoint($settings, $this->shipment_service, $logger);
		$this->admin_page = new SupplyBridge_Admin_Page($settings, $client, $this->order_sync, $this->sku_sync, $logger);
	}

	/**
	 * 初始化全部挂载点。
	 *
	 * @return void
	 */
	public function init(): void {
		// 允许 SaaS API 使用常见部署/开发端口；签名与凭据校验不受影响。
		add_filter('http_allowed_safe_ports', function (array $ports): array {
			return array_values(array_unique(array_merge($ports, array(3000, 8080, 8443))));
		});
		// 本地 Docker 开发时，host.docker.internal 解析到宿主内网地址；
		// 仅对该主机精确放行 SSRF 校验，生产环境请使用公网 HTTPS 域名。
		add_filter('http_request_host_is_external', function (bool $external, string $host): bool {
			return $external || 'host.docker.internal' === $host;
		}, 10, 2);
		$this->order_sync->hooks();
		add_action('rest_api_init', array($this->endpoint, 'register'));
		add_action('admin_menu', array($this->admin_page, 'register_menu'));
		add_action(SupplyBridge_Retry_Queue::HOOK, function ($job) {
			$this->retry->process((array) $job, $this->order_sync, $this->sku_sync, $this->logger);
		});
	}

	public function get_settings(): SupplyBridge_Settings {
		return $this->settings;
	}
}
