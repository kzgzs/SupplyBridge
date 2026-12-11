<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { growthApi } from '../../api/growth';
import { useAuthStore } from '../../stores/auth';
import { useLegalPages } from '../../composables/useLegalPages';
import HelpTip from '../../components/HelpTip.vue';
import WeChatPayQr from '../../components/WeChatPayQr.vue';

const auth = useAuthStore();
const { legalPages, hasLegal } = useLegalPages();
const agreementAccepted = ref(false);
const plans = ref<Array<Record<string, unknown>>>([]);
const sub = ref<Record<string, unknown> | null>(null);
const isPlatform = () => auth.activeMembership?.role === 'PLATFORM_ADMIN';
const assign = ref({ tenantId: '', planCode: 'BASIC', periodDays: 30 });
const isvCfg = ref<Record<string, unknown> | null>(null);
const isvForm = ref({ mode: 'SELF_USE', enabled: false, appKey: '', appSecret: '', serviceMarketUrl: '', authorizeUrl: '' });
const guide = ref<Record<string, unknown> | null>(null);

// 自助购买
interface ProviderRow { provider: string; label: string; live: boolean; chargeSupported: boolean; sandbox: boolean }
const providers = ref<ProviderRow[]>([]);
const buy = ref({ planCode: 'BASIC', provider: '' });
const buying = ref(false);
const buyResult = ref<{ outTradeNo: string | null; payUrl?: string; sandbox?: boolean; free?: boolean; message?: string } | null>(null);
const confirming = ref(false);

async function loadIsv() {
  if (!isPlatform()) return;
  isvCfg.value = await growthApi.isvConfig();
  isvForm.value = { mode: (isvCfg.value?.mode as string) ?? 'SELF_USE', enabled: Boolean(isvCfg.value?.enabled), appKey: (isvCfg.value?.appKey as string) ?? '', appSecret: '', serviceMarketUrl: (isvCfg.value?.serviceMarketUrl as string) ?? '', authorizeUrl: (isvCfg.value?.authorizeUrl as string) ?? '' };
}
async function saveIsv() {
  const dto: Record<string, unknown> = { mode: isvForm.value.mode, enabled: isvForm.value.enabled, appKey: isvForm.value.appKey, serviceMarketUrl: isvForm.value.serviceMarketUrl, authorizeUrl: isvForm.value.authorizeUrl };
  if (isvForm.value.appSecret) dto.appSecret = isvForm.value.appSecret;
  try {
    await growthApi.setIsvConfig(dto); ElMessage.success('ISV 配置已保存'); await loadIsv();
  } catch (e) { ElMessage.error(e instanceof Error ? e.message : String(e)); }
}
async function loadGuide() { guide.value = await growthApi.isvGuide(); }

async function load() {
  plans.value = await growthApi.plans();
  sub.value = await growthApi.subscription();
  const r = await growthApi.paymentProviders();
  providers.value = (r.providers ?? []).filter((p: ProviderRow) => p.chargeSupported);
  if (!buy.value.provider && providers.value.length) buy.value.provider = providers.value[0].provider;
}
async function renew() {
  try {
    await growthApi.renew(30); ElMessage.success('续费成功'); await load();
  } catch (e) { ElMessage.error(e instanceof Error ? e.message : String(e)); }
}
async function doAssign() {
  try {
    await growthApi.assignPlan(assign.value); ElMessage.success('已指派套餐'); await load();
  } catch (e) { ElMessage.error(e instanceof Error ? e.message : String(e)); }
}

// 超管专属：套餐增删改
const planDialog = reactive({
  visible: false, editing: false, saving: false, origCode: '',
  code: '', name: '', maxStores: 1, maxMonthlyOrders: 100, priceMonthly: 0, currency: 'CNY', features: '', isActive: true,
});
function openPlanCreate() {
  Object.assign(planDialog, { visible: true, editing: false, origCode: '', code: '', name: '', maxStores: 1, maxMonthlyOrders: 100, priceMonthly: 0, currency: 'CNY', features: '', isActive: true });
}
function openPlanEdit(p: Record<string, unknown>) {
  Object.assign(planDialog, {
    visible: true, editing: true, origCode: String(p.code), code: p.code, name: p.name, maxStores: p.maxStores, maxMonthlyOrders: p.maxMonthlyOrders,
    priceMonthly: Number(p.priceMonthly), currency: p.currency, features: ((p.features as string[]) ?? []).join(','), isActive: p.isActive !== false,
  });
}
async function savePlan() {
  if (!planDialog.code.trim() || !planDialog.name.trim()) { ElMessage.warning('套餐代码与名称必填'); return; }
  planDialog.saving = true;
  try {
    const dto = {
      code: planDialog.code.trim(), name: planDialog.name.trim(), maxStores: Number(planDialog.maxStores), maxMonthlyOrders: Number(planDialog.maxMonthlyOrders),
      priceMonthly: Number(planDialog.priceMonthly), currency: planDialog.currency, isActive: planDialog.isActive,
      features: planDialog.features.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
    };
    if (planDialog.editing) await growthApi.updatePlan(planDialog.origCode, dto);
    else await growthApi.createPlan(dto);
    ElMessage.success('套餐已保存'); planDialog.visible = false; await load();
  } catch (e) { ElMessage.error(e instanceof Error ? e.message : String(e)); }
  finally { planDialog.saving = false; }
}
async function removePlan(p: Record<string, unknown>) {
  try {
    await ElMessageBox.confirm(`删除套餐「${p.name}」？有租户在用时系统会拒绝删除。`, '删除套餐', { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' });
  } catch { return; }
  try { await growthApi.deletePlan(String(p.code)); ElMessage.success('套餐已删除'); await load(); }
  catch (e) { ElMessage.error(e instanceof Error ? e.message : String(e)); }
}

async function purchase() {
  if (!buy.value.provider) {
    ElMessage.warning('没有可用支付渠道，请联系平台超管在「支付收款→网关配置」里配置');
    return;
  }
  if (hasLegal.value && !agreementAccepted.value) {
    ElMessage.warning('付款前请先勾选并阅读《用户协议》《隐私政策》');
    return;
  }
  buying.value = true;
  try {
    const r = await growthApi.purchasePlan({ planCode: buy.value.planCode, provider: buy.value.provider });
    buyResult.value = r;
    if (r.free) {
      ElMessage.success(r.message ?? '已开通');
      await load();
    } else if (r.sandbox) {
      ElMessage.success('沙箱订单已创建，点下方「模拟支付成功」即可演示开通');
    } else {
      ElMessage.success('支付已创建，成功后自动开通');
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    buying.value = false;
  }
}

async function confirmSandbox() {
  if (!buyResult.value?.outTradeNo) return;
  confirming.value = true;
  try {
    await growthApi.sandboxConfirm(buyResult.value.outTradeNo);
    ElMessage.success('模拟支付成功，套餐已自动开通');
    buyResult.value = null;
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    confirming.value = false;
  }
}

onMounted(async () => { await load(); await loadIsv(); await loadGuide(); });
</script>

<template>
  <div>
    <HelpTip title="订阅计费怎么用（大白话）" anchor="overview">
      <p>租户：在下方「自助开通 / 续费」选套餐、选支付方式，付款成功后系统自动开通，不用找超管。</p>
      <p>超管：可在「支付收款→网关配置」配真实商户凭据；也可在「平台设置→租户管理」手动给租户加减服务期限。</p>
      <p>1688 对接保持 SELF_USE 自用模式即可，不需要服务市场入驻；ISV 第三方模式是以后开公司对外卖服务时的备用开关。</p>
    </HelpTip>

    <el-card header="我的订阅">
      <template v-if="sub">
        <p>套餐：{{ (sub.plan as Record<string, unknown>)?.name }} ｜ 状态：{{ sub.status }} ｜ 到期：{{ sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd as string).toLocaleString() : '—' }}</p>
        <p>商城上限：{{ (sub.plan as Record<string, unknown>)?.maxStores }} ｜ 周期单量上限：{{ (sub.plan as Record<string, unknown>)?.maxMonthlyOrders }}</p>
      </template>
      <el-empty v-else description="当前租户未计量（历史租户）或由超管指派套餐" />
    </el-card>

    <el-card header="自助开通 / 续费（付款成功自动到账）" class="mt">
      <el-form inline>
        <el-form-item label="选套餐">
          <el-select v-model="buy.planCode" style="width: 220px">
            <el-option v-for="p in plans" :key="p.code as string" :label="`${p.name}（${p.priceMonthly} 元/月）`" :value="p.code as string" />
          </el-select>
        </el-form-item>
        <el-form-item label="支付方式">
          <el-select v-model="buy.provider" style="width: 200px" placeholder="选择支付渠道">
            <el-option v-for="p in providers" :key="p.provider" :label="p.label + (p.sandbox ? '（沙箱）' : '')" :value="p.provider" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="hasLegal">
          <el-checkbox v-model="agreementAccepted">
            我已阅读并同意
            <template v-for="(p, key) in legalPages" :key="key">
              <router-link v-if="p" :to="`/page/${p.slug}`" target="_blank" rel="noopener" class="legal-link">《{{ p.title }}》</router-link>
            </template>
          </el-checkbox>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="buying" @click="purchase">立即开通 / 续费 30 天</el-button>
        </el-form-item>
      </el-form>
      <template v-if="buyResult && !buyResult.free">
        <WeChatPayQr v-if="buyResult.payUrl?.startsWith('weixin://')" :text="buyResult.payUrl" />
        <el-alert v-else-if="buyResult.payUrl" type="info" :closable="false" title="支付链接" :description="buyResult.payUrl" />
        <el-button v-if="buyResult.sandbox" type="success" style="margin-top: 8px" :loading="confirming" @click="confirmSandbox">
          模拟支付成功（沙箱演示）
        </el-button>
      </template>
      <p v-if="!providers.length" class="hint">暂无可用支付渠道：请超管在「支付收款」页配置网关或开启沙箱。</p>
    </el-card>

    <el-card header="套餐列表" class="mt">
      <template #header>
        套餐列表
        <el-button v-if="isPlatform()" type="primary" size="small" style="margin-left: 12px" @click="openPlanCreate">添加套餐</el-button>
        <span v-if="isPlatform()" class="hint" style="margin-left: 8px">仅超管可添加 / 编辑 / 删除</span>
      </template>
      <el-table :data="plans" size="small">
        <el-table-column prop="code" label="代码" width="100" />
        <el-table-column prop="name" label="名称" />
        <el-table-column prop="maxStores" label="商城上限" width="90" />
        <el-table-column prop="maxMonthlyOrders" label="周期单量" width="90" />
        <el-table-column prop="priceMonthly" label="月费" width="90" />
        <el-table-column label="启用" width="70">
          <template #default="{ row }">{{ row.isActive === false ? '停用' : '启用' }}</template>
        </el-table-column>
        <el-table-column v-if="isPlatform()" label="操作" width="130">
          <template #default="{ row }">
            <el-button size="small" @click="openPlanEdit(row)">编辑</el-button>
            <el-button size="small" type="danger" @click="removePlan(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-dialog v-model="planDialog.visible" :title="planDialog.editing ? '编辑套餐' : '添加套餐'" width="560px">
      <el-form label-width="100px">
        <el-form-item label="代码" required>
          <el-input v-model="planDialog.code" placeholder="如 PRO（英文大写，可修改，不能与现有代码重复）" />
        </el-form-item>
        <el-form-item label="名称" required><el-input v-model="planDialog.name" placeholder="如 专业版" /></el-form-item>
        <el-form-item label="商城上限"><el-input-number v-model="planDialog.maxStores" :min="1" /></el-form-item>
        <el-form-item label="周期单量"><el-input-number v-model="planDialog.maxMonthlyOrders" :min="1" /></el-form-item>
        <el-form-item label="月费"><el-input-number v-model="planDialog.priceMonthly" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="币种"><el-input v-model="planDialog.currency" style="width: 100px" /></el-form-item>
        <el-form-item label="卖点"><el-input v-model="planDialog.features" placeholder="逗号分隔，如：利润报表,优先客服" /></el-form-item>
        <el-form-item label="启用"><el-switch v-model="planDialog.isActive" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="planDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="planDialog.saving" @click="savePlan">保存</el-button>
      </template>
    </el-dialog>

    <el-card v-if="isPlatform()" header="超管：为租户指派套餐" class="mt">
      <el-form inline>
        <el-form-item label="租户ID"><el-input v-model="assign.tenantId" style="width: 280px" /></el-form-item>
        <el-form-item label="套餐"><el-input v-model="assign.planCode" style="width: 100px" /></el-form-item>
        <el-form-item label="天数"><el-input-number v-model="assign.periodDays" :min="1" /></el-form-item>
        <el-form-item><el-button type="primary" @click="doAssign">指派</el-button></el-form-item>
      </el-form>
      <p class="hint">提示：日常调整服务期限更方便的入口在「平台设置→租户管理→期限」。</p>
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

<style scoped>.mt { margin-top: 12px; } .hint { color: #6b7280; font-size: 12px; } .legal-link { color: var(--el-color-primary); text-decoration: none; margin: 0 2px; } .legal-link:hover { text-decoration: underline; }</style>