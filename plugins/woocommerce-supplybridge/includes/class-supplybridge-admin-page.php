<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 后台设置页面：连接配置、连接测试、SKU 同步、手动重推、日志查看。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Admin_Page {

	public function __construct(
		private SupplyBridge_Settings $settings,
		private SupplyBridge_Api_Client $client,
		private SupplyBridge_Order_Sync $order_sync,
		private SupplyBridge_Sku_Sync $sku_sync,
		private SupplyBridge_Logger $logger
	) {}

	/**
	 * 注册子菜单。
	 *
	 * @return void
	 */
	public function register_menu(): void {
		add_submenu_page(
			'woocommerce',
			__('SupplyBridge 连接', 'supplybridge'),
			__('SupplyBridge', 'supplybridge'),
			'manage_woocommerce',
			'supplybridge',
			array($this, 'render')
		);
	}

	/**
	 * 处理表单与手动操作。
	 *
	 * @return array<int,array{type:string,message:string}>
	 */
	private function handle_actions(): array {
		$notices = array();

		if (isset($_POST['supplybridge_save']) && check_admin_referer('supplybridge_settings')) {
			$input = array_map('wp_unslash', $_POST);
			$result = $this->settings->save($input);
			if ($result['errors']) {
				foreach ($result['errors'] as $error) {
					$notices[] = array('type' => 'error', 'message' => $error);
				}
			} else {
				$notices[] = array('type' => 'success', 'message' => __('连接设置已保存。', 'supplybridge'));
			}
		}

		if (isset($_POST['supplybridge_test']) && check_admin_referer('supplybridge_settings')) {
			$result = $this->client->test_connection();
			$notices[] = $result['ok']
				? array('type' => 'success', 'message' => __('连接测试成功。', 'supplybridge'))
				: array('type' => 'error', 'message' => __('连接测试失败：', 'supplybridge') . ' ' . $result['error']);
		}

		if (isset($_POST['supplybridge_sku']) && check_admin_referer('supplybridge_settings')) {
			$result = $this->sku_sync->push_all(false);
			$notices[] = $result['ok']
				? array('type' => 'success', 'message' => sprintf(__('已同步 %d 个 SKU。', 'supplybridge'), $result['count']))
				: array('type' => 'error', 'message' => __('SKU 同步失败：', 'supplybridge') . ' ' . $result['error']);
		}

		if (isset($_POST['supplybridge_repush_order']) && check_admin_referer('supplybridge_settings')) {
			$order_id = (int) ($_POST['order_id'] ?? 0);
			$result = $this->order_sync->push_order($order_id, false);
			$notices[] = $result['ok']
				? array('type' => 'success', 'message' => __('订单已重新推送。', 'supplybridge'))
				: array('type' => 'error', 'message' => __('订单推送失败：', 'supplybridge') . ' ' . $result['error']);
		}

		return $notices;
	}

	/**
	 * 渲染页面。
	 *
	 * @return void
	 */
	public function render(): void {
		if (!current_user_can('manage_woocommerce')) {
			return;
		}
		$s = $this->settings->all();
		$notices = $this->handle_actions();
		?>
		<div class="wrap">
			<h1><?php esc_html_e('SupplyBridge 连接设置', 'supplybridge'); ?></h1>
			<?php foreach ($notices as $notice) : ?>
				<div class="notice notice-<?php echo esc_attr($notice['type']); ?>"><p><?php echo esc_html($notice['message']); ?></p></div>
			<?php endforeach; ?>

			<form method="post">
				<?php wp_nonce_field('supplybridge_settings'); ?>
				<table class="form-table" role="presentation">
					<tr>
						<th scope="row"><label><?php esc_html_e('SaaS 地址', 'supplybridge'); ?></label></th>
						<td><input type="url" class="regular-text" name="saas_url" value="<?php echo esc_attr($s['saas_url']); ?>" placeholder="https://api.example.com" required></td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('租户 ID', 'supplybridge'); ?></label></th>
						<td><input type="text" class="regular-text" name="tenant_id" value="<?php echo esc_attr($s['tenant_id']); ?>" required></td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('商城 ID', 'supplybridge'); ?></label></th>
						<td><input type="text" class="regular-text" name="store_id" value="<?php echo esc_attr($s['store_id']); ?>" required></td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('专属 API 凭据', 'supplybridge'); ?></label></th>
						<td><input type="password" class="regular-text" name="api_key" autocomplete="new-password" placeholder="<?php echo $s['api_key'] ? esc_attr__('已保存（留空不修改）', 'supplybridge') : ''; ?>"></td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('Webhook 签名密钥', 'supplybridge'); ?></label></th>
						<td><input type="password" class="regular-text" name="webhook_secret" autocomplete="new-password" placeholder="<?php echo $s['webhook_secret'] ? esc_attr__('已保存（留空不修改）', 'supplybridge') : ''; ?>"></td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e('自动推单', 'supplybridge'); ?></th>
						<td><label><input type="checkbox" name="auto_push" value="yes" <?php checked($s['auto_push'], 'yes'); ?>> <?php esc_html_e('订单支付后自动推送到 SupplyBridge', 'supplybridge'); ?></label></td>
					</tr>
				</table>
				<p>
					<button type="submit" name="supplybridge_save" class="button button-primary"><?php esc_html_e('保存设置', 'supplybridge'); ?></button>
					<button type="submit" name="supplybridge_test" class="button"><?php esc_html_e('连接测试', 'supplybridge'); ?></button>
					<button type="submit" name="supplybridge_sku" class="button"><?php esc_html_e('同步 SKU 目录', 'supplybridge'); ?></button>
				</p>
			</form>

			<h2><?php esc_html_e('手动重新推送订单', 'supplybridge'); ?></h2>
			<form method="post" style="display:flex;gap:8px;align-items:center;">
				<?php wp_nonce_field('supplybridge_settings'); ?>
				<input type="number" name="order_id" placeholder="<?php esc_attr_e('WooCommerce 订单 ID', 'supplybridge'); ?>" required>
				<button type="submit" name="supplybridge_repush_order" class="button"><?php esc_html_e('重新推送', 'supplybridge'); ?></button>
			</form>

			<h2><?php esc_html_e('最近连接日志', 'supplybridge'); ?></h2>
			<table class="widefat striped">
				<thead><tr><th><?php esc_html_e('时间', 'supplybridge'); ?></th><th><?php esc_html_e('级别', 'supplybridge'); ?></th><th><?php esc_html_e('内容', 'supplybridge'); ?></th></tr></thead>
				<tbody>
				<?php foreach ($this->logger->recent(15) as $entry) : ?>
					<tr><td><?php echo esc_html($entry['timestamp']); ?></td><td><?php echo esc_html($entry['level']); ?></td><td><?php echo esc_html($entry['message']); ?></td></tr>
				<?php endforeach; ?>
				</tbody>
			</table>
		</div>
		<?php
	}
}
