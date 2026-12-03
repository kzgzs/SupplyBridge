<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<!-- REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build). -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { integrationsApi, type GateStatus, type IntegrationAccount } from '../../api/integrations';
import AlibabaBindingManager from './AlibabaBindingManager.vue';
import HelpTip from '../../components/HelpTip.vue';
import {
  accountScopeLabel, accountStatusLabel, gateRowsFor, gateStateLabel, gateStateTagType,
  hasEncryptedCredentials, liveProcurementLabel,
} from './connection-status.display';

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
</script>

<template>
  <div>
    <el-page-header content="1688 连接状态（只读）" />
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
  </div>
</template>
