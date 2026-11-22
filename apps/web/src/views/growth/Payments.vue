<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';

const providers = ref<Array<Record<string, unknown>>>([]);
const txs = ref<Array<Record<string, unknown>>>([]);
const form = ref({ provider: 'STRIPE', purpose: 'subscription', amount: 99, currency: 'CNY' });
const payUrl = ref('');

async function load() {
  providers.value = await growthApi.paymentProviders();
  txs.value = await growthApi.transactions();
}
async function charge() {
  try {
    const r = await growthApi.createCharge(form.value);
    payUrl.value = r.payUrl;
    ElMessage.success(r.sandbox ? '沙箱订单已创建' : '已跳转支付');
    await load();
  } catch (e) { ElMessage.error('创建支付失败（检查凭据/沙箱开关）'); }
}
async function refund(outTradeNo: string) {
  await growthApi.refund({ outTradeNo }); ElMessage.success('已退款'); await load();
}
onMounted(load);
</script>

<template>
  <div>
    <el-card header="支付渠道（国内微信/支付宝 + 海外卡/PayPal/Payoneer）">
      <el-table :data="providers" size="small">
        <el-table-column prop="provider" label="渠道" />
        <el-table-column prop="region" label="区域" width="80" />
        <el-table-column prop="live" label="已配凭据" width="90" />
        <el-table-column prop="chargeSupported" label="可结账" width="80" />
        <el-table-column prop="sandboxAvailable" label="沙箱可用" width="90" />
      </el-table>
    </el-card>
    <el-card header="发起收款（平台服务费/站长自选）" class="mt">
      <el-form inline>
        <el-form-item label="渠道">
          <el-select v-model="form.provider" style="width: 140px">
            <el-option v-for="p in ['WECHAT_PAY', 'ALIPAY', 'STRIPE', 'PAYPAL']" :key="p" :label="p" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item label="用途">
          <el-select v-model="form.purpose" style="width: 130px">
            <el-option v-for="p in ['subscription', 'order', 'deposit']" :key="p" :label="p" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item label="金额"><el-input-number v-model="form.amount" :min="0.01" :precision="2" /></el-form-item>
        <el-form-item label="币种"><el-input v-model="form.currency" style="width: 80px" /></el-form-item>
        <el-form-item><el-button type="primary" @click="charge">创建支付</el-button></el-form-item>
      </el-form>
      <el-alert v-if="payUrl" type="info" :closable="false" title="支付链接" :description="payUrl" />
    </el-card>
    <el-card header="交易记录" class="mt">
      <el-table :data="txs" size="small">
        <el-table-column prop="outTradeNo" label="商户单号" />
        <el-table-column prop="provider" label="渠道" width="110" />
        <el-table-column prop="purpose" label="用途" width="100" />
        <el-table-column prop="amount" label="金额" width="90" />
        <el-table-column prop="status" label="状态" width="90" />
        <el-table-column label="操作" width="90">
          <template #default="{ row }">
            <el-button v-if="row.status === 'PAID'" size="small" @click="refund(row.outTradeNo)">退款</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>.mt { margin-top: 12px; }</style>