<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { growthApi } from '../../api/growth';
import { useAuthStore } from '../../stores/auth';
import HelpTip from '../../components/HelpTip.vue';

const auth = useAuthStore();
const isPlatform = computed(() => auth.activeMembership?.role === 'PLATFORM_ADMIN');
const activeTab = ref('channels');

interface ProviderRow { provider: string; label: string; live: boolean; chargeSupported: boolean; sandbox: boolean }
const sandbox = ref(false);
const providers = ref<ProviderRow[]>([]);
const txs = ref<Array<Record<string, unknown>>>([]);
const form = ref({ provider: 'STRIPE', purpose: 'subscription', amount: 99, currency: 'CNY' });
const payUrl = ref('');
const lastOutTradeNo = ref('');
const charging = ref(false);
const confirming = ref(false);

// 超管：网关配置
interface AdminProvider {
  provider: string; label: string; enabled: boolean; live: boolean; chargeSupported: boolean; fromDb: boolean;
  fields: Array<{ key: string; label: string }>;
  config?: Record<string, string>;
}
const adminProviders = ref<AdminProvider[]>([]);
const adminSandbox = ref<boolean | null>(null);
const editing = ref<AdminProvider | null>(null);
const editForm = reactive<{ enabled: boolean; config: Record<string, string> }>({ enabled: true, config: {} });
const savingConfig = ref(false);

async function load() {
  const r = await growthApi.paymentProviders();
  sandbox.value = Boolean(r.sandbox);
  providers.value = r.providers ?? [];
  txs.value = await growthApi.transactions();
}

async function loadAdmin() {
  if (!isPlatform.value) return;
  const r = await growthApi.paymentAdminConfig();
  adminProviders.value = r.providers ?? [];
  adminSandbox.value = r.sandbox;
}

/** PEM/密钥类字段用多行文本框 */
function isPem(key: string) {
  return /pem|privateKey|publicKey|cert/i.test(key);
}
function openEdit(row: AdminProvider) {
  editing.value = row;
  editForm.enabled = row.enabled;
  editForm.config = {};
  for (const f of row.fields) editForm.config[f.key] = row.config?.[f.key] ?? '';
}

async function saveConfig() {
  if (!editing.value) return;
  savingConfig.value = true;
  try {
    const config: Record<string, string> = {};
    for (const [k, v] of Object.entries(editForm.config)) if (v.trim()) config[k] = v.trim();
    await growthApi.setPaymentConfig(editing.value.provider, { enabled: editForm.enabled, config });
    ElMessage.success('支付渠道配置已保存（凭据加密存储）');
    editing.value = null;
    await Promise.all([loadAdmin(), load()]);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    savingConfig.value = false;
  }
}

async function toggleSandbox(value: boolean) {
  try {
    const r = await growthApi.setPaymentSandbox(value);
    adminSandbox.value = r.sandbox;
    ElMessage.success(value ? '沙箱已开启：未配真实凭据的渠道可演示支付流程' : '沙箱已关闭：未配凭据的渠道将拒绝收款');
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

async function charge() {
  charging.value = true;
  try {
    const r = await growthApi.createCharge(form.value);
    payUrl.value = r.payUrl;
    lastOutTradeNo.value = r.outTradeNo;
    ElMessage.success(r.sandbox ? '沙箱订单已创建，可点「模拟支付成功」演示' : '支付已创建，请打开支付链接完成付款');
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    charging.value = false;
  }
}

async function sandboxConfirm() {
  if (!lastOutTradeNo.value) return;
  confirming.value = true;
  try {
    await growthApi.sandboxConfirm(lastOutTradeNo.value);
    ElMessage.success('模拟支付成功，订阅/续费已自动到账');
    payUrl.value = '';
    lastOutTradeNo.value = '';
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    confirming.value = false;
  }
}

async function refund(outTradeNo: string) {
  try {
    await growthApi.refund({ outTradeNo });
    ElMessage.success('已退款');
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

onMounted(async () => {
  await load();
  await loadAdmin();
  if (isPlatform.value) activeTab.value = 'gateway';
});
</script>

<template>
  <div>
    <HelpTip title="支付怎么配（大白话）" anchor="payments">
      <p>1. 超管在「网关配置」里填各渠道商户凭据（微信/支付宝/Stripe/PayPal/Payoneer），保存即生效，凭据加密存储。</p>
      <p>2. 没配凭据时：开着沙箱就能演示整个付款流程（点「模拟支付成功」）；关掉沙箱则拒绝收款，不会伪造成功。</p>
      <p>3. 租户在「订阅计费」页选套餐直接付款，付款成功后系统自动开通/续费，不用找超管手动开。</p>
      <p>4. 真实回调需要公网 HTTPS 域名；微信/支付宝的证书签名需商户凭据联调（系统会如实提示，不假装成功）。</p>
    </HelpTip>

    <el-tabs v-model="activeTab" type="border-card">
      <el-tab-pane v-if="isPlatform" label="网关配置（超管）" name="gateway">
        <el-card shadow="never">
          <template #header>
            沙箱总开关
            <el-switch :model-value="Boolean(adminSandbox)" style="margin-left: 12px" @change="(v: boolean) => toggleSandbox(v)" />
            <span class="hint">开=未配凭据的渠道可演示；关=未配凭据拒绝收款。已配真实凭据的渠道不受影响。</span>
          </template>
          <el-table :data="adminProviders" size="small">
            <el-table-column prop="label" label="渠道" min-width="180" />
            <el-table-column label="状态" width="110">
              <template #default="{ row }">
                <el-tag :type="row.enabled ? 'success' : 'info'" size="small">{{ row.enabled ? '启用' : '停用' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="真实凭据" width="110">
              <template #default="{ row }">
                <el-tag :type="row.live ? 'success' : 'warning'" size="small">{{ row.live ? '已配置' : '未配置' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="来源" width="110">
              <template #default="{ row }">{{ row.fromDb ? '后台配置' : '环境变量/未配' }}</template>
            </el-table-column>
            <el-table-column label="可结账" width="90">
              <template #default="{ row }">{{ row.chargeSupported ? '是' : '否（收款/提现）' }}</template>
            </el-table-column>
            <el-table-column label="操作" width="100">
              <template #default="{ row }">
                <el-button size="small" type="primary" @click="openEdit(row)">配置</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="支付渠道" name="channels">
        <el-card shadow="never">
          <template #header>
            可用渠道
            <el-tag v-if="sandbox" type="warning" size="small" style="margin-left: 8px">沙箱演示模式</el-tag>
          </template>
          <el-table :data="providers" size="small">
            <el-table-column prop="label" label="渠道" min-width="180" />
            <el-table-column label="真实凭据" width="100">
              <template #default="{ row }">{{ row.live ? '已配置' : '未配置' }}</template>
            </el-table-column>
            <el-table-column label="可结账" width="90">
              <template #default="{ row }">{{ row.chargeSupported ? '是' : '否' }}</template>
            </el-table-column>
            <el-table-column label="沙箱可用" width="100">
              <template #default="{ row }">{{ row.sandbox ? '是' : '—' }}</template>
            </el-table-column>
          </el-table>
        </el-card>
        <el-card shadow="never" class="mt" header="发起收款（平台服务费 / 站长自选金额）">
          <el-form inline>
            <el-form-item label="渠道">
              <el-select v-model="form.provider" style="width: 200px">
                <el-option v-for="p in providers.filter((x) => x.chargeSupported)" :key="p.provider" :label="p.label" :value="p.provider" />
              </el-select>
            </el-form-item>
            <el-form-item label="用途">
              <el-select v-model="form.purpose" style="width: 130px">
                <el-option label="订阅续费" value="subscription" />
                <el-option label="订单货款" value="order" />
                <el-option label="押金" value="deposit" />
              </el-select>
            </el-form-item>
            <el-form-item label="金额"><el-input-number v-model="form.amount" :min="0.01" :precision="2" /></el-form-item>
            <el-form-item label="币种"><el-input v-model="form.currency" style="width: 80px" /></el-form-item>
            <el-form-item><el-button type="primary" :loading="charging" @click="charge">创建支付</el-button></el-form-item>
          </el-form>
          <el-alert v-if="payUrl" type="info" :closable="false" title="支付链接" :description="payUrl" />
          <el-button v-if="payUrl.startsWith('sandbox://')" type="success" style="margin-top: 8px" :loading="confirming" @click="sandboxConfirm">
            模拟支付成功（沙箱演示）
          </el-button>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="交易记录" name="txs">
        <el-card shadow="never">
          <el-table :data="txs" size="small">
            <el-table-column prop="outTradeNo" label="商户单号" min-width="180" />
            <el-table-column prop="provider" label="渠道" width="110" />
            <el-table-column label="用途" width="100">
              <template #default="{ row }">{{ row.planCode ? `订阅 ${row.planCode}` : row.purpose }}</template>
            </el-table-column>
            <el-table-column prop="amount" label="金额" width="90" />
            <el-table-column prop="status" label="状态" width="90" />
            <el-table-column label="类型" width="80">
              <template #default="{ row }">{{ row.isLive ? '真实' : '沙箱' }}</template>
            </el-table-column>
            <el-table-column label="操作" width="90">
              <template #default="{ row }">
                <el-button v-if="row.status === 'PAID'" size="small" @click="refund(row.outTradeNo)">退款</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-tab-pane>
    </el-tabs>

    <el-dialog :model-value="editing !== null" :title="`配置 ${editing?.label ?? ''}`" width="560px" @closed="editing = null">
      <template v-if="editing">
        <el-form label-width="180px">
          <el-form-item label="启用该渠道">
            <el-switch v-model="editForm.enabled" />
          </el-form-item>
          <el-form-item v-for="f in editing.fields" :key="f.key" :label="f.label">
            <el-input v-if="isPem(f.key)" v-model="editForm.config[f.key]" type="textarea" :rows="4" placeholder="粘贴 PEM / 密钥内容，保存后回显" />
            <el-input v-else v-model="editForm.config[f.key]" type="password" show-password placeholder="已保存的值会回显（点眼睛查看），可直接修改；清空后保存=保留原值" />
          </el-form-item>
        </el-form>
        <p class="hint">凭据加密存储；重新打开会回显已保存的值（密钥点眼睛查看），清空后保存=保留原值。微信/支付宝真实扣款还需商户证书联调，沙箱可先演示流程。</p>
      </template>
      <template #footer>
        <el-button @click="editing = null">取消</el-button>
        <el-button type="primary" :loading="savingConfig" @click="saveConfig">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.mt { margin-top: 12px; }
.hint { color: #6b7280; font-size: 12px; margin-left: 8px; }
</style>