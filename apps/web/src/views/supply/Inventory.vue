<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';

const rows = ref<any[]>([]);
const loading = ref(false);
const selected = ref<any[]>([]);

async function load() {
  loading.value = true;
  try { rows.value = (await http.get('/inventory')).data; } finally { loading.value = false; }
}
async function sync(ids?: string[]) {
  const target = ids ?? selected.value;
  if (!target.length) { ElMessage.warning('请选择供货商品'); return; }
  const { data } = await http.post('/inventory/sync', { supplierProductIds: target });
  if (!data.ok) ElMessage.error(data.error);
  else ElMessage.success(`已安排 ${data.scheduled} 个同步任务`);
}
onMounted(load);
</script>
<template>
  <el-card>
    <template #header>
      <div class="h">
        <b>库存快照</b>
        <el-button type="primary" @click="sync()">同步所选</el-button>
      </div>
    </template>
    <el-table v-loading="loading" :data="rows" border @selection-change="(v: any[]) => selected = v.map((x: any) => x.id)">
      <el-table-column type="selection" width="46" />
      <el-table-column label="供货商品" min-width="160"><template #default="{ row }">{{ row.title }}</template></el-table-column>
      <el-table-column label="供应商" min-width="120"><template #default="{ row }">{{ row.supplier.name }}</template></el-table-column>
      <el-table-column label="库存" width="90"><template #default="{ row }">{{ row.inventorySnapshots?.[0]?.quantity ?? '-' }}</template></el-table-column>
      <el-table-column label="可信状态" width="110"><template #default="{ row }">{{ row.inventorySnapshots?.[0]?.trustStatus ?? 'UNKNOWN' }}</template></el-table-column>
      <el-table-column label="来源" width="120"><template #default="{ row }">{{ row.inventorySnapshots?.[0]?.source ?? '-' }}</template></el-table-column>
      <el-table-column label="最近同步时间" min-width="190"><template #default="{ row }">{{ row.inventorySnapshots?.[0]?.observedAt ?? '-' }}</template></el-table-column>
      <el-table-column label="异常原因" min-width="180"><template #default="{ row }">{{ row.syncError ?? '-' }}</template></el-table-column>
      <el-table-column label="操作" width="110">
        <template #default="{ row }"><el-button size="small" @click="sync([row.id])">立即同步</el-button></template>
      </el-table-column>
    </el-table>
  </el-card>
</template>
<style scoped>.h { display:flex; justify-content:space-between; align-items:center; }</style>
