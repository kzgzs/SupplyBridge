// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
// REBUILT (Route B) from acceptance-image web chunk AfterSales-L1GTonaw.js (phase-83 build).
// 售后展示/校验纯函数，按编译产物逐句还原（含失败关闭与数量/金额上限校验）。

export function afterSalesTypeLabel(type?: string | null): string {
  switch (type) {
    case 'REFUND': return '退款';
    case 'RETURN': return '退货';
    case 'EXCHANGE': return '换货';
    default: return '未提供';
  }
}
export function afterSalesStatusLabel(status?: string | null): string {
  switch (status) {
    case 'REQUESTED': return '待审核';
    case 'APPROVED': return '已审核';
    case 'REJECTED': return '已拒绝';
    case 'CANCELLED': return '已取消';
    case 'AWAITING_SUPPLIER': return '等待供应商处理';
    case 'AWAITING_RETURN': return '等待买家退货';
    case 'RETURN_RECEIVED': return '退货已收到';
    case 'AWAITING_REPLACEMENT': return '等待补发';
    case 'COMPLETED': return '已完成';
    case 'MANUAL_REVIEW': return '人工处理';
    default: return '未提供';
  }
}
export function responsibilityLabel(responsibility?: string | null): string {
  switch (responsibility) {
    case 'CUSTOMER': return '顾客责任';
    case 'MERCHANT': return '商家责任';
    case 'SUPPLIER': return '供应商责任';
    case 'PLATFORM': return '平台责任';
    default: return '未提供';
  }
}
export function canReview(status?: string | null): boolean {
  return status === 'REQUESTED';
}
export function canRegisterShipment(status?: string | null): boolean {
  return ['APPROVED', 'AWAITING_RETURN', 'AWAITING_REPLACEMENT'].includes(status ?? '');
}
export function canReceiveReturn(status?: string | null): boolean {
  return status === 'AWAITING_RETURN';
}
export function canComplete(status?: string | null): boolean {
  return !['REJECTED', 'CANCELLED', 'COMPLETED', 'AWAITING_SUPPLIER'].includes(status ?? '');
}
export interface ApplicationItemInput {
  quantity: number;
  maxQuantity: number;
  refundAmount: number | null | undefined;
  maxRefundAmount: number;
}
export function validateApplication(
  type: string,
  reason: string,
  items: ApplicationItemInput[],
): string | null {
  if (!reason.trim()) return '请输入售后原因';
  if (items.length === 0) return '请至少选择一个订单商品';
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) return '售后数量必须是大于 0 的整数';
    if (item.quantity > item.maxQuantity) return '售后数量不能超过可申请数量';
    if (type !== 'EXCHANGE') {
      if (item.refundAmount === null || item.refundAmount === undefined) return '请输入退款金额';
      if (Number.isNaN(item.refundAmount) || item.refundAmount < 0) return '退款金额不能为负数';
      if (item.refundAmount > item.maxRefundAmount) return '退款金额不能超过该行可退款金额';
    }
  }
  return null;
}
export function wooSyncStatusLabel(status?: string | null): string {
  switch (status) {
    case 'PENDING': return '待同步';
    case 'SYNCED': return '已同步';
    case 'REFUND_RECORD_CREATED': return 'WooCommerce退款记录已创建';
    case 'FAILED': return '同步失败';
    default: return '未提供';
  }
}
export function formatAmount(value?: string | number | null): string {
  if (value == null || value === '') return '未提供';
  const n = Number(value);
  return Number.isFinite(n) ? `¥${n.toFixed(2)}` : '未提供';
}
