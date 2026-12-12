<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { collectionApi, type CollectedProduct } from '../../api/collection';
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

// 浏览器插件要回传的后端地址：优先取当前环境配置，本地用 13000。
const apiBase = import.meta.env.VITE_API_BASE_URL || window.location.origin;

const auth = useAuthStore();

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

onMounted(() => {
  loadList();
  loadStores();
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
      <template #header>已采集商品（{{ list.length }}）</template>
      <el-empty v-if="!loading && list.length === 0" description="暂无采集商品，粘贴链接开始采集" :image-size="80" />

      <div v-for="p in list" :key="p.id" style="margin-bottom: 16px; border-bottom: 1px solid var(--sb-hairline); padding-bottom: 16px">
        <div style="display: flex; gap: 12px; align-items: flex-start">
          <img v-if="p.imageUrls.length" :src="p.imageUrls[0]" style="width: 72px; height: 72px; object-fit: cover; border-radius: 6px" />
          <div style="flex: 1">
            <div style="font-weight: 600">{{ p.title }}</div>
            <div style="font-size: 12px; color: var(--sb-body); margin-top: 4px">
              {{ p.source === 'TMALL' ? '天猫' : '淘宝' }} · {{ p.externalId || '—' }}
              <el-tag size="small" style="margin-left: 8px" :type="p.status === 'PUBLISHED' ? 'success' : 'info'">
                {{ p.status === 'PUBLISHED' ? '已发布' : '已采集' }}
              </el-tag>
            </div>

            <el-table :data="p.skus" size="small" border style="margin-top: 8px">
              <el-table-column prop="name" label="SKU" min-width="160" />
              <el-table-column label="成本价" width="120">
                <template #default="{ row }">¥{{ row.sourcePrice }}</template>
              </el-table-column>
              <el-table-column label="零售价（可改）" width="180">
                <template #default="{ row }">
                  <el-input
                    :model-value="row.retailPrice"
                    size="small"
                    @change="(v: string) => changePrice(row.id, v)"
                  />
                </template>
              </el-table-column>
              <el-table-column prop="stock" label="库存" width="90" />
            </el-table>

            <div style="margin-top: 10px; display: flex; gap: 8px; align-items: center">
              <el-select v-model="publishStoreId[p.id]" placeholder="选择目标商城" size="small" style="width: 220px">
                <el-option v-for="s in stores" :key="s.id" :label="`${s.name}（${s.status}）`" :value="s.id" />
              </el-select>
              <el-button type="primary" size="small" :loading="publishingId === p.id" @click="publishProduct(p)">发布到商城</el-button>
              <el-button size="small" type="danger" plain @click="removeProduct(p)">删除</el-button>
            </div>
          </div>
        </div>
      </div>
    </el-card>
  </div>
</template>
