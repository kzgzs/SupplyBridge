<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';

const templates = ref<Array<Record<string, unknown>>>([]);
const form = ref({ name: '', firstPrice: 8, additionalPrice: 2, freeShippingThreshold: 100, remoteSurcharge: 5, isDefault: true });
const est = ref({ weight: 3, orderAmount: 0, remote: false });
const estResult = ref<Record<string, unknown> | null>(null);

async function load() { templates.value = await growthApi.freightTemplates(); }
async function create() {
  await growthApi.createFreight(form.value); ElMessage.success('模板已创建'); await load();
}
async function estimate() { estResult.value = await growthApi.estimateFreight(est.value); }
onMounted(load);
</script>

<template>
  <div>
    <el-card header="新增运费模板">
      <el-form inline>
        <el-form-item label="名称"><el-input v-model="form.name" style="width: 140px" /></el-form-item>
        <el-form-item label="首重价"><el-input-number v-model="form.firstPrice" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="续重价"><el-input-number v-model="form.additionalPrice" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="包邮阈值"><el-input-number v-model="form.freeShippingThreshold" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="偏远附加"><el-input-number v-model="form.remoteSurcharge" :min="0" :precision="2" /></el-form-item>
        <el-form-item><el-button type="primary" @click="create">创建</el-button></el-form-item>
      </el-form>
    </el-card>
    <el-card header="模板列表" class="mt">
      <el-table :data="templates" size="small">
        <el-table-column prop="name" label="名称" />
        <el-table-column prop="firstPrice" label="首重价" width="90" />
        <el-table-column prop="additionalPrice" label="续重价" width="90" />
        <el-table-column prop="freeShippingThreshold" label="包邮阈值" width="100" />
        <el-table-column prop="isDefault" label="默认" width="70" />
      </el-table>
    </el-card>
    <el-card header="运费试算" class="mt">
      <el-form inline>
        <el-form-item label="重量kg"><el-input-number v-model="est.weight" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="订单额"><el-input-number v-model="est.orderAmount" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="偏远"><el-switch v-model="est.remote" /></el-form-item>
        <el-form-item><el-button @click="estimate">试算</el-button></el-form-item>
      </el-form>
      <p v-if="estResult">运费：<b>{{ estResult.freight }}</b></p>
    </el-card>
  </div>
</template>

<style scoped>.mt { margin-top: 12px; }</style>