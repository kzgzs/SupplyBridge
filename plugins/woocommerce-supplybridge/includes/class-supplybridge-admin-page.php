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
		$notices = $this->handle_actions();
		$s = $this->settings->all();
		?>
		<div class="wrap">
			<h1><?php esc_html_e('SupplyBridge 连接设置', 'supplybridge'); ?></h1>

			<div class="card" style="max-width:760px;padding:12px 16px;margin-top:12px;">
				<h2 style="margin-top:0;"><?php esc_html_e('不会填？照这 4 步做', 'supplybridge'); ?></h2>
				<ol style="margin-left:18px;">
					<li><?php esc_html_e('登录 SupplyBridge 控制台（站长给你的供应链平台网址），打开「商城与连接」，创建商店后会显示 5 个参数：平台地址、租户 ID、商店 ID、api_key、webhook_secret。', 'supplybridge'); ?></li>
					<li><?php esc_html_e('把 5 个参数原样复制粘贴到下面的表单里，不要手抄。', 'supplybridge'); ?></li>
					<li><?php esc_html_e('点「保存设置」，再点「连接测试」，出现绿色的「连接测试成功」就是接通了。', 'supplybridge'); ?></li>
					<li><?php esc_html_e('点「同步 SKU 目录」把商城商品传上去，再去 SupplyBridge 后台「商品映射」配对，订单就能自动推单了。', 'supplybridge'); ?></li>
				</ol>
				<?php if ($s['saas_url']) : ?>
					<p style="margin-bottom:0;">
						<a href="<?php echo esc_url($s['saas_url']); ?>" target="_blank" rel="noopener"><?php esc_html_e('打开 SupplyBridge 控制台 »', 'supplybridge'); ?></a>
					</p>
				<?php endif; ?>
			</div>
			<?php foreach ($notices as $notice) : ?>
				<div class="notice notice-<?php echo esc_attr($notice['type']); ?>"><p><?php echo esc_html($notice['message']); ?></p></div>
			<?php endforeach; ?>

			<form method="post">
				<?php wp_nonce_field('supplybridge_settings'); ?>
				<table class="form-table" role="presentation">
					<tr>
						<th scope="row"><label><?php esc_html_e('SaaS 地址', 'supplybridge'); ?></label></th>
						<td>
							<input type="url" class="regular-text" name="saas_url" value="<?php echo esc_attr($s['saas_url']); ?>" placeholder="https://sb.example.com" required>
							<p class="description"><?php esc_html_e('SupplyBridge 平台网址，以 https:// 开头，结尾不带斜杠，例：https://sb.example.com。在哪拿：登录 SupplyBridge 控制台时浏览器地址栏里的网址。', 'supplybridge'); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('租户 ID', 'supplybridge'); ?></label></th>
						<td>
							<input type="text" class="regular-text" name="tenant_id" value="<?php echo esc_attr($s['tenant_id']); ?>" required>
							<p class="description"><?php esc_html_e('一串数字或字母（例：10001）。在哪拿：SupplyBridge 后台「商城与连接」创建商店后显示的 5 个参数之一，名字叫 tenant_id。', 'supplybridge'); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('商城 ID', 'supplybridge'); ?></label></th>
						<td>
							<input type="text" class="regular-text" name="store_id" value="<?php echo esc_attr($s['store_id']); ?>" required>
							<p class="description"><?php esc_html_e('商店编号（例：20001），一个商城对应一个。在哪拿：同上，创建商店后显示的 store_id；以后接多个商城时各用各的商店 ID，不要混用。', 'supplybridge'); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('专属 API 凭据', 'supplybridge'); ?></label></th>
						<td>
							<input type="password" class="regular-text" name="api_key" autocomplete="new-password" placeholder="<?php echo $s['api_key'] ? esc_attr__('已保存（留空不修改）', 'supplybridge') : ''; ?>">
							<p class="description"><?php esc_html_e('一串 sb_ 开头的长字符，创建商店时自动生成（api_key）。忘了或怀疑泄露：去 SupplyBridge 后台「安全风控」点轮换，把新值填回这里重新保存。填过就留空，表示不修改。', 'supplybridge'); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label><?php esc_html_e('Webhook 签名密钥', 'supplybridge'); ?></label></th>
						<td>
							<input type="password" class="regular-text" name="webhook_secret" autocomplete="new-password" placeholder="<?php echo $s['webhook_secret'] ? esc_attr__('已保存（留空不修改）', 'supplybridge') : ''; ?>">
							<p class="description"><?php esc_html_e('创建商店时自动生成的推单签名密钥（webhook_secret），用于订单推送验签。填过就留空，表示不修改；拿不到就联系平台超管重新生成。', 'supplybridge'); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e('自动推单', 'supplybridge'); ?></th>
						<td>
						<label><input type="checkbox" name="auto_push" value="yes" <?php checked($s['auto_push'], 'yes'); ?>> <?php esc_html_e('订单支付后自动推送到 SupplyBridge', 'supplybridge'); ?></label>
						<p class="description"><?php esc_html_e('保持勾选即可。勾上后顾客付款完成，订单自动推给平台去采购；不勾则只能用下方「重新推送」手动推。', 'supplybridge'); ?></p>
					</td>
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
				<p class="description" style="margin:6px 0 0;"><?php esc_html_e('订单 ID 在 WooCommerce → 订单 列表的第一列（#1024 就填 1024）。推送失败的订单（下方日志能看到 error 行）改好后可在这里手动补推。', 'supplybridge'); ?></p>
			</form>

			<h2><?php esc_html_e('最近连接日志', 'supplybridge'); ?></h2>
			<p class="description"><?php esc_html_e('连接测试、推单、同步的每次结果都记在这里，出问题先看 error 行的失败原因；日志不记录任何密钥。', 'supplybridge'); ?></p>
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
