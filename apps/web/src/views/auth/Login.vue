<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '../../stores/auth';
import { usePlatformStore } from '../../stores/platform';
import { useLegalPages } from '../../composables/useLegalPages';
import { http } from '../../api/http';
import ThemeSwitcher from '../../components/ThemeSwitcher.vue';

const auth = useAuthStore();
const platform = usePlatformStore();
const { legalPages, hasLegal } = useLegalPages();
const router = useRouter();
const route = useRoute();
const loading = ref(false);
const mode = ref<'login' | 'register'>('login');
// null=设置加载中；true=开放注册（双 tab）；false=仅登录+图形验证码
const registrationEnabled = ref<boolean | null>(null);
const form = reactive({ email: '', password: '', tenantName: '', captchaCode: '' });
const captchaId = ref('');
const captchaImage = ref('');
const agreementAccepted = ref(false);

async function refreshCaptcha() {
  try {
    const { data } = await http.get('/auth/captcha');
    captchaId.value = data.captchaId;
    captchaImage.value = data.image;
    form.captchaCode = '';
  } catch {
    // 验证码加载失败不阻塞页面，提交时后端会兜底校验
  }
}

onMounted(async () => {
  try {
    const s = await platform.load();
    registrationEnabled.value = s.registrationEnabled;
    if (!s.registrationEnabled) await refreshCaptcha();
    if (route.query.register === '1' && s.registrationEnabled) mode.value = 'register';
  } catch {
    registrationEnabled.value = true; // 设置接口异常时退回旧行为，后端仍强制校验
  }
});

async function submit() {
  if (loading.value) return;
  loading.value = true;
  try {
    if (mode.value === 'login') {
      const captcha = registrationEnabled.value === false
        ? { captchaId: captchaId.value, captchaCode: form.captchaCode }
        : undefined;
      await auth.login(form.email, form.password, captcha);
    } else {
      if (hasLegal.value && !agreementAccepted.value) {
        ElMessage.warning('请先勾选并阅读《用户协议》《隐私政策》');
        return;
      }
      await auth.register(form.email, form.password, form.tenantName);
    }
    ElMessage.success('登录成功');
    await router.replace(String(route.query.redirect ?? '/dashboard'));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
    if (registrationEnabled.value === false) await refreshCaptcha();
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-top">
      <router-link to="/" class="home-link">← 官网首页</router-link>
      <ThemeSwitcher />
    </div>
    <el-card class="login-card">
      <div class="brand">
        <h2>SupplyBridge</h2>
        <p>供应链自动推单 SaaS</p>
      </div>
      <el-tabs v-if="registrationEnabled === true" v-model="mode" stretch>
        <el-tab-pane label="登录" name="login" />
        <el-tab-pane label="注册租户" name="register" />
      </el-tabs>
      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="邮箱">
          <el-input v-model="form.email" autocomplete="email" placeholder="name@company.com" @keyup.enter="submit" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="form.password" type="password" show-password autocomplete="current-password" @keyup.enter="submit" />
        </el-form-item>
        <el-form-item v-if="mode === 'register'" label="租户名称">
          <el-input v-model="form.tenantName" @keyup.enter="submit" />
        </el-form-item>
        <el-form-item v-if="mode === 'register' && hasLegal">
          <el-checkbox v-model="agreementAccepted">
            我已阅读并同意
            <template v-for="(p, key) in legalPages" :key="key">
              <router-link
                v-if="p"
                :to="`/page/${p.slug}`"
                target="_blank"
                rel="noopener"
                class="legal-link"
              >《{{ p.title }}》</router-link>
            </template>
          </el-checkbox>
        </el-form-item>
        <el-form-item v-if="registrationEnabled === false" label="验证码">
          <div class="captcha-row">
            <el-input v-model="form.captchaCode" maxlength="4" placeholder="字母数字混合，不区分大小写" @keyup.enter="submit" />
            <img
              v-if="captchaImage"
              :src="captchaImage"
              class="captcha-img"
              alt="点击刷新验证码"
              title="看不清？点击刷新"
              @click="refreshCaptcha"
            />
          </div>
        </el-form-item>
        <el-button type="primary" class="submit" :loading="loading" @click="submit">
          {{ mode === 'login' ? '登录' : '创建租户' }}
        </el-button>
        <p v-if="registrationEnabled === false" class="hint">
          平台未开放自助注册，账号由平台管理员开通后直接登录。
        </p>
      </el-form>
    </el-card>
  </div>
</template>

<style scoped>
.login-page { min-height: 100vh; display: grid; place-items: center; background: var(--sb-canvas); position: relative; }
.login-top { position: absolute; top: 16px; right: 20px; display: flex; gap: 12px; align-items: center; }
.home-link { font-size: 13px; color: var(--sb-muted); text-decoration: none; }
.home-link:hover { color: var(--sb-accent); }
.login-card { width: 420px; }
.brand { text-align: center; margin-bottom: 12px; }
.brand h2 { margin: 0; color: var(--sb-accent); }
.brand p { margin: 8px 0 0; color: var(--sb-muted); }
.submit { width: 100%; }
.captcha-row { display: flex; gap: 8px; width: 100%; align-items: center; }
.captcha-img { height: 40px; width: 120px; cursor: pointer; border-radius: 4px; border: 1px solid var(--sb-hairline); flex-shrink: 0; }
.hint { margin: 10px 0 0; font-size: 12px; color: var(--sb-muted); text-align: center; }
.legal-link { color: var(--sb-accent); text-decoration: none; margin: 0 2px; }
.legal-link:hover { text-decoration: underline; }
</style>