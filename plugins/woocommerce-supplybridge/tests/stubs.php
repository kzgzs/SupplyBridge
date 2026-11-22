<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
// REBUILT (Route B) — 依据完好插件类对 WP/WC API 的调用面（settings/order-sync/api-client/retry-queue/
// webhook-endpoint）与 PHPUnit 单元测试约定（tests/bootstrap.php 不加载 WordPress）。原文件事故清零，按调用面重写。
// 仅提供单元测试所需的最小 WP/WC 函数与类桩；所有定义均带存在性守卫，避免与真实环境冲突。

if (!defined('ABSPATH')) { define('ABSPATH', true); }

$GLOBALS['__sb_options'] = array();
$GLOBALS['__sb_actions'] = array();
$GLOBALS['__sb_rest_routes'] = array();
$GLOBALS['__sb_uuid_seq'] = 0;

if (!function_exists('get_option')) {
	function get_option($key, $default = false) { return $GLOBALS['__sb_options'][$key] ?? $default; }
}
if (!function_exists('update_option')) {
	function update_option($key, $value, $autoload = null) { $GLOBALS['__sb_options'][$key] = $value; return true; }
}
if (!function_exists('wp_parse_args')) {
	function wp_parse_args($args, $defaults = array()) {
		if (is_object($args)) { $args = get_object_vars($args); }
		if (!is_array($args)) { $args = array(); }
		return array_merge($defaults, $args);
	}
}
if (!function_exists('wp_json_encode')) {
	function wp_json_encode($data, $flags = 0, $depth = 512) { return json_encode($data, $flags, $depth); }
}
if (!function_exists('wp_generate_uuid4')) {
	function wp_generate_uuid4() {
		$GLOBALS['__sb_uuid_seq']++;
		$n = $GLOBALS['__sb_uuid_seq'];
		return sprintf('%08x-0000-4000-8000-%012x', $n, $n);
	}
}
if (!function_exists('sanitize_text_field')) {
	function sanitize_text_field($str) { return trim(preg_replace('/[\r\n\t ]+/', ' ', (string) $str)); }
}
if (!function_exists('esc_url_raw')) {
	function esc_url_raw($url, $protocols = null) { return (string) $url; }
}
if (!function_exists('untrailingslashit')) {
	function untrailingslashit($value) { return rtrim((string) $value, '/\\'); }
}
if (!function_exists('__')) {
	function __($text, $domain = 'default') { return $text; }
}
if (!function_exists('home_url')) {
	function home_url($path = '') { return 'http://localhost:8080' . $path; }
}
if (!function_exists('current_time')) {
	function current_time($type = 'mysql') { return $type === 'c' ? gmdate('c') : gmdate('Y-m-d H:i:s'); }
}
if (!function_exists('add_action')) {
	function add_action($hook, $cb, $priority = 10, $args = 1) { $GLOBALS['__sb_actions'][$hook][] = $cb; return true; }
}
if (!function_exists('register_rest_route')) {
	function register_rest_route($ns, $route, $args = array(), $override = false) { $GLOBALS['__sb_rest_routes'][$ns . $route] = $args; return true; }
}
if (!function_exists('as_schedule_single_action')) {
	function as_schedule_single_action($timestamp, $hook, $args = array(), $group = '') { $GLOBALS['__sb_actions'][$hook][] = $args; return 1; }
}
if (!function_exists('wp_safe_remote_post')) {
	function wp_safe_remote_post($url, $args = array()) { return array('response' => array('code' => 200), 'body' => '{"ok":true}'); }
}
if (!function_exists('is_wp_error')) {
	function is_wp_error($thing) { return $thing instanceof WP_Error; }
}
if (!function_exists('wp_remote_retrieve_response_code')) {
	function wp_remote_retrieve_response_code($r) { return $r['response']['code'] ?? 0; }
}
if (!function_exists('wp_remote_retrieve_body')) {
	function wp_remote_retrieve_body($r) { return $r['body'] ?? ''; }
}

if (!class_exists('WP_Error')) {
	class WP_Error {
		public function __construct(private string $code = '', private string $message = '') {}
		public function get_error_code(): string { return $this->code; }
		public function get_error_message(): string { return $this->message; }
	}
}
if (!class_exists('WP_REST_Server')) {
	class WP_REST_Server { public const CREATABLE = 'POST'; public const READABLE = 'GET'; }
}
if (!class_exists('WP_REST_Request')) {
	class WP_REST_Request {
		public function __construct(private array $headers = array(), private string $body = '', private array $json = array()) {}
		public function get_header($k) { return $this->headers[strtolower($k)] ?? null; }
		public function get_body(): string { return $this->body; }
		public function get_json_params(): array { return $this->json; }
	}
}
if (!class_exists('WP_REST_Response')) {
	class WP_REST_Response {
		public function __construct(public mixed $data = null, public int $status = 200) {}
		public function get_data(): mixed { return $this->data; }
		public function get_status(): int { return $this->status; }
	}
}
