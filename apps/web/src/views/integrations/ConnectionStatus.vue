<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<!-- REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build). -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { integrationsApi, type GateStatus, type IntegrationAccount } from '../../api/integrations';
import { growthApi } from '../../api/growth';
import { useAuthStore } from '../../stores/auth';
import AlibabaBindingManager from './AlibabaBindingManager.vue';
import CollectionTab from './CollectionTab.vue';
import StoreManagement from './StoreManagement.vue';
import HelpTip from '../../components/HelpTip.vue';
import {
  accountScopeLabel, accountStatusLabel, gateRowsFor, gateStateLabel, gateStateTagType,
  hasEncryptedCredentials, liveProcurementLabel,
} from './connection-status.display';

const auth = useAuthStore();
const canManageManual = computed(() => {
  const role = auth.activeMembership?.role;
  return role === 'MERCHANT_ADMIN' || role === 'PLATFORM_ADMIN';
});

const activeTab = ref('stores');

const loading = ref(false);
const loadError = ref('');
const gate = ref<GateStatus | null>(null);
const accounts = ref<IntegrationAccount[]>([]);
const leakDetected = ref(false);
const switchingId = ref<string | null>(null);

const leakedAccounts = computed(() => accounts.value.filter((a) => hasEncryptedCredentials(a)));
const safeAccounts = computed(() => accounts.value.filter((a) => !hasEncryptedCredentials(a)));
const gateRows = computed(() => (gate.value ? gateRowsFor(gate.value) : []));

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const [g, a] = await Promise.all([integrationsApi.gateStatus(), integrationsApi.listAccounts()]);
    gate.value = g.data;
    accounts.value = a.data;
    leakDetected.value = leakedAccounts.value.length > 0;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '连接状态加载失败';
  } finally {
    loading.value = false;
  }
}
async function onToggleShared(account: IntegrationAccount, shared: boolean) {
  switchingId.value = account.id;
  const previous = account.sharedAcrossStores;
  account.sharedAcrossStores = shared;
  try {
    await integrationsApi.updateSharedScope(account.id, shared);
    ElMessage.success(shared ? '已允许该账号跨商店共享' : '已关闭跨商店共享');
  } catch (err) {
    account.sharedAcrossStores = previous;
    ElMessage.error(err instanceof Error ? err.message : '共享开关更新失败');
  } finally {
    switchingId.value = null;
  }
}
onMounted(load);

// ── 自定义供应链渠道 ─────────────────────────────────
const custom = ref({ configured: false, name: '', baseUrl: '', hasToken: false, enabled: true });
const customForm = ref({ name: '', baseUrl: '', token: '', enabled: true });
const savingCustom = ref(false);
const testingCustom = ref(false);
const importingCustom = ref(false);

async function loadCustom() {
  try {
    const r = await growthApi.customChannelConfig();
    custom.value = { ...custom.value, ...r };
    customForm.value.name = r.name;
    customForm.value.baseUrl = r.baseUrl;
    customForm.value.enabled = r.enabled;
    customForm.value.token = '';
  } catch {
    // 配置不存在时保持默认
  }
}

async function saveCustom() {
  if (!customForm.value.name.trim() || !customForm.value.baseUrl.trim()) {
    ElMessage.warning('请填写渠道名称和网站地址');
    return;
  }
  savingCustom.value = true;
  try {
    const r = await growthApi.saveCustomChannel({
      name: customForm.value.name.trim(),
      baseUrl: customForm.value.baseUrl.trim(),
      enabled: customForm.value.enabled,
      ...(customForm.value.token.trim() ? { token: customForm.value.token.trim() } : {}),
    });
    custom.value = { ...custom.value, ...r };
    customForm.value.token = '';
    ElMessage.success('自定义渠道配置已保存');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    savingCustom.value = false;
  }
}

async function testCustom() {
  testingCustom.value = true;
  try {
    const r = await growthApi.testCustomChannel();
    if (r.ok) ElMessage.success('连接成功！对方网站接口正常');
    else ElMessage.error(`连接失败：${r.error}`);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    testingCustom.value = false;
  }
}

async function importCustom() {
  importingCustom.value = true;
  try {
    const r = await growthApi.importCustomProducts();
    ElMessage.success(`已导入 ${r.imported} 个供货商品，去「供货商品 / 商品映射」里和你的商城商品配对即可`);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    importingCustom.value = false;
  }
}

onMounted(loadCustom);

// ── 1688 手动凭据 + 真实采购开关 ─────────────────────
const manualDialogVisible = ref(false);
const savingManual = ref(false);
const verifyingId = ref<string | null>(null);
const manualForm = ref({ label: '', appKey: '', appSecret: '', accessToken: '', refreshToken: '' });
const verifyOfferId = ref<Record<string, string>>({});
const liveProcurement = ref<{ supplierId: string; liveProcurementEnabled: boolean; accountId: string | null; verifiedOfferId: string | null } | null>(null);
const liveSupplierId = ref('');
const liveOfferId = ref('');
const togglingLive = ref(false);
const suppliers = ref<{ id: string; name: string; code: string; status: string; defaultAccountId: string | null }[]>([]);

async function loadLiveProcurement() {
  try {
    const opts = await integrationsApi.getBindingOptions();
    suppliers.value = opts.data.suppliers;
  } catch {
    suppliers.value = [];
  }
}

function openManualDialog() {
  manualForm.value = { label: '', appKey: '', appSecret: '', accessToken: '', refreshToken: '' };
  manualDialogVisible.value = true;
}

async function saveManualAccount() {
  const f = manualForm.value;
  if (!f.label.trim() || !f.appKey.trim() || !f.appSecret.trim() || !f.accessToken.trim()) {
    ElMessage.warning('请填写账号名称、AppKey、AppSecret 和 accessToken');
    return;
  }
  savingManual.value = true;
  try {
    await integrationsApi.createManualAccount({
      label: f.label.trim(),
      appKey: f.appKey.trim(),
      appSecret: f.appSecret.trim(),
      accessToken: f.accessToken.trim(),
      ...(f.refreshToken.trim() ? { refreshToken: f.refreshToken.trim() } : {}),
    });
    ElMessage.success('1688 账号已保存（凭据加密入库，不回显）');
    manualDialogVisible.value = false;
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    savingManual.value = false;
  }
}

async function verifyAccount(account: IntegrationAccount) {
  const offerId = (verifyOfferId.value[account.id] ?? '').trim();
  if (!offerId || !/^\d{5,25}$/.test(offerId)) {
    ElMessage.warning('请填写要验证的 1688 商品 ID（纯数字）');
    return;
  }
  verifyingId.value = account.id;
  try {
    const r = await integrationsApi.verifyAccount(account.id, offerId);
    ElMessage.success(`验证通过：${r.data.title}`);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    verifyingId.value = null;
  }
}

async function loadLive() {
  if (!liveSupplierId.value) {
    liveProcurement.value = null;
    return;
  }
  try {
    const r = await integrationsApi.getLiveProcurement(liveSupplierId.value);
    liveProcurement.value = r.data;
  } catch {
    liveProcurement.value = null;
  }
}

async function toggleLive() {
  if (!liveSupplierId.value) {
    ElMessage.warning('请先选择供应商');
    return;
  }
  const enabled = !(liveProcurement.value?.liveProcurementEnabled ?? false);
  if (enabled) {
    if (!liveProcurement.value?.accountId) {
      ElMessage.warning('请先为该供应商配置默认 1688 账号（下方账号绑定管理）');
      return;
    }
    const offerId = liveOfferId.value.trim();
    if (!offerId || !/^\d{5,25}$/.test(offerId)) {
      ElMessage.warning('开启真实采购前需通过商品验证，请填写要验证的 1688 商品 ID（纯数字）');
      return;
    }
  }
  togglingLive.value = true;
  try {
    await integrationsApi.setLiveProcurement(liveSupplierId.value, {
      enabled,
      accountId: liveProcurement.value?.accountId ?? '',
      ...(enabled ? { offerId: liveOfferId.value.trim() } : {}),
    });
    ElMessage.success(enabled ? '真实采购已开启（已验证商品）' : '真实采购已关闭');
    await loadLive();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    togglingLive.value = false;
  }
}

onMounted(loadLiveProcurement);
</script>

<template>
  <div>
    <el-page-header content="商城与供应链连接" />
    <el-tabs v-model="activeTab" type="border-card" style="margin-top: 12px">
      <el-tab-pane label="商城连接" name="stores">
        <StoreManagement />
      </el-tab-pane>
      <el-tab-pane label="1688 连接" name="alibaba">
    <HelpTip title="商城绑定与 1688 自用接入（自有服务器，不上架服务市场）" anchor="store" style="margin-top: 12px">
      <p><b>第一步：绑定商城。</b>创建商店后把 5 项参数填进站长自己 WP 的 SupplyBridge 插件设置页：</p>
      <pre>saas_url        = https://sb.你的域名.com
tenant_id       = 控制台租户 ID
store_id        = 控制台商店 ID
api_key         = 控制台生成（安全风控页可轮换）
webhook_secret  = 控制台生成（推单签名密钥）</pre>
      <p><b>第二步：接 1688（二选一）。</b>路 A：下方「账号绑定」按商店填站长自己的 AppKey/AppSecret/accessToken（加密存库）；
      路 B：服务器 .env 配 <code>ALIBABA_1688_APP_KEY/APP_SECRET/REDIRECT_URI</code> 后走 OAuth 授权。</p>
      <p>注意：1688 API 能力按「解决方案」订购制收费，自用走自用入驻（跨境 VIP / 铺货分销），<b>不需要 ISV 资质</b>。
      没凭据时只能 MOCK，界面会明示。配置完用「订单预览」试算一单验证链路。</p>
    </HelpTip>
    <el-space style="margin: 16px 0">
      <el-button :loading="loading" @click="load">刷新状态</el-button>
      <el-alert v-if="loadError" :title="`状态加载失败：${loadError}`" type="error" :closable="false" style="padding: 2px 12px" />
      <el-alert
        v-if="leakDetected"
        title="检测到账号列表响应携带密文字段，已阻断相关行展示，请立即检查后端接口"
        type="error"
        :closable="false"
        style="padding: 2px 12px"
      />
    </el-space>

    <el-card v-if="gate" shadow="never" style="margin-bottom: 16px">
      <template #header>
        <el-space>
          <span>双端门禁状态（按商店逐店展示，不静默取第一家）</span>
          <el-tag :type="gateStateTagType(gate.state)">{{ gateStateLabel(gate.state) }}</el-tag>
          <el-tag type="info">真实采购：{{ liveProcurementLabel(gate.liveProcurementEnabled) }}</el-tag>
        </el-space>
      </template>
      <el-table :data="gateRows" border>
        <el-table-column prop="storeName" label="商店" min-width="160" />
        <el-table-column label="门禁状态" width="180">
          <template #default="{ row }">
            <el-tag :type="gateStateTagType(row.state)">{{ gateStateLabel(row.state) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="桥接配置" width="120">
          <template #default="{ row }">{{ row.bridgeConfigured ? '已配置' : '未配置完整' }}</template>
        </el-table-column>
        <el-table-column label="状态原因" min-width="260">
          <template #default="{ row }">
            <span v-if="row.reasons.length === 0">—</span>
            <ul v-else style="margin: 0; padding-left: 18px">
              <li v-for="(reason, i) in row.reasons" :key="i">{{ reason }}</li>
            </ul>
          </template>
        </el-table-column>
        <el-table-column prop="checkedAt" label="检查时间" min-width="200" />
      </el-table>
      <el-empty v-if="gateRows.length === 0" description="租户内暂无 WooCommerce 商店或桥接未配置" />
    </el-card>

    <el-card shadow="never">
      <template #header>可选 OAuth 授权账号（凭据密文不出后端）</template>
      <el-table :data="safeAccounts" border>
        <el-table-column prop="id" label="账号 ID" min-width="220" />
        <el-table-column label="状态" width="120">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ACTIVE' ? 'success' : row.status === 'EXPIRED' ? 'warning' : 'info'">
              {{ accountStatusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="账号作用域" min-width="240">
          <template #default="{ row }">{{ accountScopeLabel(row) }}</template>
        </el-table-column>
        <el-table-column label="跨商店共享" width="130">
          <template #default="{ row }">
            <span v-if="row.storeId" style="color: #909399">商店级账号不适用</span>
            <el-switch v-else :model-value="row.sharedAcrossStores" :loading="switchingId === row.id" @change="(v: boolean | string | number) => onToggleShared(row, !!v)" />
          </template>
        </el-table-column>
        <el-table-column label="是否过期" width="100">
          <template #default="{ row }">
            <el-tag :type="row.isExpired ? 'warning' : 'success'">{{ row.isExpired ? '已过期' : '未过期' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="expiresAt" label="过期时间" min-width="190" />
        <el-table-column prop="updatedAt" label="更新时间" min-width="190" />
      </el-table>
      <el-empty v-if="!loading && safeAccounts.length === 0" description="暂无 OAuth 授权账号，可继续使用商家手动连接模式" />
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header>
        <el-space>
          <span>手动凭据与真实采购（自用入驻，无需 OAuth）</span>
          <el-button size="small" type="primary" :disabled="!canManageManual" @click="openManualDialog">录入 1688 应用凭据</el-button>
        </el-space>
      </template>
      <el-alert
        title="在 1688 开放平台创建自用应用拿到 AppKey / AppSecret，授权拿到 accessToken，填进来保存（加密入库、绝不回显）。保存后对账号做一次商品验证，再按供应商开启真实采购。默认关闭，未验证不能开启。"
        type="info"
        :closable="false"
        style="margin-bottom: 12px"
      />

      <h4 style="margin: 8px 0">账号远程验证</h4>
      <el-table :data="safeAccounts" border size="small">
        <el-table-column prop="maskedLabel" label="账号" min-width="200">
          <template #default="{ row }">{{ row.maskedLabel ?? `1688 账号 ${row.id.slice(0, 8)}` }}</template>
        </el-table-column>
        <el-table-column label="验证商品 ID" min-width="220">
          <template #default="{ row }">
            <el-input v-model="verifyOfferId[row.id]" placeholder="例如 6112645321（纯数字）" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="140">
          <template #default="{ row }">
            <el-button size="small" type="success" :loading="verifyingId === row.id" @click="verifyAccount(row)">验证</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="safeAccounts.length === 0" description="暂无账号，先录入凭据或走 OAuth 授权" :image-size="60" />

      <el-divider />

      <h4 style="margin: 8px 0">真实采购开关（按供应商）</h4>
      <el-form label-width="120px" style="max-width: 720px">
        <el-form-item label="供应商">
          <el-select v-model="liveSupplierId" placeholder="选择供应商" style="width: 100%" @change="loadLive">
            <el-option v-for="s in suppliers" :key="s.id" :label="`${s.name}（${s.code}）`" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="liveSupplierId" label="当前状态">
          <el-tag :type="liveProcurement?.liveProcurementEnabled ? 'success' : 'info'">
            {{ liveProcurement?.liveProcurementEnabled ? '真实采购已开启' : '真实采购已关闭（默认）' }}
          </el-tag>
        </el-form-item>
        <el-form-item v-if="liveSupplierId && !liveProcurement?.liveProcurementEnabled" label="验证商品 ID">
          <el-input v-model="liveOfferId" placeholder="开启前需验证一个真实商品（纯数字）" style="width: 320px" />
        </el-form-item>
        <el-form-item v-if="liveSupplierId">
          <el-button type="primary" :loading="togglingLive" @click="toggleLive">
            {{ liveProcurement?.liveProcurementEnabled ? '关闭真实采购' : '验证并开启真实采购' }}
          </el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <AlibabaBindingManager />
      </el-tab-pane>

      <el-tab-pane label="自定义供应链渠道" name="custom">
        <HelpTip title="把自己的商店连到任意供应链网站（大白话）" anchor="custom-channel">
          <p>除了 1688，你还可以把商店连到<b>任何按标准接口提供商品和下单能力的供应链网站</b>（比如站长自建的供应链站）。</p>
          <p>用法三步：① 填对方网站地址和访问 Token → 保存；② 点「测试连接」确认通了；③ 点「导入商品」把对方商品拉进来，再去「商品映射」和你商城里的商品配对。之后订单就会自动推到对方网站。</p>
          <p>对方网站需要实现的接口清单（给站长/开发者看）：</p>
          <pre>GET  /api/v1/ping                            → { "ok": true }
GET  /api/v1/products?page=1&amp;pageSize=100    → { "items": [{ "productId", "title", "costPrice", "currency", "minOrderQty?", "quantity?" }], "nextCursor?" }
GET  /api/v1/products/{productId}            → 单个商品（同上字段）
GET  /api/v1/products/{productId}/inventory  → { "quantity": 100 }
POST /api/v1/orders                          → { "orderNumber", "status", "createdAt" }（请求头 Idempotency-Key 防重复下单）
GET  /api/v1/orders/by-key/{key}             → 同上；404=订单不存在
POST /api/v1/orders/by-key/{key}/cancel      → { "ok": true }
GET  /api/v1/orders/by-key/{key}/shipment    → { "carrier", "trackingNumber", "status", "shippedAt?", "deliveredAt?" }</pre>
          <p>鉴权：请求头 <code>Authorization: Bearer &lt;Token&gt;</code>。订单状态取值：RECEIVED / ACCEPTED / REJECTED / CANCELLED / SHIPPED；物流状态：PENDING / SHIPPED / IN_TRANSIT / DELIVERED。</p>
        </HelpTip>

        <el-card shadow="never" style="margin-top: 12px">
          <template #header>
            渠道配置
            <el-tag v-if="custom.configured" type="success" size="small" style="margin-left: 8px">已配置</el-tag>
            <el-tag v-else type="info" size="small" style="margin-left: 8px">未配置</el-tag>
          </template>
          <el-form label-width="140px" style="max-width: 640px">
            <el-form-item label="渠道名称" required>
              <el-input v-model="customForm.name" placeholder="例如：我的供应链站" />
            </el-form-item>
            <el-form-item label="网站地址" required>
              <el-input v-model="customForm.baseUrl" placeholder="https://supply.你的域名.com（不带 /api 后缀）" />
            </el-form-item>
            <el-form-item label="访问 Token">
              <el-input v-model="customForm.token" type="password" show-password :placeholder="custom.hasToken ? '已保存，留空则不修改' : '对方网站发给你的访问令牌（选填）'" />
            </el-form-item>
            <el-form-item label="启用渠道">
              <el-switch v-model="customForm.enabled" />
            </el-form-item>
            <el-button type="primary" :loading="savingCustom" @click="saveCustom">保存配置</el-button>
            <el-button :loading="testingCustom" @click="testCustom">测试连接</el-button>
            <el-button type="success" :loading="importingCustom" @click="importCustom">导入商品</el-button>
          </el-form>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="采集" name="collection">
        <CollectionTab />
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="manualDialogVisible" title="录入 1688 应用凭据" width="560px" :close-on-click-modal="false">
      <el-alert
        title="在 open.1688.com 开放平台创建自用应用获取 AppKey/AppSecret，再授权获取 accessToken。凭据加密入库，保存后绝不回显。"
        type="info"
        :closable="false"
        style="margin-bottom: 12px"
      />
      <el-form label-width="120px" @submit.prevent>
        <el-form-item label="账号名称" required>
          <el-input v-model="manualForm.label" placeholder="例如：主采购账号" />
        </el-form-item>
        <el-form-item label="AppKey" required>
          <el-input v-model="manualForm.appKey" placeholder="开放平台应用的 AppKey" />
        </el-form-item>
        <el-form-item label="AppSecret" required>
          <el-input v-model="manualForm.appSecret" type="password" show-password placeholder="开放平台应用的 AppSecret" />
        </el-form-item>
        <el-form-item label="accessToken" required>
          <el-input v-model="manualForm.accessToken" type="password" show-password placeholder="授权后获取的 accessToken" />
        </el-form-item>
        <el-form-item label="refreshToken">
          <el-input v-model="manualForm.refreshToken" type="password" show-password placeholder="选填，有则填可自动续期" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="manualDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="savingManual" @click="saveManualAccount">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>
