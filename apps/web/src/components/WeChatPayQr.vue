<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<template>
  <div class="wxpay-qr">
    <img v-if="dataUrl" :src="dataUrl" alt="微信支付二维码" />
    <p class="tip">请用微信「扫一扫」扫码支付，支付成功后自动到账开通</p>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import QRCode from 'qrcode';

const props = defineProps<{ text: string }>();
const dataUrl = ref('');

watch(
  () => props.text,
  async (t) => {
    try {
      // weixin://wxpay/bizpayurl?... 是微信 Native 支付的 code_url，只能生成二维码扫码，
      // 直接当链接打开会被微信拦截提示「该交易方式存在风险」。
      dataUrl.value = t ? await QRCode.toDataURL(t, { width: 220, margin: 1 }) : '';
    } catch {
      dataUrl.value = '';
    }
  },
  { immediate: true },
);
</script>

<style scoped>
.wxpay-qr { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px 0; }
.wxpay-qr img { width: 220px; height: 220px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: #fff; padding: 8px; }
.tip { font-size: 13px; color: var(--el-text-color-primary); text-align: center; }
</style>
