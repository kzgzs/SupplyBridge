<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted } from 'vue';
import { usePlatformStore } from './stores/platform';

const platform = usePlatformStore();
onMounted(() => {
  // SEO（标题/关键词/描述）运行时注入；失败不阻塞页面
  platform.load().catch(() => undefined);
});
</script>

<template>
  <router-view />
</template>