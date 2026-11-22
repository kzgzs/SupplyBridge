<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';

const summary = ref<Record<string, number> | null>(null);
const products = ref<Array<Record<string, unknown>>>([]);
const stores = ref<Array<Record<string, unknown>>>([]);
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    const [s, p, st] = await Promise.all([growthApi.summary(), growthApi.byProduct(), growthApi.byStore()]);
    summary.value = s; products.value = p; stores.value = st;
  } catch (e) { ElMessage.error('加载报表失败'); } finally { loading.value = false; }
}
async function exportCsv(type: 'orders' | 'products') {
  const blob = await growthApi.exportCsv(type);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `supplybridge-${type}.csv`; a.click();
  URL.revokeObjectURL(url);
}
onMounted(load);
</script>

<template>
  <div v-loading="loading">
    <el-row :gutter="12" class="stats">
      <el-col :span="6"><el-card><div class="label">销售额</div><div class="value">{{ summary?.saleTotal ?? 0 }}</div></el-card></el-col>
      <el-col :span="6"><el-card><div class="label">进货成本</div><div class="value">{{ summary?.costTotal ?? 0 }}</div></el-card></el-col>
      <el-col :span="6"><el-card><div class="label">毛利</div><div class="value">{{ summary?.grossProfit ?? 0 }}</div></el-card></el-col>
      <el-col :span="6"><el-card><div class="label">净利(扣退款)</div><div class="value">{{ summary?.netProfit ?? 0 }}</div></el-card></el-col>
    </el-row>
    <el-space class="toolbar">
      <el-button @click="load">刷新</el-button>
      <el-button @click="exportCsv('orders')">导出订单CSV</el-button>
      <el-button @click="exportCsv('products')">导出商品利润CSV</el-button>
    </el-space>
    <el-card header="按商品利润排行">
      <el-table :data="products" size="small">
        <el-table-column prop="title" label="商品" />
        <el-table-column prop="quantity" label="销量" width="80" />
        <el-table-column prop="sale" label="销售额" width="100" />
        <el-table-column prop="cost" label="成本" width="100" />
        <el-table-column prop="grossProfit" label="毛利" width="100" />
      </el-table>
    </el-card>
    <el-card header="按店铺" class="mt">
      <el-table :data="stores" size="small">
        <el-table-column prop="storeId" label="店铺ID" />
        <el-table-column prop="orderCount" label="单量" width="80" />
        <el-table-column prop="sale" label="销售额" width="100" />
        <el-table-column prop="grossProfit" label="毛利" width="100" />
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>
.stats { margin-bottom: 12px; }
.label { color: #6b7280; font-size: 12px; }
.value { font-size: 22px; font-weight: 700; }
.toolbar { margin-bottom: 12px; }
.mt { margin-top: 12px; }
</style>