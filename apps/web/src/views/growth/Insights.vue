<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { growthApi } from '../../api/growth';

const rows = ref<Array<Record<string, unknown>>>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try { rows.value = await growthApi.scorecard(); } finally { loading.value = false; }
}
onMounted(load);
</script>

<template>
  <el-card header="供应商评分卡" v-loading="loading">
    <el-table :data="rows" size="small">
      <el-table-column prop="name" label="供应商" />
      <el-table-column prop="purchaseCount" label="采购单数" width="90" />
      <el-table-column prop="cancelledRate" label="取消率" width="80" />
      <el-table-column prop="onTimeShipRate" label="准时发货率" width="100" />
      <el-table-column prop="avgShipHours" label="平均发货h" width="100" />
      <el-table-column prop="priceChangeCount" label="价变次数" width="90" />
      <el-table-column prop="score" label="评分" width="80" />
      <el-table-column prop="grade" label="等级" width="70" />
    </el-table>
  </el-card>
</template>