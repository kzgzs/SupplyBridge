<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { useTheme } from '../composables/useTheme';

const { current, themes, setTheme } = useTheme();
</script>

<template>
  <el-dropdown trigger="click" @command="setTheme">
    <el-button size="small" class="theme-btn" :title="'当前风格：' + (themes.find(t => t.id === current)?.name ?? '')">
      <span class="theme-dot" aria-hidden="true"></span>
      {{ themes.find(t => t.id === current)?.name ?? '风格' }}
    </el-button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item v-for="t in themes" :key="t.id" :command="t.id" :disabled="t.id === current">
          <div class="theme-item">
            <span>{{ t.name }}</span>
            <span class="theme-desc">{{ t.desc }}</span>
          </div>
        </el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<style scoped>
.theme-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--sb-accent); display: inline-block; margin-right: 6px; }
.theme-item { display: grid; gap: 2px; }
.theme-desc { font-size: 12px; color: var(--sb-muted); }
</style>