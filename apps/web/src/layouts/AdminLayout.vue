<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';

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
    <el-aside width="232px" class="aside">
      <div class="logo">SupplyBridge</div>
      <el-menu :default-active="activeMenu" router background-color="#102a5c" text-color="#d7e3ff" active-text-color="#ffffff">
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
        <el-dropdown @command="logout">
          <span class="user">{{ auth.user?.name || auth.user?.email }}</span>
          <template #dropdown><el-dropdown-menu><el-dropdown-item>退出登录</el-dropdown-item></el-dropdown-menu></template>
        </el-dropdown>
      </el-header>
      <el-main><router-view /></el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.layout { min-height: 100vh; }
.aside { background: #102a5c; }
.logo { height: 56px; display: grid; place-items: center; color: white; font-weight: 700; letter-spacing: .5px; }
.header { display: flex; align-items: center; justify-content: space-between; background: #fff; border-bottom: 1px solid #e5e7eb; }
.user { cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
/* 当前页菜单常亮：鼠标移开后仍能看到自己在哪一页 */
.aside :deep(.el-menu-item.is-active) {
  background: #2563eb !important;
  color: #fff !important;
  font-weight: 600;
  box-shadow: inset 3px 0 0 #7dd3fc;
}
.aside :deep(.el-menu-item:hover) { background: #1e3a8a !important; }
</style>
