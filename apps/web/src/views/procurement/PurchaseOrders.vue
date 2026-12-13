<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';

const rows = ref<any[]>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try { rows.value = (await http.get('/purchase-orders')).data; } finally { loading.value = false; }
}
async function action(row: any, path: string, body = {}) {
  await http.post(`/purchase-orders/${row.id}/${path}`, body);
  ElMessage.success('操作成功');
  await load();
}

// 1688 预览试算 + 发起真实建单（唯一通道在平台，插件不碰 1688）
const pvVisible = ref(false);
const pvLoading = ref(false);
const pvSaving = ref(false);
const pvStarting = ref(false);
const pvPo = ref<any>(null);
const pvMappings = ref<any[]>([]);
const pvResult = ref<any>(null);
const pvForm = reactive({
  productMappingId: '',
  mode: 'GENERAL',
  quantity: 1,
  saleUnitPrice: '',
  address: { receiverName: '', phone: '', provinceName: '', cityName: '', districtName: '', detailAddress: '', postcode: '' },
});

async function openPreview(row: any) {
  pvVisible.value = true;
  pvLoading.value = true;
  pvResult.value = null;
  try {
    const [d, m] = await Promise.all([
      http.get(`/purchase-orders/${row.id}`),
      http.get('/product-mappings'),
    ]);
    pvPo.value = d.data;
    const item = d.data.items?.[0];
    pvMappings.value = (m.data ?? []).filter((x: any) => x.supplierProductId === item?.supplierProductId && x.isEnabled);
    pvForm.productMappingId = pvMappings.value[0]?.id ?? '';
    pvForm.mode = 'GENERAL';
    pvForm.quantity = item?.quantity ?? 1;
    pvForm.saleUnitPrice = item?.orderItem?.salePrice != null ? String(item.orderItem.salePrice) : '';
    const a = d.data.order?.shippingAddress ?? {};
    pvForm.address = {
      receiverName: a.receiverName || a.name || '',
      phone: a.phone || '',
      provinceName: a.provinceName || '',
      cityName: a.cityName || '',
      districtName: a.districtName || '',
      detailAddress: a.detailAddress || a.address || '',
      postcode: a.postcode || '',
    };
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '采购单详情加载失败');
    pvVisible.value = false;
  } finally {
    pvLoading.value = false;
  }
}

async function doPreview() {
  const a = pvForm.address;
  if (!pvForm.productMappingId) { ElMessage.warning('该采购单没有可用的启用映射，先去商品映射页配置'); return; }
  if (!pvForm.saleUnitPrice || Number(pvForm.saleUnitPrice) <= 0) { ElMessage.warning('请填写零售价（只用于利润护栏校验，不会发给 1688）'); return; }
  if (!a.receiverName || !a.phone || !a.provinceName || !a.cityName || !a.districtName || !a.detailAddress) {
    ElMessage.warning('收货信息要填全：姓名/电话/省/市/区县/详址（1688 真实建单必需）');
    return;
  }
  pvSaving.value = true;
  pvResult.value = null;
  try {
    const r = await http.post('/integrations/1688/order-previews', {
      supplierId: pvPo.value.supplierId,
      productMappingId: pvForm.productMappingId,
      purchaseOrderId: pvPo.value.id,
      mode: pvForm.mode,
      quantity: Number(pvForm.quantity),
      saleUnitPrice: String(pvForm.saleUnitPrice),
      address: a,
    });
    pvResult.value = r.data;
    if (r.data.status === 'SUCCESS') ElMessage.success('试算成功，确认金额后可发起真实建单');
    else ElMessage.error(r.data.errorMessage || '试算未通过');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '试算失败');
  } finally {
    pvSaving.value = false;
  }
}

async function startAlibaba() {
  if (!pvResult.value?.id || pvResult.value.status !== 'SUCCESS') return;
  pvStarting.value = true;
  try {
    await http.post(`/purchase-orders/${pvPo.value.id}/alibaba-start`, { previewId: pvResult.value.id });
    ElMessage.success('已发起 1688 真实建单，稍后在列表看单号与状态');
    pvVisible.value = false;
    await load();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '发起建单失败');
  } finally {
    pvStarting.value = false;
  }
}
onMounted(load);
</script>
<template>
  <el-card>
    <template #header><b>采购单</b></template>
    <el-table v-loading="loading" :data="rows" border>
      <el-table-column prop="id" label="ID" min-width="160" />
      <el-table-column label="供应商" min-width="140"><template #default="{ row }">{{ row.supplier.name }}</template></el-table-column>
      <el-table-column prop="status" label="状态" width="160" />
      <el-table-column prop="totalCost" label="冻结采购价" width="130" />
      <el-table-column prop="supplierOrderNumber" label="供应商单号" min-width="150" />
      <el-table-column label="操作" width="430" fixed="right">
        <template #default="{ row }">
          <el-button size="small" type="primary" @click="openPreview(row)">1688 预览试算</el-button>
          <el-button size="small" @click="action(row, 'accept')">接单</el-button>
          <el-button size="small" type="success" @click="action(row, 'shipments', { carrier: '模拟物流', trackingNumber: `TRK-${row.id.slice(0,8)}` })">提交物流</el-button>
          <el-button size="small" type="warning" @click="action(row, 'manual-approval')">人工通过</el-button>
          <el-button size="small" @click="action(row, 'receive')">确认收货</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="pvVisible" title="1688 预览试算与真实建单" width="720px">
      <div v-loading="pvLoading">
        <el-alert
          title="试算不会真下单、不扣钱；确认金额后点「发起真实建单」才会去 1688 拍单（扣你自己 1688 账号的钱）。零售价只用于利润护栏校验，不会发给 1688。"
          type="info" :closable="false" style="margin-bottom: 12px"
        />
        <el-form label-width="110px">
          <el-form-item label="商品映射">
            <el-select v-model="pvForm.productMappingId" placeholder="选择启用中的映射" style="width: 100%">
              <el-option v-for="m in pvMappings" :key="m.id" :label="`${m.supplierProduct?.supplier?.name ?? '供应商'} · ${m.sku?.product?.title ?? m.skuId} · 规格 ${m.externalSpecId ?? '未填'}`" :value="m.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="采购模式">
            <el-radio-group v-model="pvForm.mode">
              <el-radio value="GENERAL">普通批发 GENERAL</el-radio>
              <el-radio value="FENXIAO">代销 FENXIAO（需官方验证）</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="数量">
            <el-input-number v-model="pvForm.quantity" :min="1" />
          </el-form-item>
          <el-form-item label="零售单价">
            <el-input v-model="pvForm.saleUnitPrice" placeholder="如 59.90，只校验利润不出桥" />
          </el-form-item>
          <el-form-item label="收货人">
            <el-input v-model="pvForm.address.receiverName" />
          </el-form-item>
          <el-form-item label="电话">
            <el-input v-model="pvForm.address.phone" />
          </el-form-item>
          <el-form-item label="省 / 市 / 区县">
            <el-space>
              <el-input v-model="pvForm.address.provinceName" placeholder="省" style="width: 140px" />
              <el-input v-model="pvForm.address.cityName" placeholder="市" style="width: 140px" />
              <el-input v-model="pvForm.address.districtName" placeholder="区县" style="width: 140px" />
            </el-space>
          </el-form-item>
          <el-form-item label="详细地址">
            <el-input v-model="pvForm.address.detailAddress" />
          </el-form-item>
        </el-form>

        <el-card v-if="pvResult" shadow="never" style="margin-top: 8px">
          <template #header>
            <el-space>
              <span>试算结果</span>
              <el-tag :type="pvResult.status === 'SUCCESS' ? 'success' : 'danger'">{{ pvResult.status === 'SUCCESS' ? '通过' : '未通过' }}</el-tag>
            </el-space>
          </template>
          <div v-if="pvResult.status === 'SUCCESS'">
            <p>进货单价：{{ pvResult.unitPrice }}　货款：{{ pvResult.itemsAmount }}　运费：{{ pvResult.freightAmount }}　<b>合计：{{ pvResult.totalAmount }}</b></p>
            <p style="color: #6b7280; font-size: 12px">试算有效期至 {{ pvResult.expiresAt }}，过期或价格变动需重新试算。</p>
          </div>
          <div v-else style="color: #b91c1c">{{ pvResult.errorMessage || '试算未通过' }}（{{ pvResult.errorCode }}）</div>
        </el-card>
      </div>
      <template #footer>
        <el-button @click="pvVisible = false">关闭</el-button>
        <el-button type="primary" :loading="pvSaving" @click="doPreview">预览试算</el-button>
        <el-button
          type="danger"
          :loading="pvStarting"
          :disabled="!pvResult || pvResult.status !== 'SUCCESS'"
          @click="startAlibaba"
        >发起真实建单</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>