<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';

const rows = ref<any[]>([]);
const loading = ref(false);
const historyVisible = ref(false);
const history = ref<any[]>([]);
const editVisible = ref(false);
const editForm = ref<{ id: string; costPrice: number }>({ id: '', costPrice: 0 });

async function load() {
  loading.value = true;
  try { rows.value = (await http.get('/supplier-products')).data; } finally { loading.value = false; }
}
async function savePrice() {
  await http.patch(`/supplier-products/${editForm.value.id}`, { costPrice: editForm.value.costPrice });
  ElMessage.success('供货价已更新，价格历史已记录');
  editVisible.value = false;
  await load();
}
async function showHistory(row: any) {
  history.value = (await http.get(`/supplier-products/${row.id}/price-history`)).data;
  historyVisible.value = true;
}
onMounted(load);
</script>
<template>
  <el-card>
    <template #header><b>供货商品与价格</b></template>
    <el-table v-loading="loading" :data="rows" border>
      <el-table-column label="供应商" min-width="140"><template #default="{ row }">{{ row.supplier.name }}</template></el-table-column>
      <el-table-column prop="title" label="供货商品" min-width="160" />
      <el-table-column prop="costPrice" label="当前供货价" width="130" />
      <el-table-column label="最近库存" width="110">
        <template #default="{ row }">{{ row.inventorySnapshots?.[0]?.quantity ?? '-' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="200">
        <template #default="{ row }">
          <el-button size="small" @click="editForm = { id: row.id, costPrice: Number(row.costPrice) }; editVisible = true">改价</el-button>
          <el-button size="small" @click="showHistory(row)">价格历史</el-button>
        </template>
      </el-table-column>
    </el-table>
  </el-card>

  <el-dialog v-model="editVisible" title="更新供货价" width="380px">
    <el-input-number v-model="editForm.costPrice" :min="0" :precision="4" style="width:100%" />
    <template #footer><el-button @click="editVisible = false">取消</el-button><el-button type="primary" @click="savePrice">保存</el-button></template>
  </el-dialog>

  <el-dialog v-model="historyVisible" title="价格历史" width="560px">
    <el-table :data="history" border>
      <el-table-column prop="changedAt" label="变更时间" min-width="200" />
      <el-table-column prop="oldPrice" label="原价" width="100" />
      <el-table-column prop="newPrice" label="新价" width="100" />
      <el-table-column prop="source" label="来源" width="120" />
    </el-table>
  </el-dialog>
</template>
