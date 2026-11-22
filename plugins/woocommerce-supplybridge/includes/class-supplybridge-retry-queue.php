<?php
/* SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top */
/**
 * 基于 Action Scheduler 的失败重试队列（指数退避，超过次数进入死信）。
 *
 * @package SupplyBridge
 */

if (!defined('ABSPATH')) {
	exit;
}

class SupplyBridge_Retry_Queue {

	public const HOOK = 'supplybridge_retry_sync';
	public const MAX_ATTEMPTS = 5;

	/**
	 * 入队一个待同步类型。
	 *
	 * @param string               $type 类型（order/sku）。
	 * @param array<string,mixed>  $payload 负载。
	 * @param int                  $attempts 已尝试次数。
	 * @return void
	 */
	public function enqueue(string $type, array $payload, int $attempts = 1): void {
		if (!function_exists('as_schedule_single_action')) {
			return;
		}
		$delay = min(3600, 60 * (2 ** max(0, $attempts - 1)));
		as_schedule_single_action(
			time() + $delay,
			self::HOOK,
			array(array('type' => $type, 'payload' => $payload, 'attempts' => $attempts)),
			'supplybridge'
		);
	}

	/**
	 * 处理重试任务。
	 *
	 * @param array{type:string,payload:array<string,mixed>,attempts:int} $job 任务。
	 * @param SupplyBridge_Order_Sync $order_sync 订单同步器。
	 * @param SupplyBridge_Sku_Sync   $sku_sync   SKU 同步器。
	 * @param SupplyBridge_Logger     $logger     日志。
	 * @return void
	 */
	public function process(array $job, $order_sync, $sku_sync, SupplyBridge_Logger $logger): void {
		if ($job['attempts'] > self::MAX_ATTEMPTS) {
			$logger->error('同步进入死信队列', array('type' => $job['type']));
			if (function_exists('update_option')) {
				$dead = get_option('supplybridge_dead_letter', array());
				$dead[] = array_merge($job, array('failed_at' => current_time('mysql')));
				update_option('supplybridge_dead_letter', array_slice($dead, -100), false);
			}
			return;
		}

		$result = null;
		if ('order' === $job['type']) {
			$result = $order_sync->push_order($job['payload']['order_id'], false);
		} elseif ('sku' === $job['type']) {
			$result = $sku_sync->push_all(false);
		}

		$ok = is_array($result) ? !empty($result['ok']) : false;
		if (!$ok) {
			$this->enqueue($job['type'], $job['payload'], $job['attempts'] + 1);
		}
	}
}
