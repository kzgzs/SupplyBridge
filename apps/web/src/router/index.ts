// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('../views/auth/Login.vue'), meta: { public: true } },
    {
      path: '/',
      component: () => import('../layouts/PublicLayout.vue'),
      meta: { public: true },
      children: [
        { path: '', name: 'home', component: () => import('../views/public/Home.vue') },
        { path: 'page/:slug', name: 'site-page', component: () => import('../views/public/SitePageView.vue') },
      ],
    },
    {
      path: '/',
      component: () => import('../layouts/AdminLayout.vue'),
      children: [
        { path: 'dashboard', name: 'dashboard', component: () => import('../views/dashboard/Dashboard.vue') },
        { path: 'orders', name: 'orders', component: () => import('../views/orders/Orders.vue') },
        { path: 'purchase-orders', name: 'purchase-orders', component: () => import('../views/procurement/PurchaseOrders.vue') },
        { path: 'members', name: 'members', component: () => import('../views/members/Members.vue') },
        { path: 'supplier-products', name: 'supplier-products', component: () => import('../views/supply/SupplierProducts.vue') },
        { path: 'inventory', name: 'inventory', component: () => import('../views/supply/Inventory.vue') },
        { path: 'mappings', name: 'mappings', component: () => import('../views/supply/Mappings.vue') },
        { path: 'integrations', name: 'integrations', component: () => import('../views/integrations/ConnectionStatus.vue') },
        { path: 'help', name: 'help', component: () => import('../views/help/Help.vue') },
        { path: 'reports', name: 'reports', component: () => import('../views/growth/Reports.vue') },
        { path: 'billing', name: 'billing', component: () => import('../views/growth/Billing.vue') },
        { path: 'payments', name: 'payments', component: () => import('../views/growth/Payments.vue') },
        { path: 'pricing', name: 'pricing', component: () => import('../views/growth/Pricing.vue') },
        { path: 'freight', name: 'freight', component: () => import('../views/growth/Freight.vue') },
        { path: 'notifications', name: 'notifications', component: () => import('../views/growth/Notifications.vue') },
        { path: 'logistics', name: 'logistics', component: () => import('../views/growth/Logistics.vue') },
        { path: 'insights', name: 'insights', component: () => import('../views/growth/Insights.vue') },
        { path: 'security', name: 'security', component: () => import('../views/growth/Security.vue') },
        { path: 'platform', name: 'platform', component: () => import('../views/platform/PlatformSettings.vue'), meta: { role: 'PLATFORM_ADMIN' } },
        { path: 'profile', name: 'profile', component: () => import('../views/profile/Profile.vue') },
      ],
    },
  ],
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (to.meta.public) return true;
  if (!auth.isLoggedIn) return { name: 'login', query: { redirect: to.fullPath } };
  if (!auth.user) {
    try {
      await auth.fetchMe();
    } catch {
      // 令牌过期且刷新失败等：回登录页，绝不让守卫异常导致白屏
      return { name: 'login', query: { redirect: to.fullPath } };
    }
  }
  if (to.meta.role && auth.activeMembership?.role !== to.meta.role) return { name: 'dashboard' };
  return true;
});

export default router;
