<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';

const profile = reactive({
  email: '', name: '', realName: '', wechatId: '', alipayAccount: '', phone: '',
  emailVerifiedAt: null as string | null, phoneVerifiedAt: null as string | null,
});
const saving = ref(false);
const sending = ref(false);
const verifying = ref(false);
const emailCode = ref('');
const offlineCode = ref('');
const cooldown = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

async function load() {
  const { data } = await http.get('/auth/profile');
  Object.assign(profile, {
    email: data.email,
    name: data.name ?? '',
    realName: data.realName ?? '',
    wechatId: data.wechatId ?? '',
    alipayAccount: data.alipayAccount ?? '',
    phone: data.phone ?? '',
    emailVerifiedAt: data.emailVerifiedAt,
    phoneVerifiedAt: data.phoneVerifiedAt,
  });
}

onMounted(load);

async function save() {
  saving.value = true;
  try {
    await http.put('/auth/profile', {
      name: profile.name || undefined,
      realName: profile.realName || undefined,
      wechatId: profile.wechatId || undefined,
      alipayAccount: profile.alipayAccount || undefined,
      phone: profile.phone || undefined,
    });
    ElMessage.success('资料已保存');
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    saving.value = false;
  }
}

function startCooldown() {
  cooldown.value = 60;
  timer = setInterval(() => {
    cooldown.value -= 1;
    if (cooldown.value <= 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  }, 1000);
}

async function sendCode() {
  sending.value = true;
  try {
    const { data } = await http.post('/auth/profile/email-code');
    if (data.delivered) {
      ElMessage.success('验证码已发送到邮箱，10 分钟内有效');
      offlineCode.value = '';
    } else {
      offlineCode.value = data.offlineCode;
    }
    startCooldown();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    sending.value = false;
  }
}

async function verify() {
  if (emailCode.value.length !== 6) {
    ElMessage.warning('请输入 6 位数字验证码');
    return;
  }
  verifying.value = true;
  try {
    await http.post('/auth/profile/email-verify', { code: emailCode.value });
    ElMessage.success('邮箱验证成功');
    emailCode.value = '';
    offlineCode.value = '';
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    verifying.value = false;
  }
}
</script>

<template>
  <div class="profile-page">
    <el-card class="block">
      <template #header>基本资料</template>
      <el-form label-width="120px" class="form">
        <el-form-item label="登录邮箱">
          <el-input :model-value="profile.email" disabled />
          <el-tag v-if="profile.emailVerifiedAt" type="success" class="tag">已验证</el-tag>
          <el-tag v-else type="warning" class="tag">未验证</el-tag>
        </el-form-item>
        <el-form-item label="昵称">
          <el-input v-model="profile.name" maxlength="80" />
        </el-form-item>
        <el-form-item label="真实姓名">
          <el-input v-model="profile.realName" maxlength="80" placeholder="用于合同、结算等正式场景" />
        </el-form-item>
        <el-form-item label="微信号">
          <el-input v-model="profile.wechatId" maxlength="80" placeholder="便于平台/供应商联系" />
        </el-form-item>
        <el-form-item label="支付宝账号">
          <el-input v-model="profile.alipayAccount" maxlength="120" placeholder="结算收款用，选填" />
        </el-form-item>
        <el-form-item label="手机号">
          <div class="row">
            <el-input v-model="profile.phone" maxlength="20" placeholder="选填" />
            <el-tooltip content="手机号短信验证为预留功能，暂未开放" placement="top">
              <el-button disabled>验证（预留）</el-button>
            </el-tooltip>
          </div>
        </el-form-item>
        <el-button type="primary" :loading="saving" @click="save">保存资料</el-button>
      </el-form>
    </el-card>

    <el-card class="block">
      <template #header>邮箱验证</template>
      <template v-if="profile.emailVerifiedAt">
        <el-alert type="success" :closable="false"
          :title="`邮箱已于 ${new Date(profile.emailVerifiedAt).toLocaleString()} 完成验证`" />
      </template>
      <template v-else>
        <p class="tip">向登录邮箱发送 6 位数字验证码，10 分钟内有效。服务器配置 SMTP 后真实发信；未配置时为离线模式，验证码直接显示在下方。</p>
        <div class="row verify-row">
          <el-button :loading="sending" :disabled="cooldown > 0" @click="sendCode">
            {{ cooldown > 0 ? `${cooldown}s 后可重发` : '发送验证码' }}
          </el-button>
          <el-input v-model="emailCode" maxlength="6" placeholder="6 位数字验证码" class="code-input" />
          <el-button type="primary" :loading="verifying" @click="verify">验证</el-button>
        </div>
        <el-alert v-if="offlineCode" type="info" :closable="false" class="offline"
          :title="`离线模式（未配置 SMTP）：本次验证码为 ${offlineCode}`" />
      </template>
    </el-card>
  </div>
</template>

<style scoped>
.profile-page { display: grid; gap: 16px; }
.block { width: 100%; }
.form { max-width: 560px; }
.tag { margin-left: 8px; }
.row { display: flex; gap: 8px; width: 100%; align-items: center; }
.verify-row { max-width: 560px; }
.code-input { width: 180px; }
.tip { color: #909399; font-size: 12px; margin: 0 0 12px; }
.offline { margin-top: 12px; max-width: 560px; }
</style>