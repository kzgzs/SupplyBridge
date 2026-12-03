<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
defineProps<{ title: string; anchor?: string }>();
</script>

<template>
  <el-collapse class="help-tip">
    <el-collapse-item :title="`📘 教程：${title}`" name="tip">
      <div class="help-body"><slot /></div>
      <router-link v-if="anchor" class="help-link" :to="`/help#${anchor}`">查看完整教程 →</router-link>
    </el-collapse-item>
  </el-collapse>
</template>

<style scoped>
.help-tip { margin-bottom: 12px; background: #f0f7ff; border-radius: 6px; padding: 0 12px; }
.help-tip :deep(.el-collapse-item__header) { background: transparent; color: #1d4ed8; font-weight: 600; }
.help-tip :deep(.el-collapse-item__wrap) { background: transparent; }
.help-body { font-size: 13px; line-height: 1.8; color: #334155; }
.help-body :deep(pre) { background: #0f172a; color: #e2e8f0; padding: 10px 12px; border-radius: 6px; overflow-x: auto; font-size: 12px; }
.help-body :deep(code) { background: #e2e8f0; padding: 1px 5px; border-radius: 4px; }
.help-body :deep(pre code) { background: transparent; padding: 0; }
.help-link { display: inline-block; margin: 6px 0 4px; font-size: 13px; color: #2563eb; }
</style>