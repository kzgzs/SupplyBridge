<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<!-- REBUILT (Route B) from acceptance-image web chunk ConnectionStatus-W65mry6M.js (phase-83 build). -->
<!-- 模板/文案/门禁逻辑按编译渲染函数逐句还原。 -->
<script setup lang="ts">
import { onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { integrationsApi } from '../../api/integrations';
import { useAuthStore } from '../../stores/auth';
import { useAlibabaBindingManager } from './useAlibabaBindingManager';

const auth = useAuthStore();
const {
  loading, loadError, options, bindings, busy, switchingAccountId, bindingsTruncated,
  dialogVisible, dialogMode, form, formError, canManage, sharedAccounts, defaultCandidates,
  tenantAccounts, storeAccountChoices, formSubmittable, truncatedGroups, optionLimit,
  bindingTruncationText, accountLabel, bindingHealth, bindingSourceLabel, sharedScopeImpactText,
  load, openCreateDialog, openEditDialog, onStoreChange, submitBinding, removeBinding,
  onToggleShared, onChangeDefaultAccount,
} = useAlibabaBindingManager({
  api: integrationsApi,
  getRole: () => auth.activeMembership?.role,
  notify: { success: (m) => ElMessage.success(m), error: (m) => ElMessage.error(m) },
  confirm: async (message, title) => {
    await ElMessageBox.confirm(message, title, {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
      customClass: 'binding-delete-confirm',
    });
  },
});
onMounted(load);
</script>

<template>
  <el-card shadow="never" style="margin-top: 16px">
    <template #header>
      <el-space>
        <span>1688 账号绑定管理</span>
        <el-tag v-if="!canManage" type="info">当前角色仅可查看，管理操作需管理员权限（平台管理员 / 商家管理员）</el-tag>
        <el-button size="small" :loading="loading" @click="load">刷新</el-button>
      </el-space>
    </template>

    <el-alert v-if="loadError" :title="`绑定数据加载失败：${loadError}`" type="error" :closable="false" style="margin-bottom: 12px" />
    <el-alert
      v-for="group in truncatedGroups"
      :key="group"
      :title="`${group}列表已触发数量上限（${optionLimit} 条），当前仅显示前 ${optionLimit} 条，数据可能不完整。`"
      type="warning"
      :closable="false"
      style="margin-bottom: 8px"
    />
    <el-alert
      title="本页管理账号绑定关系。真实采购需在上方「手动凭据与真实采购」卡片中录入官方凭据、通过商品验证后按供应商开启，默认关闭。"
      type="warning"
      :closable="false"
      style="margin-bottom: 16px"
    />

    <h4 style="margin: 8px 0">A. 租户级共享账号</h4>
    <el-table :data="sharedAccounts" border size="small" style="margin-bottom: 8px">
      <el-table-column prop="maskedLabel" label="账号" min-width="180" />
      <el-table-column label="状态" width="110">
        <template #default="{ row }">
          <el-tag :type="row.status === 'ACTIVE' ? 'success' : row.status === 'EXPIRED' ? 'warning' : 'info'">
            {{ row.status === 'ACTIVE' ? (row.isExpired ? '已过期' : '有效') : row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="跨商店共享" width="130">
        <template #default="{ row }">
          <el-switch
            :model-value="row.sharedAcrossStores"
            :disabled="!canManage"
            :loading="switchingAccountId === row.id"
            @change="(v: boolean | string | number) => onToggleShared(row, !!v)"
          />
        </template>
      </el-table-column>
      <el-table-column label="影响说明" min-width="320">
        <template #default="{ row }">{{ sharedScopeImpactText(row.sharedAcrossStores) }}</template>
      </el-table-column>
    </el-table>
    <el-empty v-if="!loading && sharedAccounts.length === 0" description="暂无租户级 1688 账号；商店级账号不参与共享开关" :image-size="60" />

    <h4 style="margin: 16px 0 8px">B. 供应商默认账号（租户级，优先级低于商店级绑定）</h4>
    <el-table v-loading="loading" :data="options?.suppliers ?? []" border size="small" style="margin-bottom: 8px">
      <el-table-column prop="name" label="供应商" min-width="160" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'info'">{{ row.status }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="默认 1688 账号" min-width="320">
        <template #default="{ row }">
          <el-select
            :model-value="row.defaultAccountId ?? ''"
            :disabled="!canManage || busy"
            placeholder="未配置默认账号"
            clearable
            style="width: 100%"
            @change="(v: string) => onChangeDefaultAccount(row.id, v || null)"
          >
            <el-option v-for="acc in defaultCandidates" :key="acc.id" :label="accountLabel(acc)" :value="acc.id" />
          </el-select>
          <el-tag
            v-if="row.defaultAccountId"
            size="small"
            :type="tenantAccounts.find((a) => a.id === row.defaultAccountId)?.sharedAcrossStores ? 'success' : 'warning'"
            style="margin-top: 4px"
          >
            {{ tenantAccounts.find((a) => a.id === row.defaultAccountId)?.sharedAcrossStores ? '该账号已允许跨商店共享' : '未开启共享：跨商店路由将被阻断' }}
          </el-tag>
        </template>
      </el-table-column>
    </el-table>
    <el-empty v-if="!loading && (options?.suppliers.length ?? 0) === 0" description="租户内暂无供应商" :image-size="60" />

    <div style="display: flex; justify-content: space-between; align-items: center; margin: 16px 0 8px">
      <h4 style="margin: 0">C. 商店级供应商账号绑定（最高优先级，失效时失败关闭不回退）</h4>
      <el-button type="primary" size="small" :disabled="!canManage" @click="openCreateDialog">新增绑定</el-button>
    </div>
    <el-alert v-if="bindingsTruncated" :title="bindingTruncationText" type="warning" :closable="false" style="margin-bottom: 8px" />
    <el-table v-loading="loading" :data="bindings" border size="small">
      <el-table-column label="商店" min-width="140">
        <template #default="{ row }">{{ row.store.name }}</template>
      </el-table-column>
      <el-table-column label="供应商" min-width="140">
        <template #default="{ row }">{{ row.supplier.name }}</template>
      </el-table-column>
      <el-table-column label="绑定账号" min-width="180">
        <template #default="{ row }">{{ row.account.maskedLabel }}</template>
      </el-table-column>
      <el-table-column label="账号状态" width="200">
        <template #default="{ row }">
          <el-tag :type="bindingHealth(row).type">{{ bindingHealth(row).label }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="绑定来源" width="140">
        <template #default>{{ bindingSourceLabel() }}</template>
      </el-table-column>
      <el-table-column prop="updatedAt" label="最近更新时间" min-width="190" />
      <el-table-column label="操作" width="160" fixed="right">
        <template #default="{ row }">
          <el-button size="small" :disabled="!canManage" @click="openEditDialog(row)">修改</el-button>
          <el-button size="small" type="danger" :disabled="!canManage || busy" @click="removeBinding(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-empty v-if="!loading && bindings.length === 0" description="暂无商店级绑定，可点击右上角“新增绑定”" :image-size="60" />

    <el-dialog v-model="dialogVisible" :title="dialogMode === 'create' ? '新增商店级账号绑定' : '修改商店级账号绑定'" width="520px">
      <el-form label-width="110px" @submit.prevent>
        <el-form-item label="商店" required>
          <el-select v-model="form.storeId" :disabled="dialogMode === 'edit'" placeholder="选择当前租户的商店" style="width: 100%" @change="onStoreChange">
            <el-option v-for="s in options?.stores ?? []" :key="s.id" :label="`${s.name}（${s.status}）`" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="供应商" required>
          <el-select v-model="form.supplierId" :disabled="dialogMode === 'edit'" placeholder="选择当前租户的供应商" style="width: 100%">
            <el-option v-for="s in options?.suppliers ?? []" :key="s.id" :label="`${s.name}（${s.code}）`" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="1688 账号" required>
          <el-select v-model="form.integrationAccountId" :disabled="!form.storeId" placeholder="先选择商店；仅列出该商店可用账号" style="width: 100%">
            <el-option v-for="acc in storeAccountChoices" :key="acc.id" :label="accountLabel(acc)" :value="acc.id" />
          </el-select>
          <div v-if="form.storeId && storeAccountChoices.length === 0" style="color: #e6a23c; font-size: 12px">
            该商店没有可用账号：请先配置商店级账号，或开启租户级账号的跨商店共享。
          </div>
        </el-form-item>
        <el-alert v-if="formError" :title="formError" type="error" :closable="false" style="margin-bottom: 8px" />
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="busy" :disabled="!formSubmittable" @click="submitBinding">
          {{ dialogMode === 'create' ? '创建绑定' : '保存修改' }}
        </el-button>
      </template>
    </el-dialog>
  </el-card>
</template>
