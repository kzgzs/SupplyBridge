<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';

const shipmentId = ref('');
const events = ref<Array<Record<string, unknown>>>([]);

async function refresh() {
  if (!shipmentId.value) { ElMessage.warning('请输入运单ID'); return; }
  const r = await growthApi.refreshTracking(shipmentId.value);
  events.value = r.events;
  ElMessage.success(`新增 ${r.inserted} 条轨迹`);
}
async function load() {
  if (!shipmentId.value) return;
  events.value = await growthApi.trackingEvents(shipmentId.value);
}
</script>

<template>
  <div>
    <el-card header="物流轨迹查询">
      <el-form inline>
        <el-form-item label="运单ID"><el-input v-model="shipmentId" style="width: 320px" /></el-form-item>
        <el-form-item>
          <el-button type="primary" @click="refresh">刷新轨迹</el-button>
          <el-button @click="load">查看已存轨迹</el-button>
        </el-form-item>
      </el-form>
      <el-timeline v-if="events.length">
        <el-timeline-item v-for="(e, i) in events" :key="i" :timestamp="String(e.occurredAt)">
          [{{ e.status }}] {{ e.description }} <span v-if="e.location">@ {{ e.location }}</span>
        </el-timeline-item>
      </el-timeline>
      <el-empty v-else description="暂无轨迹" />
    </el-card>
  </div>
</template>