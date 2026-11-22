<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const loading = ref(false);
const mode = ref<'login' | 'register'>('login');
const form = reactive({ email: '', password: '', tenantName: '' });

async function submit() {
  loading.value = true;
  try {
    if (mode.value === 'login') await auth.login(form.email, form.password);
    else await auth.register(form.email, form.password, form.tenantName);
    ElMessage.success('登录成功');
    await router.replace(String(route.query.redirect ?? '/dashboard'));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="login-page">
    <el-card class="login-card">
      <div class="brand">
        <h2>SupplyBridge</h2>
        <p>供应链自动推单 SaaS</p>
      </div>
      <el-tabs v-model="mode" stretch>
        <el-tab-pane label="登录" name="login" />
        <el-tab-pane label="注册租户" name="register" />
      </el-tabs>
      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="邮箱">
          <el-input v-model="form.email" autocomplete="email" placeholder="name@company.com" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="form.password" type="password" show-password autocomplete="current-password" />
        </el-form-item>
        <el-form-item v-if="mode === 'register'" label="租户名称">
          <el-input v-model="form.tenantName" />
        </el-form-item>
        <el-button type="primary" class="submit" :loading="loading" @click="submit">
          {{ mode === 'login' ? '登录' : '创建租户' }}
        </el-button>
      </el-form>
    </el-card>
  </div>
</template>

<style scoped>
.login-page { min-height: 100vh; display: grid; place-items: center; background: linear-gradient(135deg, #eef5ff, #f7fbff); }
.login-card { width: 420px; }
.brand { text-align: center; margin-bottom: 12px; }
.brand h2 { margin: 0; color: #174ea6; }
.brand p { margin: 8px 0 0; color: #667085; }
.submit { width: 100%; }
</style>
