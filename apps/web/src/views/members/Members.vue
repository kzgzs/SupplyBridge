<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';

const rows = ref<any[]>([]);
const loading = ref(false);
const dialog = ref(false);
const form = reactive({ email: '', name: '', password: '', role: 'MERCHANT_STAFF', supplierId: '' });

async function load() {
  loading.value = true;
  try { rows.value = (await http.get('/tenant-members')).data; } finally { loading.value = false; }
}
async function createMember() {
  await http.post('/tenant-members', form);
  ElMessage.success('成员已创建');
  dialog.value = false;
  await load();
}
async function setStatus(row: any, status: string) {
  await http.patch(`/tenant-members/${row.id}`, { status });
  await load();
}
onMounted(load);
</script>
<template>
  <el-card>
    <template #header>
      <div class="card-header"><b>成员与权限</b><el-button type="primary" @click="dialog = true">新增成员</el-button></div>
    </template>
    <el-table v-loading="loading" :data="rows" border>
      <el-table-column label="邮箱" min-width="180"><template #default="{ row }">{{ row.user.email }}</template></el-table-column>
      <el-table-column prop="role" label="角色" width="180" />
      <el-table-column label="状态" width="160"><template #default="{ row }">{{ row.user.status }}</template></el-table-column>
      <el-table-column label="操作" width="180">
        <template #default="{ row }">
          <el-button size="small" @click="setStatus(row, 'DISABLED')">停用</el-button>
          <el-button size="small" @click="setStatus(row, 'ACTIVE')">启用</el-button>
        </template>
      </el-table-column>
    </el-table>
  </el-card>
  <el-dialog v-model="dialog" title="新增成员" width="480px">
    <el-form label-position="top">
      <el-form-item label="邮箱"><el-input v-model="form.email" /></el-form-item>
      <el-form-item label="姓名"><el-input v-model="form.name" /></el-form-item>
      <el-form-item label="初始密码"><el-input v-model="form.password" type="password" /></el-form-item>
      <el-form-item label="角色">
        <el-select v-model="form.role"><el-option label="商家员工" value="MERCHANT_STAFF" /><el-option label="供应商用户" value="SUPPLIER_USER" /></el-select>
      </el-form-item>
      <el-form-item v-if="form.role === 'SUPPLIER_USER'" label="供应商 ID"><el-input v-model="form.supplierId" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="dialog = false">取消</el-button><el-button type="primary" @click="createMember">保存</el-button></template>
  </el-dialog>
</template>
<style scoped>.card-header { display: flex; justify-content: space-between; align-items: center; }</style>
