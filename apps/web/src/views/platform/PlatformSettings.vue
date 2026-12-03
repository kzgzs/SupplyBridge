<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { http } from '../../api/http';

const settings = reactive({ registrationEnabled: false, seoTitle: '', seoKeywords: '', seoDescription: '' });
const savingSettings = ref(false);
const tenants = ref<Array<{ id: string; name: string; status: string; createdAt: string; memberCount: number; adminEmails: string[] }>>([]);
const creating = ref(false);
const clearing = ref(false);
const newTenant = reactive({ tenantName: '', adminEmail: '', adminPassword: '', adminName: '' });

async function loadSettings() {
  const { data } = await http.get('/platform/settings');
  settings.registrationEnabled = data.registrationEnabled;
  settings.seoTitle = data.seoTitle ?? '';
  settings.seoKeywords = data.seoKeywords ?? '';
  settings.seoDescription = data.seoDescription ?? '';
}

async function loadTenants() {
  const { data } = await http.get('/platform/tenants');
  tenants.value = data;
}

onMounted(async () => {
  await Promise.all([loadSettings(), loadTenants()]);
});

async function saveRegistration() {
  try {
    await http.put('/platform/settings', { registrationEnabled: settings.registrationEnabled });
    ElMessage.success(settings.registrationEnabled ? '已开放自助注册' : '已关闭注册，登录需验证码，新租户由超管创建');
  } catch (e) {
    settings.registrationEnabled = !settings.registrationEnabled;
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

async function saveSettings() {
  savingSettings.value = true;
  try {
    await http.put('/platform/settings', {
      registrationEnabled: settings.registrationEnabled,
      seoTitle: settings.seoTitle || null,
      seoKeywords: settings.seoKeywords || null,
      seoDescription: settings.seoDescription || null,
    });
    ElMessage.success('平台设置已保存，登录页刷新后生效');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    savingSettings.value = false;
  }
}

async function createTenant() {
  if (!newTenant.tenantName || !newTenant.adminEmail || newTenant.adminPassword.length < 10) {
    ElMessage.warning('请填写租户名称、管理员邮箱，密码至少 10 位');
    return;
  }
  creating.value = true;
  try {
    const { data } = await http.post('/platform/tenants', {
      tenantName: newTenant.tenantName,
      adminEmail: newTenant.adminEmail,
      adminPassword: newTenant.adminPassword,
      adminName: newTenant.adminName || undefined,
    });
    ElMessage.success(`租户「${data.tenant.name}」已创建，管理员 ${data.admin.email} 可直接登录`);
    newTenant.tenantName = '';
    newTenant.adminEmail = '';
    newTenant.adminPassword = '';
    newTenant.adminName = '';
    await loadTenants();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    creating.value = false;
  }
}

async function clearCache() {
  try {
    await ElMessageBox.confirm(
      '清空服务端应用缓存（不影响登录状态、队列任务与业务数据）。浏览器端缓存请在页面上按 Ctrl+F5 强制刷新。',
      '一键清空缓存',
      { confirmButtonText: '清空', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  clearing.value = true;
  try {
    const { data } = await http.post('/platform/clear-cache');
    ElMessage.success(`服务端缓存已清空（${data.deleted} 项）`);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    clearing.value = false;
  }
}
</script>

<template>
  <div class="platform-page">
    <el-card class="block">
      <template #header>注册与安全</template>
      <el-form label-width="120px">
        <el-form-item label="开放自助注册">
          <el-switch v-model="settings.registrationEnabled" @change="saveRegistration" />
          <span class="tip">
            {{ settings.registrationEnabled
              ? '登录页显示「登录 / 注册租户」两个入口，任何人可自助开户。'
              : '登录页仅一个登录表单（超管与租户共用）+ 图形验证码；新租户只能由超管在下方创建，防滥注册。' }}
          </span>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card class="block">
      <template #header>创建租户（注册关闭时的开户通道）</template>
      <el-form label-width="120px" class="create-form">
        <el-form-item label="租户名称" required>
          <el-input v-model="newTenant.tenantName" placeholder="例如：某某电商工作室" />
        </el-form-item>
        <el-form-item label="管理员邮箱" required>
          <el-input v-model="newTenant.adminEmail" placeholder="租户管理员登录邮箱" />
        </el-form-item>
        <el-form-item label="初始密码" required>
          <el-input v-model="newTenant.adminPassword" type="password" show-password placeholder="至少 10 位，告知租户后建议自行修改" />
        </el-form-item>
        <el-form-item label="管理员姓名">
          <el-input v-model="newTenant.adminName" placeholder="选填" />
        </el-form-item>
        <el-button type="primary" :loading="creating" @click="createTenant">创建租户</el-button>
      </el-form>
      <el-table :data="tenants" size="small" class="tenant-table">
        <el-table-column prop="name" label="租户" min-width="140" />
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column label="管理员邮箱" min-width="200">
          <template #default="{ row }">{{ row.adminEmails.join('、') || '—' }}</template>
        </el-table-column>
        <el-table-column prop="memberCount" label="成员数" width="80" />
        <el-table-column label="创建时间" width="170">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card class="block">
      <template #header>SEO 增强（站点标题 / 关键词 / 描述）</template>
      <el-form label-width="120px">
        <el-form-item label="站点标题">
          <el-input v-model="settings.seoTitle" placeholder="例如：SupplyBridge 供应链自动推单平台" maxlength="120" show-word-limit />
        </el-form-item>
        <el-form-item label="关键词">
          <el-input v-model="settings.seoKeywords" placeholder="逗号分隔，例如：供应链,自动推单,1688,WooCommerce" maxlength="255" show-word-limit />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="settings.seoDescription" type="textarea" :rows="3" placeholder="一句话介绍站点，显示在搜索结果摘要中" maxlength="500" show-word-limit />
        </el-form-item>
      </el-form>
      <el-button type="primary" :loading="savingSettings" @click="saveSettings">保存设置</el-button>
    </el-card>

    <el-card class="block">
      <template #header>缓存维护</template>
      <p class="tip">清空服务端应用缓存（Redis 缓存命名空间），不影响登录状态、限流、队列任务与业务数据。</p>
      <el-button type="warning" :loading="clearing" @click="clearCache">一键清空缓存</el-button>
    </el-card>
  </div>
</template>

<style scoped>
.platform-page { display: grid; gap: 16px; }
.block { width: 100%; }
.tip { margin-left: 12px; color: #909399; font-size: 12px; }
.create-form { max-width: 560px; }
.tenant-table { margin-top: 16px; }
</style>