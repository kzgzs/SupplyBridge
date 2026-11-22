<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<!-- REBUILT (Route B) from acceptance-image web chunk Issues-Tgaw24hn.js + Issues-DXXjVWPN.css (phase-83 build). -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { http } from '../../api/http';
import { useAuthStore } from '../../stores/auth';
import {
  comparisonResultLabel, externalStatusLabel, localStatusOf, mismatchReasonOf, normalizedStageLabel,
  normalizedStageOf, recheckResultOf, supplierOrderNumberOf, verificationSourceLabel, verificationSourceOf,
} from './recheck-display';

const ISSUE_TYPES = ['SNAPSHOT_MISSING','SNAPSHOT_STALE','SNAPSHOT_QUANTITY_INVALID','OVER_RESERVED','RESERVATION_ASSOCIATION_MISSING','RESERVATION_STATUS_MISMATCH','ACTIVE_AFTER_BUSINESS_TERMINATED','AGED_UNCONFIRMED_PURCHASE','AMBIGUOUS_EXTERNAL_PURCHASE','DUPLICATE_MOVEMENT','MOVEMENT_LEDGER_MISMATCH'];

const auth = useAuthStore();
const router = useRouter();
const issues = ref<any[]>([]);
const alerts = ref<any[]>([]);
const summary = ref<any>(null);
const loading = ref(false);
const detail = ref<any>(null);
const recheckingId = ref<string | null>(null);
const detailVisible = ref(false);
const filters = reactive({ status: '', type: '', severity: '' });
const canManage = () => ['PLATFORM_ADMIN', 'MERCHANT_ADMIN'].includes(auth.activeMembership?.role ?? '');

async function load() {
  loading.value = true;
  try {
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    [issues.value, alerts.value, summary.value] = await Promise.all([
      http.get('/inventory/reconciliation-issues', { params }).then((r) => r.data),
      http.get('/inventory/alerts').then((r) => r.data),
      http.get('/operations/summary').then((r) => r.data),
    ]);
  } catch {
    ElMessage.error('异常列表加载失败');
  } finally {
    loading.value = false;
  }
}
async function openDetail(row: any) {
  try {
    detail.value = (await http.get(`/inventory/reconciliation-issues/${row.id}`)).data;
    detailVisible.value = true;
  } catch {
    ElMessage.error('异常详情加载失败');
  }
}
function closeDetail() {
  detailVisible.value = false;
  detail.value = null;
}
function gotoOrder(id: string) {
  router.push({ path: '/orders', query: { highlight: id } });
}
function gotoPurchase(id: string) {
  router.push({ path: '/purchase-orders', query: { highlight: id } });
}
async function act(row: any, action: string) {
  let note = '';
  try {
    if (['ignore', 'reopen', 'resolve'].includes(action)) {
      const { value } = await ElMessageBox.prompt(
        action === 'ignore' ? '请输入忽略原因' : '处理备注（可选）',
        '操作确认',
        {
          confirmButtonText: '继续',
          cancelButtonText: '取消',
          inputValidator: (v) => (action === 'ignore' ? !!v?.trim() || '必须填写原因' : true),
        },
      );
      note = value;
    } else {
      await ElMessageBox.confirm('确认已核查该异常？', '确认', { type: 'warning' });
    }
    await http.post(`/inventory/reconciliation-issues/${row.id}/${action}`, { note });
    ElMessage.success('操作已记录');
    await load();
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') ElMessage.error('操作失败，请检查当前状态');
  }
}
async function recheck(row: any) {
  if (recheckingId.value) return;
  try {
    await ElMessageBox.confirm(
      '将强制查询供应商当前采购状态；只记录核实证据，不会自动同步状态、重新推单、取消采购或修改库存。',
      '强制核实',
      { type: 'warning' },
    );
    recheckingId.value = row.id;
    const res = await http.post(`/purchase-orders/${row.purchaseOrderId}/recheck`);
    ElMessage.success(res.data?.summary || '强制核实完成');
    await load();
    if (detail.value?.id === row.id) await openDetail(row);
  } catch (err: any) {
    if (err !== 'cancel' && err !== 'close') {
      const message = err?.response?.data?.message;
      const first = Array.isArray(message) ? message[0] : message;
      ElMessage.error(typeof first === 'string' && first ? first : '强制核实失败，本地业务状态未改变');
    }
  } finally {
    recheckingId.value = null;
  }
}
async function resubmit(row: any) {
  try {
    const { value } = await ElMessageBox.prompt(
      '仅在证据允许或连接器具备可靠幂等能力时可继续。请填写安全重推原因。',
      '受控安全重推',
      { confirmButtonText: '继续', cancelButtonText: '取消', inputValidator: (v) => !!v?.trim() || '必须填写原因' },
    );
    await http.post(`/purchase-orders/${row.purchaseOrderId}/resubmit`, { reason: value, acknowledgeRisk: true });
    ElMessage.success('已恢复同一幂等采购任务');
    await load();
  } catch (err) {
    if (err !== 'cancel') ElMessage.error('安全条件不满足，禁止重推');
  }
}
onMounted(load);
</script>

<template>
  <div class="page">
    <el-row :gutter="12">
      <el-col :span="6"><el-card shadow="never"><div class="stat"><b>{{ summary?.longPendingPurchases ?? '-' }}</b><span>长期未确认采购</span></div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never"><div class="stat"><b>{{ summary?.overdueOpenIssues ?? '-' }}</b><span>长期未处理异常</span></div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never"><div class="stat"><b>{{ summary?.longOpenAlerts ?? '-' }}</b><span>长期打开告警</span></div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never"><div class="stat"><b>{{ summary?.deadOutboxTasks ?? '-' }}</b><span>死信任务</span></div></el-card></el-col>
    </el-row>

    <el-card>
      <template #header><b>库存告警</b></template>
      <el-table :data="alerts" border size="small" empty-text="暂无告警">
        <el-table-column prop="title" label="标题" min-width="160" />
        <el-table-column prop="message" label="内容" min-width="260" />
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column prop="lastSeenAt" label="最近出现" width="180" />
      </el-table>
    </el-card>

    <el-card>
      <template #header>
        <div class="toolbar">
          <b>库存对账异常</b>
          <div class="filters">
            <el-select v-model="filters.status" clearable placeholder="状态" style="width: 130px" @change="load">
              <el-option label="待处理" value="OPEN" />
              <el-option label="已确认" value="ACKNOWLEDGED" />
              <el-option label="已解决" value="RESOLVED" />
              <el-option label="已忽略" value="IGNORED" />
            </el-select>
            <el-select v-model="filters.type" clearable filterable placeholder="类型" style="width: 210px" @change="load">
              <el-option v-for="t in ISSUE_TYPES" :key="t" :label="t" :value="t" />
            </el-select>
            <el-select v-model="filters.severity" clearable placeholder="级别" style="width: 120px" @change="load">
              <el-option label="WARNING" value="WARNING" />
              <el-option label="CRITICAL" value="CRITICAL" />
            </el-select>
            <el-button @click="load">刷新</el-button>
          </div>
        </div>
      </template>
      <el-table v-loading="loading" :data="issues" border empty-text="暂无异常">
        <el-table-column prop="type" label="类型" min-width="190" />
        <el-table-column prop="severity" label="级别" width="105" />
        <el-table-column prop="status" label="状态" width="130" />
        <el-table-column prop="summary" label="摘要" min-width="230" />
        <el-table-column prop="lastSeenAt" label="最近发生" width="180" />
        <el-table-column prop="lastNote" label="处理备注" min-width="180" />
        <el-table-column label="操作" width="370" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="openDetail(row)">详情</el-button>
            <el-button v-if="canManage() && row.status === 'OPEN'" size="small" @click="act(row, 'acknowledge')">确认</el-button>
            <el-button v-if="canManage() && ['OPEN', 'ACKNOWLEDGED'].includes(row.status)" type="success" size="small" @click="act(row, 'resolve')">解决</el-button>
            <el-button v-if="canManage() && ['OPEN', 'ACKNOWLEDGED'].includes(row.status)" type="warning" size="small" @click="act(row, 'ignore')">忽略</el-button>
            <el-button v-if="canManage() && ['RESOLVED', 'IGNORED'].includes(row.status)" size="small" @click="act(row, 'reopen')">重开</el-button>
            <el-button v-if="row.purchaseOrderId" type="primary" size="small" :loading="recheckingId === row.id" :disabled="!!recheckingId" @click="recheck(row)">重新核实</el-button>
            <el-button v-if="canManage() && row.purchaseOrderId" type="danger" size="small" @click="resubmit(row)">安全重推</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-drawer v-model="detailVisible" title="异常详情" size="560px" @close="closeDetail">
      <template v-if="detail">
        <el-descriptions :column="1" border>
          <el-descriptions-item label="类型">{{ detail.type }}</el-descriptions-item>
          <el-descriptions-item label="状态">{{ detail.status }}</el-descriptions-item>
          <el-descriptions-item label="详情"><pre>{{ JSON.stringify(detail.details, null, 2) }}</pre></el-descriptions-item>
        </el-descriptions>

        <el-card class="section" shadow="never">
          <template #header>关联销售订单</template>
          <template v-if="detail.order">
            <el-descriptions :column="1" size="small">
              <el-descriptions-item label="订单号">{{ detail.order.orderNumber || detail.order.externalOrderId }}</el-descriptions-item>
              <el-descriptions-item label="状态">{{ detail.order.status }}</el-descriptions-item>
              <el-descriptions-item label="金额">{{ detail.order.totalSaleAmount }} {{ detail.order.currency }}</el-descriptions-item>
            </el-descriptions>
            <el-button size="small" @click="gotoOrder(detail.order.id)">查看订单</el-button>
          </template>
          <el-empty v-else description="无关联订单" :image-size="56" />
        </el-card>

        <el-card class="section" shadow="never">
          <template #header>采购单与供应商</template>
          <template v-if="detail.purchaseOrder">
            <el-descriptions :column="1" size="small">
              <el-descriptions-item label="采购单状态">{{ detail.purchaseOrder.status }}</el-descriptions-item>
              <el-descriptions-item label="供应商">{{ detail.purchaseOrder.supplier.name }}</el-descriptions-item>
              <el-descriptions-item label="供应商单号">{{ detail.purchaseOrder.supplierOrderNumber ?? '-' }}</el-descriptions-item>
            </el-descriptions>
            <el-button size="small" @click="gotoPurchase(detail.purchaseOrder.id)">跳转采购单</el-button>
          </template>
          <el-descriptions v-else-if="detail.supplierProduct" :column="1" size="small">
            <el-descriptions-item label="商品">{{ detail.supplierProduct.title }}</el-descriptions-item>
            <el-descriptions-item label="供应商">{{ detail.supplierProduct.supplier.name }}</el-descriptions-item>
            <el-descriptions-item label="供货价">{{ detail.supplierProduct.costPrice }}</el-descriptions-item>
          </el-descriptions>
          <el-empty v-else description="无关联采购单" :image-size="56" />
        </el-card>

        <el-card v-if="detail.shipmentEvidence" class="section" shadow="never">
          <template #header>物流证据</template>
          <el-descriptions :column="1" size="small" border>
            <el-descriptions-item label="采购单状态">{{ detail.shipmentEvidence.purchaseOrderStatus }}</el-descriptions-item>
            <el-descriptions-item label="是否存在 Shipment">{{ detail.shipmentEvidence.hasShipment ? '存在' : '不存在' }}</el-descriptions-item>
            <el-descriptions-item label="是否存在有效物流记录">
              <el-tag :type="detail.shipmentEvidence.hasValidShipment ? 'success' : 'danger'">{{ detail.shipmentEvidence.hasValidShipment ? '有效' : '缺失' }}</el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="物流明细">
              <template v-if="detail.shipmentEvidence.shipments.length">
                <div v-for="s in detail.shipmentEvidence.shipments" :key="s.id">
                  {{ s.carrier || '未提供物流公司' }} / {{ s.trackingNumber || '未提供运单号' }} / {{ s.status }}
                </div>
              </template>
              <span v-else>供应商已发货，但系统尚未取得物流记录。请联系供应商获取真实物流信息。</span>
            </el-descriptions-item>
            <el-descriptions-item label="缺失原因与最近检测">
              <template v-if="detail.shipmentEvidence.activeAlerts.length">
                <div v-for="a in detail.shipmentEvidence.activeAlerts" :key="a.type + a.lastSeenAt">
                  {{ a.message }}（检测时间：{{ a.lastSeenAt }}）
                </div>
              </template>
              <span v-else>暂无未解决物流告警</span>
            </el-descriptions-item>
          </el-descriptions>
        </el-card>

        <el-card v-if="detail.latestVerification" class="section" shadow="never">
          <template #header>供应商核实记录</template>
          <el-descriptions :column="1" size="small" border>
            <el-descriptions-item label="核实来源">{{ verificationSourceLabel(verificationSourceOf(detail.latestVerification)) }}</el-descriptions-item>
            <el-descriptions-item label="最近核实时间">{{ detail.latestVerification.checkedAt || '未提供' }}</el-descriptions-item>
            <el-descriptions-item label="本地采购单状态">{{ localStatusOf(detail.latestVerification, detail.purchaseOrder?.status) || '未提供' }}</el-descriptions-item>
            <el-descriptions-item label="供应商外部原始状态">{{ externalStatusLabel(detail.latestVerification) }}</el-descriptions-item>
            <el-descriptions-item label="标准化阶段">{{ normalizedStageLabel(normalizedStageOf(detail.latestVerification)) }}</el-descriptions-item>
            <el-descriptions-item label="比较结果">
              <el-tag :type="recheckResultOf(detail.latestVerification) === 'MATCH' ? 'success' : 'warning'">{{ comparisonResultLabel(recheckResultOf(detail.latestVerification)) }}</el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="差异原因">{{ mismatchReasonOf(detail.latestVerification) || '暂无差异记录' }}</el-descriptions-item>
            <el-descriptions-item label="供应商采购单号">{{ supplierOrderNumberOf(detail.latestVerification) || '未提供' }}</el-descriptions-item>
            <el-descriptions-item label="核实摘要">{{ detail.latestVerification.summary || '未提供' }}</el-descriptions-item>
          </el-descriptions>
          <el-alert class="section" type="info" :closable="false" title="该记录为供应商状态核实证据；状态差异不会在本页面自动修复。" />
        </el-card>

        <el-card class="section" shadow="never">
          <template #header>操作历史</template>
          <el-timeline>
            <el-timeline-item v-for="a in detail.actions" :key="a.id" :timestamp="a.createdAt"><b>{{ a.action }}</b>：{{ a.note }}</el-timeline-item>
          </el-timeline>
        </el-card>

        <el-card class="section" shadow="never">
          <template #header>审计记录</template>
          <el-timeline>
            <el-timeline-item v-for="a in detail.auditLogs" :key="a.id" :timestamp="a.createdAt">{{ a.action }}</el-timeline-item>
          </el-timeline>
        </el-card>

        <el-alert v-if="detail.purchaseOrderId" type="error" :closable="false" title="外部采购结果不明确时禁止直接重新推单，必须先核实并保留证据。" />
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
.page { display: grid; gap: 16px; }
.toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.filters { display: flex; gap: 8px; }
.stat { display: grid; gap: 6px; }
.stat b { font-size: 24px; }
.stat span { color: #64748b; }
.section { margin-top: 16px; }
</style>
