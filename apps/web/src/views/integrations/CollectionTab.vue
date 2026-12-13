<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { collectionApi, type CollectedProduct, type TaobaoConfigState } from '../../api/collection';
import { integrationsApi } from '../../api/integrations';
import HelpTip from '../../components/HelpTip.vue';
import { useAuthStore } from '../../stores/auth';

const urlInput = ref('');
const collecting = ref(false);
const list = ref<CollectedProduct[]>([]);
const loading = ref(false);
const stores = ref<{ id: string; name: string; status: string }[]>([]);
const publishingId = ref<string | null>(null);
const publishStoreId = ref<Record<string, string>>({});
// 批量发布
const selectedIds = ref<string[]>([]);
const batchStoreId = ref('');
const batchPublishing = ref(false);

// 浏览器插件要回传的后端地址：优先取当前环境配置，本地用 13000。
const apiBase = import.meta.env.VITE_API_BASE_URL || window.location.origin;

const auth = useAuthStore();

// 淘宝/天猫 mtop 采集登录态配置（采集页内，仅采集项涉及）
const taobaoToken = ref('');
const taobaoCookie = ref('');
const taobaoConfig = ref<TaobaoConfigState | null>(null);
const savingTaobao = ref(false);

async function loadTaobaoConfig() {
  try {
    taobaoConfig.value = await collectionApi.getTaobaoConfig();
  } catch {
    taobaoConfig.value = null;
  }
}

async function saveTaobaoConfig() {
  const token = taobaoToken.value.trim();
  const cookie = taobaoCookie.value.trim();
  if (!token && !cookie) {
    ElMessage.warning('请填写 Cookie 或 token（_m_h5_tk）');
    return;
  }
  savingTaobao.value = true;
  try {
    taobaoConfig.value = await collectionApi.saveTaobaoConfig({ token, cookie });
    ElMessage.success('登录态已保存');
    taobaoToken.value = '';
    taobaoCookie.value = '';
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败');
  } finally {
    savingTaobao.value = false;
  }
}

async function copyToken() {
  try {
    await navigator.clipboard.writeText(auth.accessToken);
    ElMessage.success('Token 已复制到剪贴板');
  } catch {
    ElMessage.error('复制失败，请手动选中复制');
  }
}

async function copyApiBase() {
  try {
    await navigator.clipboard.writeText(apiBase);
    ElMessage.success('后端地址已复制到剪贴板');
  } catch {
    ElMessage.error('复制失败，请手动选中复制');
  }
}

async function loadList() {
  loading.value = true;
  try {
    list.value = await collectionApi.list();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '加载失败');
  } finally {
    loading.value = false;
  }
}

async function loadStores() {
  try {
    const opts = await integrationsApi.getBindingOptions();
    stores.value = opts.data.stores;
  } catch {
    stores.value = [];
  }
}

async function collect() {
  const url = urlInput.value.trim();
  if (!url) {
    ElMessage.warning('请粘贴淘宝/天猫商品链接');
    return;
  }
  collecting.value = true;
  try {
    await collectionApi.collect(url);
    ElMessage.success('采集成功');
    urlInput.value = '';
    await loadList();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '采集失败');
  } finally {
    collecting.value = false;
  }
}

async function changePrice(skuId: string, retailPrice: string) {
  const n = Number(retailPrice);
  if (!Number.isFinite(n) || n < 0) return;
  try {
    await collectionApi.updateRetailPrice(skuId, n);
    ElMessage.success('价格已更新');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '改价失败');
    await loadList();
  }
}

async function publishProduct(p: CollectedProduct) {
  const storeId = publishStoreId.value[p.id];
  if (!storeId) {
    ElMessage.warning('请先选择发布目标商城');
    return;
  }
  publishingId.value = p.id;
  try {
    await collectionApi.publish(p.id, storeId);
    ElMessage.success('已发布到商城');
    await loadList();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '发布失败');
  } finally {
    publishingId.value = null;
  }
}

async function removeProduct(p: CollectedProduct) {
  try {
    await collectionApi.remove(p.id);
    ElMessage.success('已删除');
    await loadList();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败');
  }
}

function onSelectionChange(rows: CollectedProduct[]) {
  selectedIds.value = rows.map((r) => r.id);
}

async function batchPublish() {
  if (selectedIds.value.length === 0) {
    ElMessage.warning('请先勾选要发布的商品');
    return;
  }
  if (!batchStoreId.value) {
    ElMessage.warning('请选择批量发布的目标商城');
    return;
  }
  batchPublishing.value = true;
  let ok = 0;
  let fail = 0;
  for (const id of selectedIds.value) {
    try {
      await collectionApi.publish(id, batchStoreId.value);
      ok++;
    } catch {
      fail++;
    }
  }
  batchPublishing.value = false;
  if (fail === 0) {
    ElMessage.success(`已成功发布 ${ok} 个商品`);
  } else {
    ElMessage.warning(`发布完成：成功 ${ok} 个，失败 ${fail} 个`);
  }
  await loadList();
}

onMounted(() => {
  loadList();
  loadStores();
  loadTaobaoConfig();
});
</script>

<template>
  <div>
    <HelpTip title="淘宝/天猫商品采集（铺货）" anchor="collection">
      <p>通过浏览器插件在淘宝/天猫商品页一键采集标题、图片、SKU 与价格，回传到本系统后预览、改价、一键发布到你的 WooCommerce 商城或其它自定义商城。</p>
      <p>采集只做「单个链接」解析，不提供全网关键词批量抓取（规避平台风控与合规风险）。发布后你在商城侧自行改价。</p>
    </HelpTip>

    <el-card shadow="never" style="margin-top: 12px">
      <template #header>浏览器插件采集（推荐）</template>
      <div style="font-size: 13px; color: var(--sb-body); line-height: 1.8">
        <p>由于淘宝/天猫对服务器直连有反爬风控，单链接采集需通过浏览器插件完成：</p>
        <ol style="padding-left: 20px; margin: 8px 0">
          <li>安装浏览器扩展（Chrome/Edge），见项目 <code>apps/browser-extension</code> 目录的 README。</li>
          <li>在扩展里填后端地址和登录 Token（下方两个按钮一键复制，粘贴到扩展设置里即可）。</li>
          <li>打开淘宝/天猫商品页，点扩展图标「一键采集」。</li>
          <li>采集成功后，商品会出现在下方列表，即可改价、发布。</li>
        </ol>

        <div style="margin-top: 10px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap">
          <span style="color: var(--sb-body)">后端地址：</span>
          <el-tag>{{ apiBase }}</el-tag>
          <el-button size="small" @click="copyApiBase">复制地址</el-button>
        </div>
        <div style="margin-top: 8px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap">
          <span style="color: var(--sb-body)">登录 Token：</span>
          <el-button type="primary" size="small" @click="copyToken">复制 Token</el-button>
        </div>
      </div>
    </el-card>

    <el-card shadow="never" style="margin-top: 12px">
      <template #header>
        <div style="display: flex; align-items: center; gap: 8px">
          <span>淘宝登录 Cookie 配置（采集完整价格需登录态）</span>
          <el-tag v-if="taobaoConfig?.configured" size="small" type="success">已配置</el-tag>
          <el-tag v-else size="small" type="info">未配置</el-tag>
        </div>
      </template>
      <div style="font-size: 13px; color: var(--sb-body); line-height: 1.8">
        <p>链接直连采集的价格/库存接口需要淘宝登录态。请在已登录淘宝/天猫的浏览器里打开任一商品页 → F12 → Network → 点一个 <code>mtop.taobao...</code> 请求 → 复制以下两项填入：</p>
        <ul style="padding-left: 20px; margin: 8px 0">
          <li><b>token</b>：Cookie 里 <code>_m_h5_tk</code> 值的 <code>_</code> 前明文部分；</li>
          <li><b>Cookie</b>：完整 Cookie 头（<code>_m_h5_tk=...; cna=...</code>）。</li>
        </ul>
        <p style="opacity: 0.8">登录态约 60 分钟过期，过期后需重新填写。留空 token 时走游客态，只能拿到标题和图片。</p>

        <el-form label-width="70px" style="margin-top: 10px; max-width: 720px">
          <el-form-item label="token">
            <el-input v-model="taobaoToken" placeholder="_m_h5_tk 的 _ 前明文部分（可选）" clearable />
          </el-form-item>
          <el-form-item label="Cookie">
            <el-input v-model="taobaoCookie" type="textarea" :rows="2" placeholder="_m_h5_tk=...; cna=...; ..." />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" :loading="savingTaobao" @click="saveTaobaoConfig">保存登录态</el-button>
          </el-form-item>
        </el-form>
      </div>
    </el-card>

    <el-card shadow="never" style="margin-top: 12px">
      <template #header>链接直连采集（备用，可能被风控）</template>
      <el-input
        v-model="urlInput"
        placeholder="粘贴淘宝/天猫商品链接，例如 https://item.taobao.com/item.htm?id=xxxx 或 https://detail.tmall.com/item.htm?id=xxxx"
        clearable
        @keyup.enter="collect"
      >
        <template #append>
          <el-button type="primary" :loading="collecting" @click="collect">采集</el-button>
        </template>
      </el-input>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px" v-loading="loading">
      <template #header>
        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px">
          <span>已采集商品（{{ list.length }}）</span>
          <div style="display: flex; align-items: center; gap: 8px">
            <el-select v-model="batchStoreId" placeholder="批量发布目标商城" size="small" style="width: 220px">
              <el-option v-for="s in stores" :key="s.id" :label="`${s.name}（${s.status}）`" :value="s.id" />
            </el-select>
            <el-button type="primary" size="small" :loading="batchPublishing" :disabled="selectedIds.length === 0" @click="batchPublish">
              批量发布所选（{{ selectedIds.length }}）
            </el-button>
          </div>
        </div>
      </template>
      <el-empty v-if="!loading && list.length === 0" description="暂无采集商品，粘贴链接开始采集" :image-size="80" />

      <el-table
        v-else
        :data="list"
        border
        row-key="id"
        @selection-change="onSelectionChange"
      >
        <el-table-column type="selection" width="46" reserve-selection />
        <el-table-column label="商品" min-width="240">
          <template #default="{ row }">
            <div style="display: flex; gap: 10px; align-items: center">
              <img v-if="row.imageUrls.length" :src="row.imageUrls[0]" style="width: 56px; height: 56px; object-fit: cover; border-radius: 6px; flex-shrink: 0" />
              <div>
                <div style="font-weight: 600; line-height: 1.4">{{ row.title }}</div>
                <div style="font-size: 12px; color: var(--sb-body); margin-top: 3px">
                  {{ row.source === 'TMALL' ? '天猫' : '淘宝' }} · {{ row.externalId || '—' }}
                </div>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="SKU / 价格" min-width="260">
          <template #default="{ row }">
            <template v-if="row.skus && row.skus.length">
              <div v-for="s in row.skus.slice(0, 1)" :key="s.id" style="font-size: 12px; line-height: 1.9; display: flex; align-items: center; gap: 6px">
                <span style="flex-shrink: 0; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap" :title="s.name">{{ s.name }}</span>
                <span style="color: var(--sb-body); flex-shrink: 0">成本 ¥{{ s.sourcePrice }}</span>
                <span style="color: var(--sb-accent); flex-shrink: 0">售</span>
                <el-input
                  :model-value="s.retailPrice"
                  size="small"
                  style="width: 90px"
                  @change="(v: string) => changePrice(s.id, v)"
                />
                <span style="color: var(--sb-body); flex-shrink: 0">库存 {{ s.stock }}</span>
              </div>
              <div v-if="row.skus.length > 1" style="font-size: 11px; color: var(--sb-body); opacity: 0.7; line-height: 1.6">
                共 {{ row.skus.length }} 个规格（颜色/尺码），发布后到 WP 修改价格
              </div>
            </template>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'PUBLISHED' ? 'success' : 'info'">
              {{ row.status === 'PUBLISHED' ? '已发布' : '已采集' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="260" fixed="right">
          <template #default="{ row }">
            <div style="display: flex; gap: 6px; align-items: center">
              <el-select v-model="publishStoreId[row.id]" placeholder="目标商城" size="small" style="width: 130px">
                <el-option v-for="s in stores" :key="s.id" :label="s.name" :value="s.id" />
              </el-select>
              <el-button type="primary" size="small" :loading="publishingId === row.id" @click="publishProduct(row)">发布</el-button>
              <el-button size="small" type="danger" plain @click="removeProduct(row)">删除</el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>
