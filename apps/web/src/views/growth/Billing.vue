<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';
import { useAuthStore } from '../../stores/auth';
import HelpTip from '../../components/HelpTip.vue';

const auth = useAuthStore();
const plans = ref<Array<Record<string, unknown>>>([]);
const sub = ref<Record<string, unknown> | null>(null);
const isPlatform = () => auth.activeMembership?.role === 'PLATFORM_ADMIN';
const assign = ref({ tenantId: '', planCode: 'BASIC', periodDays: 30 });
const isvCfg = ref<Record<string, unknown> | null>(null);
const isvForm = ref({ mode: 'SELF_USE', enabled: false, appKey: '', appSecret: '', serviceMarketUrl: '', authorizeUrl: '' });
const guide = ref<Record<string, unknown> | null>(null);

async function loadIsv() {
  if (!isPlatform()) return;
  isvCfg.value = await growthApi.isvConfig();
  isvForm.value = { mode: (isvCfg.value?.mode as string) ?? 'SELF_USE', enabled: Boolean(isvCfg.value?.enabled), appKey: (isvCfg.value?.appKey as string) ?? '', appSecret: '', serviceMarketUrl: (isvCfg.value?.serviceMarketUrl as string) ?? '', authorizeUrl: (isvCfg.value?.authorizeUrl as string) ?? '' };
}
async function saveIsv() {
  const dto: Record<string, unknown> = { mode: isvForm.value.mode, enabled: isvForm.value.enabled, appKey: isvForm.value.appKey, serviceMarketUrl: isvForm.value.serviceMarketUrl, authorizeUrl: isvForm.value.authorizeUrl };
  if (isvForm.value.appSecret) dto.appSecret = isvForm.value.appSecret;
  await growthApi.setIsvConfig(dto); ElMessage.success('ISV 配置已保存'); await loadIsv();
}
async function loadGuide() { guide.value = await growthApi.isvGuide(); }

async function load() {
  plans.value = await growthApi.plans();
  sub.value = await growthApi.subscription();
}
async function renew() {
  await growthApi.renew(30); ElMessage.success('续费成功'); await load();
}
async function doAssign() {
  await growthApi.assignPlan(assign.value); ElMessage.success('已指派套餐'); await load();
}
onMounted(async () => { await load(); await loadIsv(); await loadGuide(); });
</script>

<template>
  <div>
    <HelpTip title="自用模式说明：保持 SELF_USE，无需服务市场上架" anchor="overview">
      <p>本项目跑在你自己的服务器：站长用自己的 1688 账号，平台只做管道。下方 ISV 卡片<b>保持 SELF_USE 即可</b>，
      不需要申请 1688 服务市场入驻/ISV 资质。1688 API 走「自用入驻 + 解决方案订购」（见「商城与连接」页教程）。</p>
      <p>向站长收服务费：先在「支付收款」页配沙箱验证 0.01 元测试单 → PAID → 自动续费，再换真实商户凭据。</p>
    </HelpTip>
    <el-card header="我的订阅">
      <template v-if="sub">
        <p>套餐：{{ (sub.plan as Record<string, unknown>)?.name }} ｜ 状态：{{ sub.status }} ｜ 到期：{{ sub.currentPeriodEnd }}</p>
        <p>商城上限：{{ (sub.plan as Record<string, unknown>)?.maxStores }} ｜ 周期单量上限：{{ (sub.plan as Record<string, unknown>)?.maxMonthlyOrders }}</p>
        <el-button type="primary" @click="renew">续费30天</el-button>
      </template>
      <el-empty v-else description="当前租户未计量（历史租户）或由超管指派套餐" />
    </el-card>
    <el-card header="套餐列表" class="mt">
      <el-table :data="plans" size="small">
        <el-table-column prop="code" label="代码" width="100" />
        <el-table-column prop="name" label="名称" />
        <el-table-column prop="maxStores" label="商城上限" width="90" />
        <el-table-column prop="maxMonthlyOrders" label="周期单量" width="90" />
        <el-table-column prop="priceMonthly" label="月费" width="90" />
      </el-table>
    </el-card>
    <el-card v-if="isPlatform()" header="超管：为租户指派套餐" class="mt">
      <el-form inline>
        <el-form-item label="租户ID"><el-input v-model="assign.tenantId" style="width: 280px" /></el-form-item>
        <el-form-item label="套餐"><el-input v-model="assign.planCode" style="width: 100px" /></el-form-item>
        <el-form-item label="天数"><el-input-number v-model="assign.periodDays" :min="1" /></el-form-item>
        <el-form-item><el-button type="primary" @click="doAssign">指派</el-button></el-form-item>
      </el-form>
    </el-card>
    <el-card v-if="isPlatform()" header="1688 ISV 第三方服务商模式（对标微信第三方平台，备用）" class="mt">
      <el-form inline>
        <el-form-item label="模式">
          <el-select v-model="isvForm.mode" style="width: 130px">
            <el-option label="自用 SELF_USE" value="SELF_USE" />
            <el-option label="第三方 ISV" value="ISV" />
          </el-select>
        </el-form-item>
        <el-form-item label="开启"><el-switch v-model="isvForm.enabled" /></el-form-item>
        <el-form-item label="平台AppKey"><el-input v-model="isvForm.appKey" style="width: 160px" /></el-form-item>
        <el-form-item label="AppSecret(留空沿用)"><el-input v-model="isvForm.appSecret" type="password" style="width: 160px" /></el-form-item>
        <el-form-item label="服务市场URL"><el-input v-model="isvForm.serviceMarketUrl" style="width: 220px" /></el-form-item>
        <el-form-item><el-button type="primary" @click="saveIsv">保存</el-button></el-form-item>
      </el-form>
      <p class="hint">开启后站长只需在 1688 服务市场订购本服务并一键授权，无需手动复制 AppKey/Secret；关闭则回退自用凭据手动填写。需企业主体入驻 1688 服务市场/开放平台解决方案并通过审核。</p>
    </el-card>
    <el-card header="站长授权指引" class="mt">
      <template v-if="guide">
        <p>模式：{{ guide.mode }} ｜ 需手动填写：{{ guide.manualFillRequired ? '是' : '否' }}</p>
        <ol><li v-for="(s, i) in (guide.steps as string[])" :key="i">{{ s }}</li></ol>
        <p v-if="guide.authorizeUrl">一键授权：{{ guide.authorizeUrl }}</p>
      </template>
    </el-card>
  </div>
</template>

<style scoped>.mt { margin-top: 12px; } .hint { color: #6b7280; font-size: 12px; }</style>