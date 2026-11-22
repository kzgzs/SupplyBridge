<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<!-- REBUILT (Route B) from acceptance-image web chunk PurchaseExceptions-B0Kt9ceM.js (phase-83 build). -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { purchaseExceptionsApi } from '../../api/purchase-exceptions';
import { useAuthStore } from '../../stores/auth';

interface VerificationRow { id: string; result: string; summary: string; checkedAt: string }
interface ExceptionRow {
  id: string; tenantId: string; tenant?: { name: string }; status: string;
  verificationResult?: string; statusReason?: string; lastVerificationError?: string;
  supplier?: { name: string }; verifications: VerificationRow[];
}

const auth = useAuthStore();
const rows = ref<ExceptionRow[]>([]);
const loading = ref(false);
const submitting = ref(false);
const selected = ref<ExceptionRow | null>(null);
const statusFilter = ref('');
const form = ref({ result: 'AMBIGUOUS', reason: '', note: '', supplierOrderNumber: '' });
const canReview = computed(() => auth.activeMembership?.role === 'PLATFORM_ADMIN');

async function load() {
  loading.value = true;
  try {
    const { data } = await purchaseExceptionsApi.list(statusFilter.value ? { status: statusFilter.value } : {});
    rows.value = data;
  } finally {
    loading.value = false;
  }
}
async function openDetail(row: ExceptionRow) {
  const { data } = await purchaseExceptionsApi.detail(row.id);
  selected.value = data;
}
async function submitReview() {
  if (!selected.value || submitting.value) return;
  submitting.value = true;
  try {
    await purchaseExceptionsApi.review(selected.value.id, form.value);
    await load();
  } finally {
    submitting.value = false;
  }
}
onMounted(load);
</script>

<template>
  <div>
    <el-page-header content="采购异常人工核实" />
    <el-space style="margin: 16px 0">
      <el-select v-model="statusFilter" clearable placeholder="状态筛选" style="width: 180px">
        <el-option label="人工核实" value="MANUAL_REVIEW" />
        <el-option label="待受理" value="PENDING_ACCEPTANCE" />
        <el-option label="失败" value="FAILED" />
      </el-select>
      <el-button :loading="loading" @click="load">刷新</el-button>
    </el-space>

    <el-table :data="rows" border @row-click="openDetail">
      <el-table-column prop="id" label="采购单号" min-width="220" />
      <el-table-column label="租户" min-width="160">
        <template #default="{ row }">{{ row.tenant?.name || row.tenantId }}</template>
      </el-table-column>
      <el-table-column prop="status" label="状态" width="150" />
      <el-table-column prop="verificationResult" label="核实结果" width="150" />
      <el-table-column prop="statusReason" label="异常原因" min-width="220" />
    </el-table>

    <el-drawer v-model="selected" size="60%">
      <template v-if="selected">
        <h3>异常详情</h3>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="采购单号">{{ selected.id }}</el-descriptions-item>
          <el-descriptions-item label="当前状态">{{ selected.status }}</el-descriptions-item>
          <el-descriptions-item label="供应商">{{ selected.supplier?.name }}</el-descriptions-item>
          <el-descriptions-item label="异常原因">{{ selected.statusReason || selected.lastVerificationError }}</el-descriptions-item>
        </el-descriptions>
        <el-divider />
        <h4>核实历史</h4>
        <el-timeline>
          <el-timeline-item v-for="v in selected.verifications" :key="v.id" :timestamp="v.checkedAt">
            {{ v.result }}：{{ v.summary }}
          </el-timeline-item>
        </el-timeline>
        <el-divider />
        <h4 v-if="canReview">人工核实</h4>
        <el-form v-if="canReview" label-width="120px">
          <el-form-item label="核实结论">
            <el-select v-model="form.result">
              <el-option label="已确认接单 RECEIVED" value="RECEIVED" />
              <el-option label="已受理 ACCEPTED" value="ACCEPTED" />
              <el-option label="已拒绝 REJECTED" value="REJECTED" />
              <el-option label="已取消 CANCELLED" value="CANCELLED" />
              <el-option label="确认不存在 NOT_FOUND" value="NOT_FOUND" />
              <el-option label="无法确认 AMBIGUOUS" value="AMBIGUOUS" />
            </el-select>
          </el-form-item>
          <el-form-item label="核实原因" required>
            <el-input v-model="form.reason" maxlength="500" />
          </el-form-item>
          <el-form-item label="供应商订单号">
            <el-input v-model="form.supplierOrderNumber" />
          </el-form-item>
          <el-form-item label="备注">
            <el-input v-model="form.note" type="textarea" maxlength="1000" />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" :loading="submitting" :disabled="submitting || form.reason.trim().length < 2" @click="submitReview">
              提交核实结论
            </el-button>
          </el-form-item>
        </el-form>
        <el-alert v-else title="当前角色只能查看，不能提交平台级人工核实结论" type="info" :closable="false" />
      </template>
    </el-drawer>
  </div>
</template>
