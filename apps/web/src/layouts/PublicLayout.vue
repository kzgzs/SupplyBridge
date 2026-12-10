<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted, provide, ref } from 'vue';
import { useRouter } from 'vue-router';
import { http } from '../api/http';
import { useAuthStore } from '../stores/auth';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';

interface PublicSite {
  siteTitle: string;
  siteDescription: string;
  registrationEnabled: boolean;
  pages: { id: string; slug: string; title: string; navLabel: string; navOrder: number; kind: string; parentId: string | null }[];
  plans: {
    code: string; name: string; priceMonthly: number; currency: string;
    maxStores: number; maxMonthlyOrders: number; features: string[];
  }[];
}

const auth = useAuthStore();
const router = useRouter();
const site = ref<PublicSite>({
  siteTitle: 'SupplyBridge',
  siteDescription: '',
  registrationEnabled: false,
  pages: [],
  plans: [],
});
const loaded = ref(false);

provide('publicSite', site);

const topNav = computed(() => site.value.pages.filter((p) => !p.parentId));
function navChildren(id: string) {
  return site.value.pages.filter((p) => p.parentId === id);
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
        <router-link to="/" class="nav-link">首页</router-link>
        <template v-for="p in topNav" :key="p.slug">
          <el-dropdown v-if="navChildren(p.id).length" trigger="hover">
            <router-link :to="`/page/${p.slug}`" class="nav-link">{{ p.navLabel }} ▾</router-link>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="c in navChildren(p.id)" :key="c.slug">
                  <router-link :to="`/page/${c.slug}`" class="sub-link">{{ c.navLabel }}</router-link>
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <router-link v-else :to="`/page/${p.slug}`" class="nav-link">{{ p.navLabel }}</router-link>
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
      <span>© {{ new Date().getFullYear() }} {{ site.siteTitle }}</span>
      <span class="foot-sep">·</span>
      <a href="https://www.djkz.top" target="_blank" rel="noopener">开发者 www.djkz.top</a>
      <span class="foot-sep">·</span>
      <router-link to="/login">管理员入口</router-link>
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
.nav-link { color: var(--sb-body); text-decoration: none; font-size: 14px; padding: 6px 12px; border-radius: 999px; white-space: nowrap; }
.nav-link:hover { background: var(--sb-surface-soft); color: var(--sb-ink); }
.nav-link.router-link-active { color: var(--sb-accent); font-weight: 600; }
.sub-link { color: var(--sb-body); text-decoration: none; display: block; }
.sub-link:hover { color: var(--sb-accent); }
.pub-right { display: flex; align-items: center; gap: 8px; }
.pub-user { font-size: 14px; color: var(--sb-ink); font-weight: 500; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pub-main { flex: 1; }
.pub-footer {
  display: flex; gap: 8px; align-items: center; justify-content: center; flex-wrap: wrap;
  padding: 28px 16px; font-size: 13px; color: var(--sb-muted);
  border-top: 1px solid var(--sb-hairline); background: var(--sb-surface);
}
.pub-footer a { color: var(--sb-muted); text-decoration: none; }
.pub-footer a:hover { color: var(--sb-accent); }
.foot-sep { opacity: 0.6; }
</style>