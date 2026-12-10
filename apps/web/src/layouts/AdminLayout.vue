<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';
import { APP_VERSION } from '../version';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const activeMenu = computed(() => route.path);

onMounted(async () => {
  if (!auth.user) await auth.fetchMe();
});

async function changeTenant(tenantId: string) {
  await auth.switchTenant(tenantId);
}

async function logout() {
  await auth.logout();
  await router.push('/login');
}
</script>

<template>
  <el-container class="layout">
    <el-aside width="176px" class="aside">
      <div class="logo">SupplyBridge</div>
      <el-menu :default-active="activeMenu" router class="menu">
        <el-menu-item index="/dashboard">仪表盘</el-menu-item>
        <el-menu-item index="/orders">销售订单</el-menu-item>
        <el-menu-item index="/purchase-orders">采购单</el-menu-item>
        <el-menu-item index="/supplier-products">供货商品</el-menu-item>
        <el-menu-item index="/inventory">库存</el-menu-item>
        <el-menu-item index="/mappings">商品映射</el-menu-item>
        <el-menu-item index="/integrations">商城与连接</el-menu-item>
        <el-menu-item index="/reports">利润报表</el-menu-item>
        <el-menu-item index="/pricing">智能定价</el-menu-item>
        <el-menu-item index="/freight">运费模板</el-menu-item>
        <el-menu-item index="/logistics">物流轨迹</el-menu-item>
        <el-menu-item index="/insights">供应商评分</el-menu-item>
        <el-menu-item index="/notifications">告警通知</el-menu-item>
        <el-menu-item index="/billing">订阅计费</el-menu-item>
        <el-menu-item index="/payments">支付收款</el-menu-item>
        <el-menu-item v-if="auth.activeMembership?.role === 'MERCHANT_ADMIN' || auth.activeMembership?.role === 'PLATFORM_ADMIN'" index="/security">安全风控</el-menu-item>
        <el-menu-item v-if="auth.activeMembership?.role === 'MERCHANT_ADMIN' || auth.activeMembership?.role === 'PLATFORM_ADMIN'" index="/members">成员权限</el-menu-item>
        <el-menu-item v-if="auth.activeMembership?.role === 'PLATFORM_ADMIN'" index="/platform">平台设置</el-menu-item>
        <el-menu-item index="/profile">个人资料</el-menu-item>
        <el-menu-item index="/help">使用教程</el-menu-item>
      </el-menu>
      <div class="ver" title="后续对接数字刻栈 LicenseOS 授权更新">v{{ APP_VERSION }}</div>
    </el-aside>
    <el-container>
      <el-header class="header">
        <el-select :model-value="auth.activeTenantId" style="width: 260px" @change="changeTenant">
          <el-option
            v-for="m in auth.user?.memberships ?? []"
            :key="m.tenantId"
            :label="`${m.tenantName}（${m.role}）`"
            :value="m.tenantId"
          />
        </el-select>
        <div class="header-right">
          <a class="home-btn" href="/" target="_blank" rel="noopener">回到首页</a>
          <ThemeSwitcher />
          <el-dropdown @command="logout">
            <span class="user">{{ auth.user?.name || auth.user?.email }}</span>
            <template #dropdown><el-dropdown-menu><el-dropdown-item>退出登录</el-dropdown-item></el-dropdown-menu></template>
          </el-dropdown>
        </div>
      </el-header>
      <el-main><router-view /></el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.layout { min-height: 100vh; }
.aside { background: var(--sb-sidebar-bg); display: flex; flex-direction: column; }
.logo { height: 48px; display: grid; place-items: center; color: var(--sb-sidebar-logo); font-weight: 700; letter-spacing: .5px; font-family: var(--sb-font-display); font-size: 15px; }
.menu { flex: 1; overflow-y: auto; }
.ver { padding: 8px 0; text-align: center; font-size: 11px; color: var(--sb-sidebar-ink); opacity: .65; font-family: var(--sb-font-mono); }
.header { display: flex; align-items: center; justify-content: space-between; background: var(--sb-surface); border-bottom: 1px solid var(--sb-hairline); }
.header-right { display: flex; align-items: center; gap: 12px; }
.home-btn {
  font-size: 13px; color: var(--sb-body); text-decoration: none; padding: 5px 12px;
  border: 1px solid var(--sb-hairline); border-radius: var(--sb-radius-btn); background: var(--sb-surface);
}
.home-btn:hover { color: var(--sb-accent); border-color: var(--sb-accent); }
.user { cursor: pointer; display: inline-flex; gap: 6px; align-items: center; color: var(--sb-ink); }
/* 菜单配色走主题变量，换肤时侧栏同步变色；紧凑行高 */
.aside :deep(.el-menu) { background: transparent; border-right: none; }
.aside :deep(.el-menu-item) { color: var(--sb-sidebar-ink); background: transparent; height: 44px; line-height: 44px; font-size: 14px; }
/* 当前页菜单常亮：鼠标移开后仍能看到自己在哪一页 */
.aside :deep(.el-menu-item.is-active) {
  background: var(--sb-sidebar-active) !important;
  color: var(--sb-sidebar-active-ink) !important;
  font-weight: 600;
  box-shadow: inset 3px 0 0 var(--sb-accent);
}
.aside :deep(.el-menu-item:hover) { background: var(--sb-sidebar-hover) !important; }
.layout :deep(.el-main) { background: var(--sb-canvas); }
</style>
