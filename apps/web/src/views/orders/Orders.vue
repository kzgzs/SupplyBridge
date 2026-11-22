<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { http } from '../../api/http';

const rows = ref<any[]>([]);
const loading = ref(false);
onMounted(async () => {
  loading.value = true;
  try { rows.value = (await http.get('/orders')).data; } finally { loading.value = false; }
});
</script>
<template>
  <el-card>
    <template #header><b>销售订单</b></template>
    <el-table v-loading="loading" :data="rows" border>
      <el-table-column prop="orderNumber" label="订单号" min-width="140" />
      <el-table-column prop="status" label="状态" width="160" />
      <el-table-column prop="currency" label="币种" width="90" />
      <el-table-column prop="totalSaleAmount" label="销售总额" width="130" />
      <el-table-column label="采购单" min-width="220">
        <template #default="{ row }">{{ row.purchaseOrders?.map((p: any) => `${p.supplier.name}:${p.status}`).join('，') }}</template>
      </el-table-column>
    </el-table>
  </el-card>
</template>
