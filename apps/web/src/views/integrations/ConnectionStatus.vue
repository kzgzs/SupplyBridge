<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<!-- REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build). -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { integrationsApi, type GateStatus, type IntegrationAccount } from '../../api/integrations';
import { growthApi } from '../../api/growth';
import AlibabaBindingManager from './AlibabaBindingManager.vue';
import HelpTip from '../../components/HelpTip.vue';
import {
  accountScopeLabel, accountStatusLabel, gateRowsFor, gateStateLabel, gateStateTagType,
  hasEncryptedCredentials, liveProcurementLabel,
} from './connection-status.display';

const activeTab = ref('alibaba');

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
</script>

<template>
  <div>
    <el-page-header content="商城与供应链连接" />
    <el-tabs v-model="activeTab" type="border-card" style="margin-top: 12px">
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
    </el-tabs>
  </div>
</template>
