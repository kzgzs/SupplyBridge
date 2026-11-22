<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';

const form = ref({ costPrice: 35, targetMarginRate: 0.3, freightOverride: 0 });
const result = ref<Record<string, unknown> | null>(null);
const batchMargin = ref(0.3);
const drift = ref<Array<Record<string, unknown>>>([]);

async function suggest() {
  result.value = await growthApi.suggest(form.value);
}
async function batch() {
  const r = await growthApi.batchSuggest({ targetMarginRate: batchMargin.value });
  ElMessage.success(`已批量更新 ${r.updated} 条映射建议价`);
  await loadDrift();
}
async function loadDrift() {
  const r = await growthApi.priceDrift();
  drift.value = r.items;
}
</script>

<template>
  <div>
    <el-card header="智能定价计算器">
      <el-form inline>
        <el-form-item label="进货价"><el-input-number v-model="form.costPrice" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="目标毛利率"><el-input-number v-model="form.targetMarginRate" :min="0" :max="0.95" :step="0.05" :precision="2" /></el-form-item>
        <el-form-item label="运费"><el-input-number v-model="form.freightOverride" :min="0" :precision="2" /></el-form-item>
        <el-form-item><el-button type="primary" @click="suggest">计算建议零售价</el-button></el-form-item>
      </el-form>
      <p v-if="result">建议零售价：<b>{{ result.suggestedRetailPrice }}</b> ｜ 预期利润：{{ result.expectedProfit }} ｜ 运费：{{ result.freight }}</p>
    </el-card>
    <el-card header="批量应用目标毛利率到映射" class="mt">
      <el-form inline>
        <el-form-item label="目标毛利率"><el-input-number v-model="batchMargin" :min="0" :max="0.95" :step="0.05" :precision="2" /></el-form-item>
        <el-form-item><el-button type="primary" @click="batch">批量计算并写回</el-button></el-form-item>
        <el-form-item><el-button @click="loadDrift">检测进货价漂移</el-button></el-form-item>
      </el-form>
    </el-card>
    <el-card header="进货价漂移（需调价/告警）" class="mt">
      <el-table :data="drift" size="small">
        <el-table-column prop="skuId" label="SKU" />
        <el-table-column prop="storedSuggested" label="原建议价" width="100" />
        <el-table-column prop="currentSuggested" label="现建议价" width="100" />
        <el-table-column prop="direction" label="方向" width="80" />
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>.mt { margin-top: 12px; }</style>