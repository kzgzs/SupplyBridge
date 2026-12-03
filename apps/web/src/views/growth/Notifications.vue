<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';
import HelpTip from '../../components/HelpTip.vue';

const channels = ref<Array<Record<string, unknown>>>([]);
const logs = ref<Array<Record<string, unknown>>>([]);
const form = ref({ type: 'WEBHOOK', name: '', target: '', events: '' });

async function load() {
  channels.value = await growthApi.channels();
  logs.value = await growthApi.notificationLogs();
}
async function create() {
  const events = form.value.events ? form.value.events.split(',').map((s) => s.trim()).filter(Boolean) : [];
  await growthApi.createChannel({ type: form.value.type, name: form.value.name, target: form.value.target, events });
  ElMessage.success('渠道已创建'); form.value = { type: 'WEBHOOK', name: '', target: '', events: '' }; await load();
}
async function test() {
  const r = await growthApi.dispatch('inventory.low', { demo: true });
  ElMessage.success(`已分发 ${r.delivered} 个渠道`); await load();
}
onMounted(load);
</script>

<template>
  <div>
    <HelpTip title="免费接入企微/钉钉群告警（建议第一个开通）" anchor="notifications">
      <p>① 企微群「添加群机器人」/ 钉钉群「自定义机器人」，复制 webhook。② 下方新增渠道，例子：</p>
      <pre>类型 WECOM   目标 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx   事件留空=全部
类型 WEBHOOK 目标 https://你的接收端/hook   事件 purchase.failed,outbox.dead</pre>
      <p>③ 服务器 .env 置 <code>NOTIFICATIONS_LIVE=1</code> 并重启 api 才真实外呼（默认离线只记日志，状态如实标注）。④ 点「发送测试告警」验收。</p>
    </HelpTip>
    <el-card header="新增通知渠道">
      <el-form inline>
        <el-form-item label="类型">
          <el-select v-model="form.type" style="width: 130px">
            <el-option v-for="t in ['EMAIL', 'WEBHOOK', 'WECOM', 'DINGTALK', 'TELEGRAM']" :key="t" :label="t" :value="t" />
          </el-select>
        </el-form-item>
        <el-form-item label="名称"><el-input v-model="form.name" style="width: 140px" /></el-form-item>
        <el-form-item label="目标"><el-input v-model="form.target" style="width: 240px" placeholder="邮箱 / webhook URL / token" /></el-form-item>
        <el-form-item label="事件(逗号分隔,空=全部)"><el-input v-model="form.events" style="width: 220px" /></el-form-item>
        <el-form-item><el-button type="primary" @click="create">创建</el-button></el-form-item>
      </el-form>
    </el-card>
    <el-card header="渠道" class="mt">
      <el-table :data="channels" size="small">
        <el-table-column prop="type" label="类型" width="110" />
        <el-table-column prop="name" label="名称" />
        <el-table-column prop="target" label="目标" />
        <el-table-column prop="enabled" label="启用" width="70" />
      </el-table>
      <el-button class="mt" @click="test">发送测试告警</el-button>
    </el-card>
    <el-card header="分发日志" class="mt">
      <el-table :data="logs" size="small">
        <el-table-column prop="event" label="事件" />
        <el-table-column prop="status" label="状态" width="90" />
        <el-table-column prop="error" label="错误" />
        <el-table-column prop="createdAt" label="时间" width="180" />
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>.mt { margin-top: 12px; }</style>