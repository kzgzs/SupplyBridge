<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { storesApi, type StoreConnection, type StoreRow } from '../../api/stores';
import { growthApi } from '../../api/growth';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();
const canManage = computed(() => {
  const role = auth.activeMembership?.role;
  return role === 'MERCHANT_ADMIN' || role === 'PLATFORM_ADMIN';
});

const loading = ref(false);
const stores = ref<StoreRow[]>([]);

// 创建商店
const createDialog = ref(false);
const creating = ref(false);
const createName = ref('');
const createdConnection = ref<StoreConnection | null>(null);

// 查看凭据
const credDialog = ref(false);
const credLoading = ref(false);
const credName = ref('');
const credConnection = ref<StoreConnection | null>(null);

// 轮换
const rotatingId = ref<string | null>(null);

async function load() {
  loading.value = true;
  try {
    stores.value = await storesApi.list();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '商店列表加载失败');
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  createName.value = '';
  createdConnection.value = null;
  createDialog.value = true;
}

async function doCreate() {
  if (!createName.value.trim()) {
    ElMessage.warning('请填写商店名称');
    return;
  }
  creating.value = true;
  try {
    const r = await storesApi.create({ name: createName.value.trim() });
    createdConnection.value = r.connection;
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '创建失败');
  } finally {
    creating.value = false;
  }
}

async function viewCredentials(store: StoreRow) {
  credName.value = store.name;
  credLoading.value = true;
  credConnection.value = null;
  credDialog.value = true;
  try {
    const r = await storesApi.credentials(store.id);
    credConnection.value = r.connection;
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '凭据获取失败');
  } finally {
    credLoading.value = false;
  }
}

async function rotateKey(store: StoreRow) {
  rotatingId.value = store.id;
  try {
    const r = await growthApi.rotateKey(store.id);
    ElMessage.success('API 凭据已轮换，旧凭据立即失效，请把新值填回 WP 插件');
    await viewCredentials(store);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '轮换失败');
  } finally {
    rotatingId.value = null;
  }
}

async function toggleStatus(store: StoreRow) {
  const next = store.status === 'ACTIVE' ? 'DISCONNECTED' : 'ACTIVE';
  try {
    await storesApi.setStatus(store.id, next);
    ElMessage.success(next === 'ACTIVE' ? '商店已启用' : '商店已停用');
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '操作失败');
  }
}

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success(`${label} 已复制`);
  } catch {
    ElMessage.error('复制失败，请手动选中复制');
  }
}

const saasUrl = computed(() => {
  const w = window.location.origin;
  return w && w !== 'null' ? w : 'https://sb.djkz.top';
});

const tenantId = computed(() => auth.activeMembership?.tenantId ?? '');

function connectionItems(conn: StoreConnection) {
  return [
    { key: 'saas_url', label: 'SaaS 地址', value: conn.saas_url },
    { key: 'tenant_id', label: '租户 ID', value: conn.tenant_id },
    { key: 'store_id', label: '商城 ID', value: conn.store_id },
    { key: 'api_key', label: '专属 API 凭据', value: conn.api_key },
    { key: 'webhook_secret', label: 'Webhook 签名密钥', value: conn.webhook_secret },
  ];
}

function statusTag(status: string) {
  return status === 'ACTIVE' ? 'success' : 'info';
}
function statusLabel(status: string) {
  return status === 'ACTIVE' ? '启用' : '停用';
}

onMounted(load);
</script>

<template>
  <div>
    <div style="margin: 12px 0">
      <el-alert
        title="在这里创建 WooCommerce 商店，系统会自动生成 5 项连接参数。把参数原样填进 WP 站点的 SupplyBridge 插件设置页，点「连接测试」即可接通；之后采集的商品才能一键发布到该商城。"
        type="info"
        :closable="false"
        style="margin-bottom: 12px"
      />
      <el-button type="primary" :disabled="!canManage" @click="openCreate">创建商店</el-button>
      <el-button :loading="loading" @click="load">刷新</el-button>
    </div>

    <el-table :data="stores" border v-loading="loading">
      <el-table-column prop="name" label="商店名称" min-width="180" />
      <el-table-column prop="platform" label="平台" width="140" />
      <el-table-column label="凭据状态" width="150">
        <template #default="{ row }">
          <el-tag :type="row.hasApiKey && row.hasWebhookSecret ? 'success' : 'warning'">
            {{ row.hasApiKey && row.hasWebhookSecret ? '已生成' : '缺失' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="站点地址" min-width="180">
        <template #default="{ row }">{{ row.siteUrl || '未回传（尚未连接测试）' }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="statusTag(row.status)">{{ statusLabel(row.status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" min-width="300" fixed="right">
        <template #default="{ row }">
          <el-button size="small" type="primary" :disabled="!canManage" @click="viewCredentials(row)">查看连接参数</el-button>
          <el-button size="small" :loading="rotatingId === row.id" :disabled="!canManage" @click="rotateKey(row)">轮换凭据</el-button>
          <el-button size="small" :disabled="!canManage" @click="toggleStatus(row)">
            {{ row.status === 'ACTIVE' ? '停用' : '启用' }}
          </el-button>
        </template>
      </el-table-column>
      <template #empty>暂无商店，点上方「创建商店」开始</template>
    </el-table>

    <!-- 创建商店 -->
    <el-dialog v-model="createDialog" title="创建 WooCommerce 商店" width="640px" :close-on-click-modal="false">
      <template v-if="!createdConnection">
        <el-form label-width="100px" @submit.prevent>
          <el-form-item label="商店名称" required>
            <el-input v-model="createName" placeholder="例如：主站 WooCommerce" @keyup.enter="doCreate" />
          </el-form-item>
          <el-form-item label="平台">
            <el-input value="WooCommerce" disabled />
          </el-form-item>
        </el-form>
      </template>
      <template v-else>
        <el-alert title="商店创建成功！请立即把下面 5 项参数复制到 WP 插件设置页（凭据仅此一次完整显示）" type="success" :closable="false" style="margin-bottom: 12px" />
        <el-table :data="connectionItems(createdConnection)" border size="small">
          <el-table-column prop="label" label="字段" width="150" />
          <el-table-column prop="value" label="值" />
          <el-table-column label="" width="80">
            <template #default="{ row }">
              <el-button size="small" @click="copy(row.value, row.label)">复制</el-button>
            </template>
          </el-table-column>
        </el-table>
      </template>
      <template #footer>
        <el-button v-if="!createdConnection" @click="createDialog = false">取消</el-button>
        <el-button v-if="!createdConnection" type="primary" :loading="creating" @click="doCreate">创建</el-button>
        <el-button v-else type="primary" @click="createDialog = false">完成</el-button>
      </template>
    </el-dialog>

    <!-- 查看凭据 -->
    <el-dialog v-model="credDialog" :title="`连接参数 - ${credName}`" width="640px" :close-on-click-modal="false">
      <el-alert title="凭据请妥善保管，只在需要时查看；泄露可用「轮换凭据」立即失效旧值" type="warning" :closable="false" style="margin-bottom: 12px" />
      <el-table v-if="credConnection" :data="connectionItems(credConnection)" border size="small" v-loading="credLoading">
        <el-table-column prop="label" label="字段" width="150" />
        <el-table-column prop="value" label="值" />
        <el-table-column label="" width="80">
          <template #default="{ row }">
            <el-button size="small" @click="copy(row.value, row.label)">复制</el-button>
          </template>
        </el-table-column>
      </el-table>
      <template #footer>
        <el-button type="primary" @click="credDialog = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>
