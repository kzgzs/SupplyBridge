<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<!-- REBUILT (Route B) from acceptance-image web chunk AfterSales-L1GTonaw.js + AfterSales-CiILpZLS.css (phase-83 build). -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';
import { useAuthStore } from '../../stores/auth';
import {
  afterSalesStatusLabel, afterSalesTypeLabel, canComplete, canReceiveReturn, canRegisterShipment,
  canReview, formatAmount, responsibilityLabel, validateApplication, wooSyncStatusLabel,
} from './after-sales-display';

interface AfterSalesItem { id: string; orderItemId: string; quantity: number; refundAmount: string | number; responsibility?: string; note?: string | null }
interface AfterSalesCase {
  id: string; orderId: string; type: string; status: string; reason: string;
  refundAmount?: string | number | null; woocommerceSyncStatus?: string | null;
  woocommerceRefundId?: string | null; woocommerceSyncError?: string | null;
  order?: { orderNumber: string }; items: AfterSalesItem[];
  shipments?: { id: string; direction: string; carrier: string; trackingNumber: string; status: string }[];
}
interface OrderItem { id: string; titleSnapshot: string; quantity: number; lineTotal: string | number }
interface OrderRow { id: string; orderNumber: string; status: string; items: OrderItem[] }

const PAGE_SIZE = 10;
const auth = useAuthStore();
const isSupplier = computed(() => auth.activeMembership?.role === 'SUPPLIER_USER');
const STATUSES = ['REQUESTED','APPROVED','REJECTED','CANCELLED','AWAITING_SUPPLIER','AWAITING_RETURN','RETURN_RECEIVED','AWAITING_REPLACEMENT','COMPLETED','MANUAL_REVIEW'];

const loading = ref(false);
const loadError = ref('');
const cases = ref<AfterSalesCase[]>([]);
const typeFilter = ref('');
const statusFilter = ref('');
const page = ref(1);
const actionKey = ref('');
const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<AfterSalesCase | null>(null);
const createVisible = ref(false);
const submitting = ref(false);
const orders = ref<OrderRow[]>([]);
const shipmentVisible = ref(false);
const shipmentTarget = ref<AfterSalesCase | null>(null);
const shipmentForm = reactive({ carrier: '', trackingNumber: '' });
const form = reactive({ orderId: '', type: 'REFUND', reason: '', note: '' });
const selection = reactive<Record<string, { selected: boolean; quantity: number; refundAmount: number }>>({});

const filtered = computed(() => cases.value.filter((c) => (!typeFilter.value || c.type === typeFilter.value) && (!statusFilter.value || c.status === statusFilter.value)));
const paged = computed(() => filtered.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE));
const selectedOrder = computed(() => orders.value.find((o) => o.id === form.orderId) ?? null);

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const url = isSupplier.value ? '/after-sales/supplier/cases' : '/after-sales';
    cases.value = (await http.get(url)).data;
  } catch {
    loadError.value = '售后单加载失败';
  } finally {
    loading.value = false;
  }
}
async function openDetail(row: AfterSalesCase) {
  detailVisible.value = true;
  detailLoading.value = true;
  detail.value = null;
  try {
    const url = isSupplier.value ? `/after-sales/supplier/${row.id}` : `/after-sales/${row.id}`;
    detail.value = (await http.get(url)).data;
  } catch {
    ElMessage.error('售后详情加载失败');
    detailVisible.value = false;
  } finally {
    detailLoading.value = false;
  }
}
async function openCreate() {
  createVisible.value = true;
  Object.assign(form, { orderId: '', type: 'REFUND', reason: '', note: '' });
  Object.keys(selection).forEach((k) => delete selection[k]);
  try {
    orders.value = (await http.get('/orders')).data;
  } catch {
    ElMessage.error('订单列表加载失败');
    createVisible.value = false;
  }
}
function onOrderChange() {
  Object.keys(selection).forEach((k) => delete selection[k]);
}
function activeCasesFor(orderId: string) {
  return cases.value.filter((c) => c.orderId === orderId && !['REJECTED', 'CANCELLED'].includes(c.status));
}
function maxQuantity(item: OrderItem): number {
  const used = activeCasesFor(form.orderId).flatMap((c) => c.items).filter((i) => i.orderItemId === item.id).reduce((s, i) => s + i.quantity, 0);
  return Math.max(0, item.quantity - used);
}
function maxRefund(item: OrderItem): number {
  const used = activeCasesFor(form.orderId).flatMap((c) => c.items).filter((i) => i.orderItemId === item.id).reduce((s, i) => s + Number(i.refundAmount), 0);
  return Math.max(0, Number(item.lineTotal) - used);
}
function onSelectItem(item: OrderItem, checked: boolean) {
  if (checked) {
    const unit = Number(item.lineTotal) / item.quantity;
    selection[item.id] = { selected: true, quantity: 1, refundAmount: Number(unit.toFixed(2)) };
  } else delete selection[item.id];
}
async function submitApplication() {
  const order = selectedOrder.value;
  if (!order) { ElMessage.error('请选择原订单'); return; }
  const items = Object.entries(selection).filter(([, s]) => s.selected).map(([id, s]) => {
    const item = order.items.find((i) => i.id === id)!;
    return {
      orderItemId: id, quantity: s.quantity, maxQuantity: maxQuantity(item),
      refundAmount: form.type === 'EXCHANGE' ? null : s.refundAmount, maxRefundAmount: maxRefund(item),
    };
  });
  const error = validateApplication(form.type, form.reason, items);
  if (error) { ElMessage.error(error); return; }
  submitting.value = true;
  try {
    const res = await http.post('/after-sales', {
      orderId: form.orderId, type: form.type, reason: form.reason,
      items: items.map((i) => ({
        orderItemId: i.orderItemId, quantity: i.quantity,
        ...(form.type === 'EXCHANGE' ? { refundAmount: 0, note: form.note || undefined } : { refundAmount: i.refundAmount, note: form.note || undefined }),
      })),
    });
    ElMessage.success('售后申请已提交：' + res.data.id);
    createVisible.value = false;
    await load();
  } catch (err: any) {
    ElMessage.error(err?.response?.data?.message ?? '售后申请提交失败');
  } finally {
    submitting.value = false;
  }
}
function shipmentStatusLabel(status: string): string {
  return status === 'SHIPPED' ? '已发出' : status === 'DELIVERED' ? '已签收' : afterSalesStatusLabel(status);
}
function openShipment(row: AfterSalesCase) {
  shipmentTarget.value = row;
  Object.assign(shipmentForm, { carrier: '', trackingNumber: '' });
  shipmentVisible.value = true;
}
async function submitShipment() {
  if (!shipmentForm.carrier.trim() || !shipmentForm.trackingNumber.trim()) { ElMessage.error('请填写物流公司和运单号'); return; }
  submitting.value = true;
  try {
    await http.post(`/after-sales/${shipmentTarget.value?.id}/shipments`, shipmentForm);
    ElMessage.success('售后物流已登记');
    shipmentVisible.value = false;
    await load();
    const target = shipmentTarget.value;
    if (target && detail.value?.id === target.id) await openDetail(target);
  } catch (err: any) {
    ElMessage.error(err?.response?.data?.message ?? '售后物流登记失败');
  } finally {
    submitting.value = false;
  }
}
async function act(row: AfterSalesCase, action: string, payload?: Record<string, unknown>) {
  const key = `${row.id}:${action === 'review' ? (payload?.decision === 'APPROVE' ? 'approve' : 'reject') : action.replace('receive-return', 'receive')}`;
  actionKey.value = key;
  try {
    await http.post(`/after-sales/${row.id}/${action}`, payload ?? {});
    ElMessage.success('操作成功');
    await load();
    if (detail.value?.id === row.id) await openDetail(row);
  } catch (err: any) {
    ElMessage.error(err?.response?.data?.message ?? '操作失败');
  } finally {
    actionKey.value = '';
  }
}
async function supplierResult(row: AfterSalesCase, outcome: string) {
  actionKey.value = `${row.id}:${outcome.toLowerCase()}`;
  try {
    await http.post(`/after-sales/supplier/${row.id}/result`, { outcome });
    ElMessage.success('供应商处理结果已提交');
    await load();
    if (detail.value?.id === row.id) await openDetail(row);
  } catch (err: any) {
    ElMessage.error(err?.response?.data?.message ?? '供应商处理结果提交失败');
  } finally {
    actionKey.value = '';
  }
}
onMounted(load);
</script>

<template>
  <el-card>
    <template #header>
      <div class="header">
        <span>售后单</span>
        <div>
          <el-select v-model="typeFilter" clearable placeholder="类型" style="width: 110px; margin-right: 8px">
            <el-option label="退款" value="REFUND" />
            <el-option label="退货" value="RETURN" />
            <el-option label="换货" value="EXCHANGE" />
          </el-select>
          <el-select v-model="statusFilter" clearable placeholder="状态" style="width: 150px; margin-right: 8px">
            <el-option v-for="s in STATUSES" :key="s" :label="afterSalesStatusLabel(s)" :value="s" />
          </el-select>
          <el-button :loading="loading" @click="load">刷新</el-button>
          <el-button v-if="!isSupplier" type="primary" @click="openCreate">创建售后</el-button>
        </div>
      </div>
    </template>

    <el-alert v-if="loadError" type="error" :title="loadError" show-icon :closable="false" />
    <el-table v-loading="loading" :data="paged" empty-text="暂无售后单">
      <el-table-column prop="id" label="售后单号" min-width="210">
        <template #default="{ row }">
          <el-link type="primary" @click="openDetail(row)">{{ row.id }}</el-link>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="90">
        <template #default="{ row }">{{ afterSalesTypeLabel(row.type) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="130">
        <template #default="{ row }">{{ afterSalesStatusLabel(row.status) }}</template>
      </el-table-column>
      <el-table-column v-if="!isSupplier" label="退款金额" width="110">
        <template #default="{ row }">{{ formatAmount(row.refundAmount) }}</template>
      </el-table-column>
      <el-table-column prop="reason" label="原因" min-width="180" show-overflow-tooltip />
      <el-table-column label="操作" width="250" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row)">详情</el-button>
          <el-button v-if="canReview(row.status)" link type="success" :loading="actionKey === row.id + ':approve'" @click="act(row, 'review', { decision: 'APPROVE' })">通过</el-button>
          <el-button v-if="canReview(row.status)" link type="danger" :loading="actionKey === row.id + ':reject'" @click="act(row, 'review', { decision: 'REJECT' })">拒绝</el-button>
          <el-button v-if="canRegisterShipment(row.status)" link type="primary" @click="openShipment(row)">登记物流</el-button>
          <template v-if="isSupplier && row.status === 'AWAITING_SUPPLIER'">
            <el-button link type="warning" :loading="actionKey === row.id + ':accept-duty'" @click="supplierResult(row, 'ACCEPT_RESPONSIBILITY')">认责</el-button>
            <el-button link type="success" :loading="actionKey === row.id + ':processed'" @click="supplierResult(row, 'PROCESSED')">已处理</el-button>
            <el-button link type="danger" :loading="actionKey === row.id + ':reject-duty'" @click="supplierResult(row, 'REJECT_RESPONSIBILITY')">拒绝</el-button>
          </template>
        </template>
      </el-table-column>
    </el-table>
    <el-pagination
      v-if="filtered.length > PAGE_SIZE"
      style="margin-top: 16px; justify-content: flex-end"
      layout="prev, pager, next"
      :page-size="PAGE_SIZE"
      :total="filtered.length"
      v-model:current-page="page"
    />
  </el-card>

  <el-drawer v-model="detailVisible" title="售后单详情" size="560px">
    <el-skeleton v-if="detailLoading" :rows="6" animated />
    <template v-else-if="detail">
      <el-descriptions :column="1" border>
        <el-descriptions-item label="售后单号">{{ detail.id }}</el-descriptions-item>
        <el-descriptions-item label="原订单">{{ detail.order?.orderNumber ?? detail.orderId }}</el-descriptions-item>
        <el-descriptions-item label="类型">{{ afterSalesTypeLabel(detail.type) }}</el-descriptions-item>
        <el-descriptions-item label="状态">{{ afterSalesStatusLabel(detail.status) }}</el-descriptions-item>
        <el-descriptions-item v-if="!isSupplier" label="退款金额">{{ formatAmount(detail.refundAmount) }}</el-descriptions-item>
        <el-descriptions-item label="原因">{{ detail.reason }}</el-descriptions-item>
        <el-descriptions-item label="WooCommerce同步">
          {{ wooSyncStatusLabel(detail.woocommerceSyncStatus) }}
          <span v-if="detail.woocommerceRefundId">（退款记录：{{ detail.woocommerceRefundId }}）</span>
          <div v-if="detail.woocommerceSyncError" class="sync-error">{{ detail.woocommerceSyncError }}</div>
        </el-descriptions-item>
      </el-descriptions>
      <h4>售后商品</h4>
      <el-table :data="detail.items" border empty-text="暂无商品明细">
        <el-table-column prop="quantity" label="数量" width="80" />
        <el-table-column v-if="!isSupplier" label="退款金额" width="110">
          <template #default="{ row }">{{ formatAmount(row.refundAmount) }}</template>
        </el-table-column>
        <el-table-column label="责任" width="110">
          <template #default="{ row }">{{ responsibilityLabel(row.responsibility) }}</template>
        </el-table-column>
        <el-table-column prop="note" label="说明" min-width="120">
          <template #default="{ row }">{{ row.note ?? '未提供' }}</template>
        </el-table-column>
      </el-table>
      <h4>退货/补发物流</h4>
      <el-table :data="detail.shipments" border empty-text="暂无物流记录">
        <el-table-column label="方向" width="90">
          <template #default="{ row }">{{ row.direction === 'REPLACEMENT' ? '补发' : '退货' }}</template>
        </el-table-column>
        <el-table-column prop="carrier" label="物流公司" min-width="120" />
        <el-table-column prop="trackingNumber" label="运单号" min-width="140" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">{{ shipmentStatusLabel(row.status) }}</template>
        </el-table-column>
      </el-table>
      <div class="actions">
        <el-button v-if="canReview(detail.status)" type="success" :loading="actionKey === detail.id + ':approve'" @click="act(detail, 'review', { decision: 'APPROVE' })">审核通过</el-button>
        <el-button v-if="canReview(detail.status)" type="danger" :loading="actionKey === detail.id + ':reject'" @click="act(detail, 'review', { decision: 'REJECT' })">审核拒绝</el-button>
        <el-button v-if="canRegisterShipment(detail.status)" @click="openShipment(detail)">登记物流</el-button>
        <el-button v-if="canReceiveReturn(detail.status)" type="primary" :loading="actionKey === detail.id + ':receive'" @click="act(detail, 'receive-return')">确认收到退货</el-button>
        <el-button v-if="canComplete(detail.status)" :loading="actionKey === detail.id + ':complete'" @click="act(detail, 'complete')">完成售后</el-button>
      </div>
    </template>
  </el-drawer>

  <el-dialog v-model="createVisible" title="创建售后" width="860px">
    <el-form label-width="100px">
      <el-form-item label="售后类型" required>
        <el-radio-group v-model="form.type">
          <el-radio-button label="REFUND">退款</el-radio-button>
          <el-radio-button label="RETURN">退货</el-radio-button>
          <el-radio-button label="EXCHANGE">换货</el-radio-button>
        </el-radio-group>
      </el-form-item>
      <el-form-item label="原订单" required>
        <el-select v-model="form.orderId" filterable placeholder="请选择订单" style="width: 520px" @change="onOrderChange">
          <el-option v-for="o in orders" :key="o.id" :label="`${o.orderNumber}（${o.status}）`" :value="o.id" />
        </el-select>
      </el-form-item>
      <el-form-item label="售后原因" required>
        <el-input v-model="form.reason" placeholder="请输入原因" />
      </el-form-item>
    </el-form>
    <el-table v-if="selectedOrder" :data="selectedOrder.items" border>
      <el-table-column label="选择" width="55">
        <template #default="{ row }">
          <el-checkbox :model-value="!!selection[row.id]?.selected" @change="(v: boolean | string | number) => onSelectItem(row, !!v)" />
        </template>
      </el-table-column>
      <el-table-column prop="titleSnapshot" label="商品" min-width="180" />
      <el-table-column prop="quantity" label="订单数量" width="90" />
      <el-table-column label="申请数量" width="120">
        <template #default="{ row }">
          <el-input-number v-if="selection[row.id]?.selected" v-model="selection[row.id].quantity" :min="1" :max="maxQuantity(row)" />
        </template>
      </el-table-column>
      <el-table-column label="退款金额" width="150">
        <template #default="{ row }">
          <el-input-number v-if="selection[row.id]?.selected && form.type !== 'EXCHANGE'" v-model="selection[row.id].refundAmount" :min="0" :precision="2" />
          <span v-else-if="form.type === 'EXCHANGE'">换货不退款</span>
        </template>
      </el-table-column>
    </el-table>
    <el-empty v-else description="请先选择原订单" />
    <template #footer>
      <el-button @click="createVisible = false">取消</el-button>
      <el-button type="primary" :loading="submitting" @click="submitApplication">提交申请</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="shipmentVisible" title="登记售后物流" width="460px">
    <el-form label-width="90px">
      <el-form-item label="物流公司" required>
        <el-input v-model="shipmentForm.carrier" placeholder="例如：顺丰速运" />
      </el-form-item>
      <el-form-item label="运单号" required>
        <el-input v-model="shipmentForm.trackingNumber" placeholder="请输入真实运单号" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="shipmentVisible = false">取消</el-button>
      <el-button type="primary" :loading="submitting" @click="submitShipment">保存</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.header { display: flex; align-items: center; justify-content: space-between; }
.header > div { display: flex; align-items: center; }
.actions { margin-top: 18px; display: flex; gap: 8px; flex-wrap: wrap; }
h4 { margin: 18px 0 10px; }
.sync-error { color: #f56c6c; font-size: 12px; }
</style>
