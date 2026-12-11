<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { collectionApi, type CollectedProduct } from '../../api/collection';
import { integrationsApi } from '../../api/integrations';
import HelpTip from '../../components/HelpTip.vue';

const urlInput = ref('');
const collecting = ref(false);
const list = ref<CollectedProduct[]>([]);
const loading = ref(false);
const stores = ref<{ id: string; name: string; status: string }[]>([]);
const publishingId = ref<string | null>(null);
const publishStoreId = ref<Record<string, string>>({});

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
      <p>粘贴淘宝或天猫商品链接，系统解析出标题、图片、SKU 与价格，预览后一键发布到你的 WooCommerce 商城，或其它自定义商城。</p>
      <p>采集只做「单个链接解析」，不提供全网关键词批量抓取（规避平台风控与合规风险）。发布后你在商城侧自行改价。</p>
    </HelpTip>

    <el-card shadow="never" style="margin-top: 12px">
      <template #header>采集新商品</template>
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
