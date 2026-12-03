<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';
import HelpTip from '../../components/HelpTip.vue';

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
    <HelpTip title="真实快递轨迹接入（快递100/快递鸟有免费额度）" anchor="logistics">
      <p>默认 Mock provider 生成演示轨迹（不伪装真实）。真实查询：服务器 .env 置 <code>LOGISTICS_LIVE=1</code>，
      并按 <code>TrackingProvider</code> 接口注入快递100/快递鸟/17TRACK 实现（申请对应平台 key 即可）。</p>
      <p>用法：输入采购单发货后的运单 ID → 「刷新轨迹」拉取 → 签收自动回写商城，滞留异常走告警渠道。</p>
    </HelpTip>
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