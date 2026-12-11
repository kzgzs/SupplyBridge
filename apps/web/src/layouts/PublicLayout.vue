<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted, provide, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { http } from '../api/http';
import { useAuthStore } from '../stores/auth';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';

interface PublicSite {
  siteTitle: string;
  siteDescription: string;
  registrationEnabled: boolean;
  pages: { id: string; slug: string; title: string; navLabel: string; navOrder: number; kind: string; parentId: string | null }[];
  legalPages: { PRIVACY_POLICY: { slug: string; title: string } | null; USER_AGREEMENT: { slug: string; title: string } | null };
  footerHtml: string;
  plans: {
    code: string; name: string; priceMonthly: number; currency: string;
    maxStores: number; maxMonthlyOrders: number; features: string[];
  }[];
}

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const site = ref<PublicSite>({
  siteTitle: 'SupplyBridge',
  siteDescription: '',
  registrationEnabled: false,
  pages: [],
  legalPages: { PRIVACY_POLICY: null, USER_AGREEMENT: null },
  plans: [],
  footerHtml: '',
});
const loaded = ref(false);

provide('publicSite', site);

const topNav = computed(() => site.value.pages.filter((p) => !p.parentId));
function navChildren(id: string) {
  return site.value.pages.filter((p) => p.parentId === id);
}
/** 菜单显示名：去掉括号补充说明，只留主名称 */
function navText(p: { navLabel: string; title: string }) {
  const t = (p.navLabel || p.title).replace(/[（(][^（）()]*[）)]/g, '').trim();
  return t || p.navLabel || p.title;
}
/** 高亮：父菜单在本页或任一子页时都亮；首页只在自己时亮 */
function navActive(p: { id: string; slug: string }) {
  if (route.path === `/page/${p.slug}`) return true;
  return navChildren(p.id).some((c) => route.path === `/page/${c.slug}`);
}

onMounted(async () => {
  try {
    const { data } = await http.get('/public/site');
    site.value = data;
    document.title = data.siteTitle;
  } catch {
    // 接口瞬断时保留兜底文案，不让官网白屏
  } finally {
    loaded.value = true;
  }
  if (auth.isLoggedIn && !auth.user) {
    try {
      await auth.fetchMe();
    } catch {
      // 令牌失效：按未登录展示
    }
  }
});

async function logout() {
  await auth.logout();
  router.push('/');
}
</script>

<template>
  <div class="public-shell">
    <header class="pub-header">
      <router-link to="/" class="brand">{{ site.siteTitle }}</router-link>
      <nav class="pub-nav">
        <router-link to="/" :class="['nav-link', { 'nav-active': route.path === '/' }]">首页</router-link>
        <template v-for="p in topNav" :key="p.slug">
          <el-dropdown v-if="navChildren(p.id).length" trigger="hover" popper-class="pub-nav-pop">
            <router-link :to="`/page/${p.slug}`" :class="['nav-link', { 'nav-active': navActive(p) }]">{{ navText(p) }}<span class="caret"></span></router-link>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="c in navChildren(p.id)" :key="c.slug">
                  <router-link :to="`/page/${c.slug}`" :class="['sub-link', { 'nav-active': route.path === `/page/${c.slug}` }]">{{ navText(c) }}</router-link>
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <router-link v-else :to="`/page/${p.slug}`" :class="['nav-link', { 'nav-active': navActive(p) }]">{{ navText(p) }}</router-link>
        </template>
      </nav>
      <div class="pub-right">
        <ThemeSwitcher />
        <template v-if="auth.isLoggedIn && auth.user">
          <span class="pub-user">{{ auth.user.name || auth.user.email }}</span>
          <el-button size="small" @click="router.push('/dashboard')">进入后台</el-button>
          <el-button size="small" type="danger" plain @click="logout">退出</el-button>
        </template>
        <template v-else>
          <el-button size="small" @click="router.push('/login')">登录</el-button>
          <el-button v-if="site.registrationEnabled" size="small" type="primary" @click="router.push('/login?register=1')">
            免费注册
          </el-button>
        </template>
      </div>
    </header>
    <main class="pub-main">
      <router-view v-if="loaded" />
    </main>
    <footer class="pub-footer">
      <div v-if="site.footerHtml" class="foot-custom" v-html="site.footerHtml"></div>
      <div class="foot-row">
      <span>© {{ new Date().getFullYear() }} {{ site.siteTitle }}</span>
      <span class="foot-sep">·</span>
      <a href="https://www.djkz.top" target="_blank" rel="noopener">开发者 www.djkz.top</a>
      <span class="foot-sep">·</span>
      <router-link to="/login">管理员入口</router-link>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.public-shell { min-height: 100vh; display: flex; flex-direction: column; background: var(--sb-canvas); }
.pub-header {
  display: flex; align-items: center; gap: 20px; padding: 0 24px; height: 64px;
  background: var(--sb-surface); border-bottom: 1px solid var(--sb-hairline);
  position: sticky; top: 0; z-index: 10;
}
.brand { font-family: var(--sb-font-display); font-weight: 600; font-size: 18px; color: var(--sb-ink); text-decoration: none; letter-spacing: var(--sb-head-tracking); }
.pub-nav { display: flex; gap: 4px; flex: 1; overflow-x: auto; }
.pub-nav { align-items: center; }
.pub-nav :deep(.el-dropdown), .pub-nav :deep(.el-tooltip__trigger) { display: inline-flex; align-items: center; }
.nav-link { display: inline-flex; align-items: center; color: var(--sb-body); text-decoration: none; font-size: 15px; padding: 6px 12px; white-space: nowrap; outline: none; }
.nav-link:hover { color: var(--sb-accent); }
.nav-active { color: var(--sb-accent); font-weight: 600; }
.sub-link { color: var(--sb-body); text-decoration: none; display: block; padding: 8px 18px; font-size: 14px; }
.sub-link:hover { color: var(--sb-accent); background: var(--sb-surface-soft); }
.caret { display: inline-block; width: 0; height: 0; margin-left: 6px; vertical-align: middle; border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 5px solid currentColor; opacity: .7; }
.pub-right { display: flex; align-items: center; gap: 8px; }
.pub-user { font-size: 14px; color: var(--sb-ink); font-weight: 500; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pub-main { flex: 1; }
.pub-footer {
  display: flex; flex-direction: column; gap: 10px; align-items: center; justify-content: center;
  padding: 28px 16px; font-size: 13px; color: var(--sb-muted);
  border-top: 1px solid var(--sb-hairline); background: var(--sb-surface);
}
.foot-row { display: flex; gap: 8px; align-items: center; justify-content: center; flex-wrap: wrap; }
.foot-custom { max-width: 960px; line-height: 1.8; text-align: center; }
.foot-custom :deep(a) { color: var(--sb-accent); }
.pub-footer a { color: var(--sb-muted); text-decoration: none; }
.pub-footer a:hover { color: var(--sb-accent); }
.foot-sep { opacity: 0.6; }
</style>

<style>
/* 下拉面板挂在 body 下，需全局样式 */
.pub-nav-pop { padding: 6px 0 !important; border-radius: 10px !important; border: 1px solid var(--sb-hairline) !important; box-shadow: 0 8px 24px rgb(0 0 0 / .12) !important; }
.pub-nav-pop .el-dropdown-menu__item { padding: 0; }
.pub-nav-pop .el-dropdown-menu__item:hover { background: transparent; }
</style>