<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';

const rows = ref<any[]>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try { rows.value = (await http.get('/purchase-orders')).data; } finally { loading.value = false; }
}
async function action(row: any, path: string, body = {}) {
  await http.post(`/purchase-orders/${row.id}/${path}`, body);
  ElMessage.success('操作成功');
  await load();
}
onMounted(load);
</script>
<template>
  <el-card>
    <template #header><b>采购单</b></template>
    <el-table v-loading="loading" :data="rows" border>
      <el-table-column prop="id" label="ID" min-width="160" />
      <el-table-column label="供应商" min-width="140"><template #default="{ row }">{{ row.supplier.name }}</template></el-table-column>
      <el-table-column prop="status" label="状态" width="160" />
      <el-table-column prop="totalCost" label="冻结采购价" width="130" />
      <el-table-column prop="supplierOrderNumber" label="供应商单号" min-width="150" />
      <el-table-column label="操作" width="300" fixed="right">
        <template #default="{ row }">
          <el-button size="small" @click="action(row, 'accept')">接单</el-button>
          <el-button size="small" type="success" @click="action(row, 'shipments', { carrier: '模拟物流', trackingNumber: `TRK-${row.id.slice(0,8)}` })">提交物流</el-button>
          <el-button size="small" type="warning" @click="action(row, 'manual-approval')">人工通过</el-button>
          <el-button size="small" @click="action(row, 'receive')">确认收货</el-button>
        </template>
      </el-table-column>
    </el-table>
  </el-card>
</template>
