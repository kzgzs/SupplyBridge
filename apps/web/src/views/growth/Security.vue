<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { growthApi } from '../../api/growth';

const storeId = ref('');
const newKey = ref('');
const trail = ref<Array<Record<string, unknown>>>([]);

async function rotate() {
  if (!storeId.value) { ElMessage.warning('请输入商城ID'); return; }
  await ElMessageBox.confirm('轮换后旧 API Key 立即失效，需同步更新 WP 插件。确认轮换？', '二次确认', { type: 'warning' });
  const r = await growthApi.rotateKey(storeId.value);
  newKey.value = r.apiKey;
  ElMessage.success('已轮换，请复制新凭据到插件');
  await load();
}
async function load() { trail.value = await growthApi.auditTrail(); }
onMounted(load);
</script>

<template>
  <div>
    <el-card header="商城 API Key 轮换">
      <el-form inline>
        <el-form-item label="商城ID"><el-input v-model="storeId" style="width: 320px" /></el-form-item>
        <el-form-item><el-button type="danger" @click="rotate">轮换 Key</el-button></el-form-item>
      </el-form>
      <el-alert v-if="newKey" type="success" :closable="false" title="新 API Key（仅显示一次，请立即保存）" :description="newKey" />
    </el-card>
    <el-card header="审计 trail" class="mt">
      <el-table :data="trail" size="small">
        <el-table-column prop="action" label="操作" />
        <el-table-column prop="resourceType" label="资源" width="100" />
        <el-table-column prop="createdAt" label="时间" width="180" />
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>.mt { margin-top: 12px; }</style>