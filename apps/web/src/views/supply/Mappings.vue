<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';

const rows = ref<any[]>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try { rows.value = (await http.get('/product-mappings')).data; } finally { loading.value = false; }
}
async function setBackup(row: any, value: boolean) {
  await http.patch(`/product-mappings/${row.id}`, { isBackup: value });
  ElMessage.success('已更新');
  await load();
}
async function setEnabled(row: any, value: boolean) {
  await http.patch(`/product-mappings/${row.id}`, { isEnabled: value });
  await load();
}
onMounted(load);
</script>
<template>
  <el-card>
    <template #header><b>商品映射与采购规则</b></template>
    <el-table v-loading="loading" :data="rows" border>
      <el-table-column label="商城 SKU" min-width="180"><template #default="{ row }">{{ row.sku.externalSku }}（{{ row.sku.product.title }}）</template></el-table-column>
      <el-table-column label="供货商品" min-width="180"><template #default="{ row }">{{ row.supplierProduct.title }} / {{ row.supplierProduct.supplier.name }}</template></el-table-column>
      <el-table-column prop="priority" label="优先级" width="90" />
      <el-table-column label="备用" width="90">
        <template #default="{ row }"><el-switch :model-value="row.isBackup" @change="(v: boolean) => setBackup(row, v)" /></template>
      </el-table-column>
      <el-table-column label="启用" width="90">
        <template #default="{ row }"><el-switch :model-value="row.isEnabled" @change="(v: boolean) => setEnabled(row, v)" /></template>
      </el-table-column>
      <el-table-column prop="safetyStock" label="安全库存" width="100" />
      <el-table-column prop="maxPurchasePrice" label="最高采购价" width="120" />
      <el-table-column prop="minMarginRate" label="最低毛利率" width="110" />
    </el-table>
  </el-card>
</template>
