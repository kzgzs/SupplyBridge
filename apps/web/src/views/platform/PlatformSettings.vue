<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { http } from '../../api/http';
import RichTextEditor from '../../components/RichTextEditor.vue';

const activeTab = ref('tenants');

const settings = reactive({ registrationEnabled: false, seoTitle: '', seoKeywords: '', seoDescription: '' });
const smtp = reactive({ host: '', port: 465, user: '', pass: '', from: '', configured: false });
const savingSmtp = ref(false);
const testingSmtp = ref(false);
const savingSettings = ref(false);

interface TenantRow {
  id: string;
  tenantNo: number;
  name: string;
  status: string;
  adminNote: string;
  createdAt: string;
  memberCount: number;
  adminEmails: string[];
  subscription: {
    planCode: string; planName: string; status: string; currentPeriodEnd: string;
    maxStores: number; maxMonthlyOrders: number; priceMonthly: number; currency: string;
  } | null;
}
const tenants = ref<TenantRow[]>([]);
const creating = ref(false);
const clearing = ref(false);
const busyTenantId = ref('');
const newTenant = reactive({ tenantName: '', adminEmail: '', adminPassword: '', adminName: '' });

const STATUS_LABEL: Record<string, string> = {
  TRIALING: '试用中', ACTIVE: '正常', PAST_DUE: '已到期', SUSPENDED: '已停用', CLOSED: '已关闭',
};

async function loadSettings() {
  const { data } = await http.get('/platform/settings');
  settings.registrationEnabled = data.registrationEnabled;
  settings.seoTitle = data.seoTitle ?? '';
  settings.seoKeywords = data.seoKeywords ?? '';
  settings.seoDescription = data.seoDescription ?? '';
  smtp.host = data.smtpHost ?? '';
  smtp.port = data.smtpPort ?? 465;
  smtp.user = data.smtpUser ?? '';
  smtp.from = data.smtpFrom ?? '';
  smtp.configured = Boolean(data.smtpHost);
  smtp.pass = '';
}

async function loadTenants() {
  const { data } = await http.get('/platform/tenants');
  tenants.value = data;
}

onMounted(async () => {
  await Promise.all([loadSettings(), loadTenants(), loadPages()]);
});

async function saveRegistration() {
  try {
    await http.put('/platform/settings', { registrationEnabled: settings.registrationEnabled });
    ElMessage.success(settings.registrationEnabled ? '已开放自助注册' : '已关闭注册，登录需验证码，新租户由超管创建');
  } catch (e) {
    settings.registrationEnabled = !settings.registrationEnabled;
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

async function saveSettings() {
  savingSettings.value = true;
  try {
    await http.put('/platform/settings', {
      registrationEnabled: settings.registrationEnabled,
      seoTitle: settings.seoTitle || null,
      seoKeywords: settings.seoKeywords || null,
      seoDescription: settings.seoDescription || null,
    });
    ElMessage.success('网站标题与 SEO 已保存，登录页刷新后生效');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    savingSettings.value = false;
  }
}

async function saveSmtp() {
  savingSmtp.value = true;
  try {
    await http.put('/platform/settings', {
      smtpHost: smtp.host,
      smtpPort: Number(smtp.port) || 465,
      smtpUser: smtp.user,
      smtpFrom: smtp.from,
      ...(smtp.pass ? { smtpPass: smtp.pass } : {}),
    });
    ElMessage.success(smtp.host ? '系统邮箱已保存，可发测试邮件验证' : '已清除后台 SMTP 配置（回退 .env 或离线模式）');
    await loadSettings();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    savingSmtp.value = false;
  }
}

async function testSmtp() {
  testingSmtp.value = true;
  try {
    const { data } = await http.post('/platform/smtp-test');
    ElMessage.success(`测试邮件已发往 ${data.to}，请查收`);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    testingSmtp.value = false;
  }
}

async function createTenant() {
  if (newTenant.tenantName.trim().length < 2) {
    ElMessage.warning('租户名称至少 2 个字');
    return;
  }
  if (!newTenant.adminEmail || newTenant.adminPassword.length < 10) {
    ElMessage.warning('请填写管理员邮箱，密码至少 10 位');
    return;
  }
  creating.value = true;
  try {
    const { data } = await http.post('/platform/tenants', {
      tenantName: newTenant.tenantName.trim(),
      adminEmail: newTenant.adminEmail,
      adminPassword: newTenant.adminPassword,
      adminName: newTenant.adminName || undefined,
    });
    ElMessage.success(`租户「${data.tenant.name}」已创建，管理员 ${data.admin.email} 可直接登录`);
    newTenant.tenantName = '';
    newTenant.adminEmail = '';
    newTenant.adminPassword = '';
    newTenant.adminName = '';
    await loadTenants();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    creating.value = false;
  }
}

async function toggleTenant(row: TenantRow) {
  const suspend = row.status !== 'SUSPENDED';
  try {
    await ElMessageBox.confirm(
      suspend ? `停用「${row.name}」后，该租户所有成员将无法登录和使用系统。确定停用？` : `恢复「${row.name}」为正常状态？`,
      suspend ? '停用租户' : '启用租户',
      { confirmButtonText: '确定', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  busyTenantId.value = row.id;
  try {
    await http.patch(`/platform/tenants/${row.id}/status`, { status: suspend ? 'SUSPENDED' : 'ACTIVE' });
    ElMessage.success(suspend ? '已停用' : '已启用');
    await loadTenants();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    busyTenantId.value = '';
  }
}

async function editNote(row: TenantRow) {
  let value: string;
  try {
    const r = await ElMessageBox.prompt('给这个租户写个内部备注（只有超管能看到）', `备注「${row.name}」`, {
      confirmButtonText: '保存', cancelButtonText: '取消', inputValue: row.adminNote, inputType: 'textarea',
    });
    value = r.value ?? '';
  } catch {
    return;
  }
  try {
    await http.patch(`/platform/tenants/${row.id}/note`, { note: value });
    ElMessage.success('备注已保存');
    await loadTenants();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

async function adjustPeriod(row: TenantRow) {
  let value: string;
  try {
    const r = await ElMessageBox.prompt(
      '输入天数：正数=延长，负数=缩短。例如 30 表示加一个月，-7 表示减一周。没有订阅的租户会按免费版开一个周期。',
      `调整「${row.name}」服务期限`,
      { confirmButtonText: '确定', cancelButtonText: '取消', inputValue: '30', inputPattern: /^-?\d{1,4}$/, inputErrorMessage: '请输入整数天数' },
    );
    value = r.value;
  } catch {
    return;
  }
  busyTenantId.value = row.id;
  try {
    const { data } = await http.patch(`/platform/tenants/${row.id}/service-period`, { days: Number(value) });
    ElMessage.success(`服务期限已调整，到期时间：${new Date(data.currentPeriodEnd).toLocaleDateString()}`);
    await loadTenants();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    busyTenantId.value = '';
  }
}

async function removeTenant(row: TenantRow) {
  try {
    await ElMessageBox.confirm(
      `删除「${row.name}」会连带删除它的全部店铺、订单、商品等业务数据，且无法恢复！确定删除？`,
      '删除租户（危险操作）',
      { confirmButtonText: '确定删除', cancelButtonText: '取消', type: 'error' },
    );
  } catch {
    return;
  }
  busyTenantId.value = row.id;
  try {
    await http.delete(`/platform/tenants/${row.id}`);
    ElMessage.success('租户已删除');
    await loadTenants();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    busyTenantId.value = '';
  }
}

async function copyTenantId(id: string) {
  try {
    await navigator.clipboard.writeText(id);
    ElMessage.success('租户ID已复制：' + id);
  } catch {
    // 非安全上下文兜底
    const ta = document.createElement('textarea');
    ta.value = id;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    ElMessage.success('租户ID已复制：' + id);
  }
}

// ---------- 租户编辑（超管） ----------
const tenantEdit = reactive({ visible: false, id: '', name: '', adminNote: '', saving: false });
function openTenantEdit(row: TenantRow) {
  Object.assign(tenantEdit, { visible: true, id: row.id, name: row.name, adminNote: row.adminNote, saving: false });
}
async function saveTenantEdit() {
  if (tenantEdit.name.trim().length < 2) { ElMessage.warning('租户名称至少 2 个字'); return; }
  tenantEdit.saving = true;
  try {
    await http.patch(`/platform/tenants/${tenantEdit.id}`, { name: tenantEdit.name.trim(), adminNote: tenantEdit.adminNote });
    ElMessage.success('租户已更新');
    tenantEdit.visible = false;
    await loadTenants();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    tenantEdit.saving = false;
  }
}

// ---------- 官网内容（CMS）：导航菜单自定义 + 富文本编辑 + 发布 + 拖拽主次排序 + 在线留言 ----------
interface SitePageRow {
  id: string;
  slug: string;
  title: string;
  navLabel: string;
  navOrder: number;
  published: boolean;
  contentHtml: string;
  kind: string;
  guestbookEmail: string | null;
  parentId: string | null;
}
const sitePages = ref<SitePageRow[]>([]);
const pageDialog = reactive({
  visible: false,
  id: '',
  slug: '',
  title: '',
  navLabel: '',
  navOrder: 0,
  published: false,
  contentHtml: '',
  kind: 'CONTENT',
  guestbookEmail: '',
  parentId: null as string | null,
});
const savingPage = ref(false);
const msgDialog = reactive({ visible: false, title: '', rows: [] as Array<Record<string, unknown>> });

const topPages = computed(() => sitePages.value.filter((p) => !p.parentId).sort((a, b) => a.navOrder - b.navOrder));
function childrenOf(id: string) {
  return sitePages.value.filter((p) => p.parentId === id).sort((a, b) => a.navOrder - b.navOrder);
}

async function loadPages() {
  const { data } = await http.get('/platform/site-pages');
  sitePages.value = data;
}

function openPageCreate() {
  Object.assign(pageDialog, {
    visible: true, id: '', slug: '', title: '', navLabel: '',
    navOrder: (topPages.value.length + 1) * 10, published: false, contentHtml: '',
    kind: 'CONTENT', guestbookEmail: '', parentId: null,
  });
}

function openPageEdit(row: SitePageRow) {
  Object.assign(pageDialog, { visible: true, ...row, guestbookEmail: row.guestbookEmail ?? '', parentId: row.parentId ?? null });
}

async function savePage() {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(pageDialog.slug)) {
    ElMessage.warning('URL 短名只能用小写字母、数字、中划线，2-40 位，例如 about-us');
    return;
  }
  if (pageDialog.title.trim().length < 2) {
    ElMessage.warning('页面标题至少 2 个字');
    return;
  }
  savingPage.value = true;
  try {
    const body = {
      title: pageDialog.title.trim(),
      navLabel: pageDialog.navLabel.trim() || pageDialog.title.trim(),
      navOrder: Number(pageDialog.navOrder) || 0,
      published: pageDialog.published,
      contentHtml: pageDialog.contentHtml,
      kind: pageDialog.kind,
      guestbookEmail: pageDialog.guestbookEmail.trim() || undefined,
      parentId: pageDialog.parentId,
    };
    if (pageDialog.id) await http.patch(`/platform/site-pages/${pageDialog.id}`, body);
    else await http.post('/platform/site-pages', { slug: pageDialog.slug, ...body });
    ElMessage.success(pageDialog.published ? '已保存并发布，官网导航可见' : '已保存（未发布，官网不显示）');
    pageDialog.visible = false;
    await loadPages();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    savingPage.value = false;
  }
}

async function togglePublish(row: SitePageRow) {
  try {
    await http.patch(`/platform/site-pages/${row.id}`, { published: !row.published });
    ElMessage.success(!row.published ? '已发布，官网导航可见' : '已下线，官网不再显示');
    await loadPages();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

async function removePage(row: SitePageRow) {
  try {
    await ElMessageBox.confirm(`删除页面「${row.title}」？其子菜单与留言会一并删除，官网立即消失。`, '删除官网页面', {
      confirmButtonText: '确定删除', cancelButtonText: '取消', type: 'warning',
    });
  } catch {
    return;
  }
  try {
    await http.delete(`/platform/site-pages/${row.id}`);
    ElMessage.success('页面已删除');
    await loadPages();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

async function openMessages(row: SitePageRow) {
  const { data } = await http.get(`/platform/site-pages/${row.id}/messages`);
  msgDialog.rows = data;
  msgDialog.title = row.title;
  msgDialog.visible = true;
}

// ----- 拖拽：行上 1/4=排到它前面，下 1/4=排到它后面，中间=成为它的子菜单 -----
const dragId = ref('');
const dropHint = ref<{ id: string; mode: 'before' | 'after' | 'child' } | null>(null);

function onDragStart(row: SitePageRow) {
  dragId.value = row.id;
}
function onDragOver(e: DragEvent, row: SitePageRow) {
  if (!dragId.value || dragId.value === row.id) return;
  e.preventDefault();
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const ratio = (e.clientY - rect.top) / rect.height;
  const mode = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'child';
  dropHint.value = { id: row.id, mode };
}
function onDragLeave() {
  dropHint.value = null;
}
async function onDrop(e: DragEvent, row: SitePageRow) {
  e.preventDefault();
  const dragged = sitePages.value.find((p) => p.id === dragId.value);
  const mode = dropHint.value?.mode ?? 'after';
  dragId.value = '';
  dropHint.value = null;
  if (!dragged || dragged.id === row.id) return;
  let items: { id: string; parentId: string | null; navOrder: number }[];
  if (mode === 'child') {
    items = [{ id: dragged.id, parentId: row.id, navOrder: (childrenOf(row.id).length + 1) * 10 }];
  } else {
    const levelParent = row.parentId;
    const siblings = sitePages.value
      .filter((p) => (p.parentId ?? null) === (levelParent ?? null) && p.id !== dragged.id)
      .sort((a, b) => a.navOrder - b.navOrder);
    const idx = siblings.findIndex((p) => p.id === row.id);
    siblings.splice(mode === 'before' ? idx : idx + 1, 0, dragged);
    items = siblings.map((p, i) => ({ id: p.id, parentId: levelParent ?? null, navOrder: (i + 1) * 10 }));
  }
  try {
    await http.post('/platform/site-pages/reorder', { items });
    ElMessage.success(mode === 'child' ? `已挂到「${row.navLabel}」下面成为子菜单` : '顺序已调整');
    await loadPages();
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : String(err));
  }
}
async function promoteTop(row: SitePageRow) {
  try {
    await http.post('/platform/site-pages/reorder', {
      items: [{ id: row.id, parentId: null, navOrder: (topPages.value.length + 1) * 10 }],
    });
    ElMessage.success('已移回顶级菜单');
    await loadPages();
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  }
}

async function clearCache() {
  try {
    await ElMessageBox.confirm(
      '清空服务端应用缓存（不影响登录状态、队列任务与业务数据）。浏览器端缓存请在页面上按 Ctrl+F5 强制刷新。',
      '一键清空缓存',
      { confirmButtonText: '清空', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  clearing.value = true;
  try {
    const { data } = await http.post('/platform/clear-cache');
    ElMessage.success(`服务端缓存已清空（${data.deleted} 项）`);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e));
  } finally {
    clearing.value = false;
  }
}
</script>

<template>
  <div class="platform-page">
    <el-tabs v-model="activeTab" type="border-card">
      <el-tab-pane label="租户管理" name="tenants">
        <el-card class="block" shadow="never">
          <template #header>创建租户（注册关闭时的开户通道）</template>
          <el-form label-width="120px" class="create-form">
            <el-form-item label="租户名称" required>
              <el-input v-model="newTenant.tenantName" placeholder="例如：某某电商工作室（至少 2 个字）" />
            </el-form-item>
            <el-form-item label="管理员邮箱" required>
              <el-input v-model="newTenant.adminEmail" placeholder="租户管理员登录邮箱" />
            </el-form-item>
            <el-form-item label="初始密码" required>
              <el-input v-model="newTenant.adminPassword" type="password" show-password placeholder="至少 10 位，告知租户后建议自行修改" />
            </el-form-item>
            <el-form-item label="管理员姓名">
              <el-input v-model="newTenant.adminName" placeholder="选填" />
            </el-form-item>
            <el-button type="primary" :loading="creating" @click="createTenant">创建租户</el-button>
          </el-form>
        </el-card>

        <el-card class="block" shadow="never" style="margin-top: 16px">
          <template #header>租户列表（可停用 / 备注 / 调整服务期限 / 删除）</template>
          <el-table :data="tenants" size="small">
            <el-table-column label="租户ID" width="64">
              <template #default="{ row }">
                <span class="tid" title="点击复制租户ID" @click="copyTenantId(String(row.tenantNo))">{{ row.tenantNo }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="name" label="租户" min-width="110" />
            <el-table-column label="状态" width="70">
              <template #default="{ row }">
                <el-tag :type="row.status === 'ACTIVE' ? 'success' : row.status === 'SUSPENDED' ? 'danger' : 'warning'" size="small">
                  {{ STATUS_LABEL[row.status] ?? row.status }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="管理员邮箱" min-width="120">
              <template #default="{ row }">{{ row.adminEmails.join('、') || '—' }}</template>
            </el-table-column>
            <el-table-column label="服务明细" min-width="130">
              <template #default="{ row }">
                <template v-if="row.subscription">
                  <div>{{ row.subscription.planName }}（{{ row.subscription.priceMonthly }} {{ row.subscription.currency }}/月）</div>
                  <div class="tip" style="margin-left: 0">商城 {{ row.subscription.maxStores }} 个 ｜ 周期单量 {{ row.subscription.maxMonthlyOrders }}</div>
                </template>
                <span v-else class="tip" style="margin-left: 0">未开通（不限量）</span>
              </template>
            </el-table-column>
            <el-table-column label="到期时间" min-width="100" show-overflow-tooltip>
              <template #default="{ row }">
                <span v-if="row.subscription">{{ new Date(row.subscription.currentPeriodEnd).toLocaleString() }}</span>
                <span v-else class="tip" style="margin-left: 0">—</span>
              </template>
            </el-table-column>
            <el-table-column label="备注" min-width="70">
              <template #default="{ row }">{{ row.adminNote || '—' }}</template>
            </el-table-column>
            <el-table-column prop="memberCount" label="成员" width="50" />
            <el-table-column label="操作" min-width="170">
              <template #default="{ row }">
                <div class="tenant-ops">
                  <el-button size="small" :loading="busyTenantId === row.id" @click="toggleTenant(row)">
                    {{ row.status === 'SUSPENDED' ? '启用' : '停用' }}
                  </el-button>
                  <el-button size="small" type="primary" plain @click="openTenantEdit(row)">编辑</el-button>
                  <el-button size="small" @click="editNote(row)">备注</el-button>
                  <el-button size="small" :loading="busyTenantId === row.id" @click="adjustPeriod(row)">期限</el-button>
                  <el-button size="small" type="danger" :loading="busyTenantId === row.id" @click="removeTenant(row)">删除</el-button>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="网站与 SEO" name="seo">
        <el-card class="block" shadow="never">
          <template #header>网站标题 / 关键词 / 描述（显示在浏览器标签与搜索结果里）</template>
          <el-form label-width="120px">
            <el-form-item label="站点标题">
              <el-input v-model="settings.seoTitle" placeholder="例如：SupplyBridge 供应链自动推单平台" maxlength="120" show-word-limit />
            </el-form-item>
            <el-form-item label="关键词">
              <el-input v-model="settings.seoKeywords" placeholder="逗号分隔，例如：供应链,自动推单,1688,WooCommerce" maxlength="255" show-word-limit />
            </el-form-item>
            <el-form-item label="描述">
              <el-input v-model="settings.seoDescription" type="textarea" :rows="3" placeholder="一句话介绍站点，显示在搜索结果摘要中" maxlength="500" show-word-limit />
            </el-form-item>
          </el-form>
          <el-button type="primary" :loading="savingSettings" @click="saveSettings">保存设置</el-button>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="官网内容" name="site">
        <el-card class="block" shadow="never">
          <template #header>官网页面与导航菜单（输入域名看到的公开网站）</template>
          <p class="tip" style="margin: 0 0 12px">
            首页自动展示系统功能与套餐价格；这里加的页面会出现在官网顶部导航。
            按住行拖动：放到某行中间=成为它的子菜单，放到行上/下边缘=同级排序。「在线留言」页自带访客表单，留言自动发到你设置的邮箱（留空=系统邮箱）。
          </p>
          <el-button type="primary" size="small" @click="openPageCreate">新建页面</el-button>
          <div class="cms-list">
            <template v-for="top in topPages" :key="top.id">
              <div
                class="cms-row" :class="{ 'drop-before': dropHint?.id === top.id && dropHint.mode === 'before', 'drop-after': dropHint?.id === top.id && dropHint.mode === 'after', 'drop-child': dropHint?.id === top.id && dropHint.mode === 'child' }"
                draggable="true" @dragstart="onDragStart(top)" @dragover="onDragOver($event, top)" @dragleave="onDragLeave" @drop="onDrop($event, top)" @dragend="dragId = ''; dropHint = null"
              >
                <span class="grip" title="拖动排序 / 拖到别的行中间成为子菜单">⠿</span>
                <span class="cms-name">{{ top.navLabel }}<el-tag v-if="top.kind === 'GUESTBOOK'" size="small" type="warning" style="margin-left: 6px">留言</el-tag><el-tag v-else-if="top.kind === 'PRIVACY_POLICY'" size="small" type="success" style="margin-left: 6px">隐私政策</el-tag><el-tag v-else-if="top.kind === 'USER_AGREEMENT'" size="small" type="success" style="margin-left: 6px">用户协议</el-tag><el-tag v-else-if="top.kind === 'FOOTER'" size="small" type="info" style="margin-left: 6px">页脚</el-tag></span>
                <span class="cms-title">{{ top.title }}</span>
                <span class="cms-slug">{{ top.slug }}</span>
                <el-switch :model-value="top.published" @change="togglePublish(top)" />
                <span class="cms-ops">
                  <el-button size="small" @click="openPageEdit(top)">编辑</el-button>
                  <el-button v-if="top.kind === 'GUESTBOOK'" size="small" @click="openMessages(top)">留言</el-button>
                  <el-button size="small" type="danger" @click="removePage(top)">删除</el-button>
                </span>
              </div>
              <div
                v-for="ch in childrenOf(top.id)" :key="ch.id"
                class="cms-row child" :class="{ 'drop-before': dropHint?.id === ch.id && dropHint.mode === 'before', 'drop-after': dropHint?.id === ch.id && dropHint.mode === 'after', 'drop-child': dropHint?.id === ch.id && dropHint.mode === 'child' }"
                draggable="true" @dragstart="onDragStart(ch)" @dragover="onDragOver($event, ch)" @dragleave="onDragLeave" @drop="onDrop($event, ch)" @dragend="dragId = ''; dropHint = null"
              >
                <span class="grip" title="拖动排序">⠿</span>
                <span class="cms-name">└ {{ ch.navLabel }}<el-tag v-if="ch.kind === 'GUESTBOOK'" size="small" type="warning" style="margin-left: 6px">留言</el-tag><el-tag v-else-if="ch.kind === 'PRIVACY_POLICY'" size="small" type="success" style="margin-left: 6px">隐私政策</el-tag><el-tag v-else-if="ch.kind === 'USER_AGREEMENT'" size="small" type="success" style="margin-left: 6px">用户协议</el-tag><el-tag v-else-if="ch.kind === 'FOOTER'" size="small" type="info" style="margin-left: 6px">页脚</el-tag></span>
                <span class="cms-title">{{ ch.title }}</span>
                <span class="cms-slug">{{ ch.slug }}</span>
                <el-switch :model-value="ch.published" @change="togglePublish(ch)" />
                <span class="cms-ops">
                  <el-button size="small" @click="openPageEdit(ch)">编辑</el-button>
                  <el-button v-if="ch.kind === 'GUESTBOOK'" size="small" @click="openMessages(ch)">留言</el-button>
                  <el-button size="small" @click="promoteTop(ch)">升顶级</el-button>
                  <el-button size="small" type="danger" @click="removePage(ch)">删除</el-button>
                </span>
              </div>
            </template>
            <p v-if="!sitePages.length" class="tip">还没有页面，点「新建页面」开始。</p>
          </div>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="系统邮箱" name="smtp">
        <el-card class="block" shadow="never">
          <template #header>
            系统邮箱（平台发件 SMTP）
            <el-tag v-if="smtp.configured" type="success" size="small" style="margin-left: 8px">已配置</el-tag>
            <el-tag v-else type="info" size="small" style="margin-left: 8px">未配置（离线模式）</el-tag>
          </template>
          <p class="tip" style="margin: 0 0 12px">
            全平台共用一个发件邮箱，用于给租户发邮箱验证码等平台邮件；租户无需自行配置。
            例：QQ 邮箱 smtp.qq.com / 465 / 你的邮箱 / 授权码。密码加密存储；留空保存 host 可清除配置回退 .env。
          </p>
          <el-form label-width="120px" class="create-form">
            <el-form-item label="SMTP 服务器">
              <el-input v-model="smtp.host" placeholder="如 smtp.qq.com（清空则停用后台配置）" />
            </el-form-item>
            <el-form-item label="端口">
              <el-input v-model.number="smtp.port" placeholder="465（SSL）或 587" />
            </el-form-item>
            <el-form-item label="发件邮箱账号">
              <el-input v-model="smtp.user" placeholder="如 noreply@你的域名.com" />
            </el-form-item>
            <el-form-item label="密码/授权码">
              <el-input v-model="smtp.pass" type="password" show-password :placeholder="smtp.configured ? '已保存，留空则不修改' : 'SMTP 密码或授权码'" />
            </el-form-item>
            <el-form-item label="发件人显示">
              <el-input v-model="smtp.from" placeholder="选填，默认同发件邮箱账号" />
            </el-form-item>
            <el-button type="primary" :loading="savingSmtp" @click="saveSmtp">保存系统邮箱</el-button>
            <el-button :loading="testingSmtp" @click="testSmtp">发测试邮件到我邮箱</el-button>
          </el-form>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="注册与安全" name="registration">
        <el-card class="block" shadow="never">
          <template #header>开放自助注册</template>
          <el-form label-width="120px">
            <el-form-item label="自助注册开关">
              <el-switch v-model="settings.registrationEnabled" @change="saveRegistration" />
              <span class="tip">
                {{ settings.registrationEnabled
                  ? '登录页显示「登录 / 注册租户」两个入口，任何人可自助开户。'
                  : '登录页仅一个登录表单（超管与租户共用）+ 图形验证码；新租户只能由超管在「租户管理」里创建，防滥注册。' }}
              </span>
            </el-form-item>
          </el-form>
        </el-card>
      </el-tab-pane>

      <el-tab-pane label="缓存维护" name="cache">
        <el-card class="block" shadow="never">
          <template #header>缓存维护</template>
          <p class="tip">清空服务端应用缓存（Redis 缓存命名空间），不影响登录状态、限流、队列任务与业务数据。</p>
          <el-button type="warning" :loading="clearing" @click="clearCache">一键清空缓存</el-button>
        </el-card>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="tenantEdit.visible" title="编辑租户" width="480px" :close-on-click-modal="false" :close-on-press-escape="false">
      <el-form label-width="90px">
        <el-form-item label="租户名称" required>
          <el-input v-model="tenantEdit.name" maxlength="80" />
        </el-form-item>
        <el-form-item label="内部备注">
          <el-input v-model="tenantEdit.adminNote" type="textarea" :rows="3" maxlength="500" placeholder="只有超管能看到" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="tenantEdit.visible = false">取消</el-button>
        <el-button type="primary" :loading="tenantEdit.saving" @click="saveTenantEdit">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="pageDialog.visible" :title="pageDialog.id ? '编辑官网页面' : '新建官网页面'" width="720px" top="6vh" :close-on-click-modal="false" :close-on-press-escape="false">
      <el-form label-width="100px">
        <el-form-item label="URL 短名" required>
          <el-input v-model="pageDialog.slug" :disabled="Boolean(pageDialog.id)" placeholder="如 about-us（创建后不可改）" />
        </el-form-item>
        <el-form-item label="页面标题" required>
          <el-input v-model="pageDialog.title" placeholder="如：关于我们 / 服务条款 / 新手指南" maxlength="80" />
        </el-form-item>
        <el-form-item label="导航名称">
          <el-input v-model="pageDialog.navLabel" placeholder="留空则用页面标题" maxlength="20" />
        </el-form-item>
        <el-form-item label="导航顺序">
          <el-input v-model.number="pageDialog.navOrder" placeholder="数字越小越靠前" />
        </el-form-item>
        <el-form-item label="页面类型">
          <el-select v-model="pageDialog.kind" style="width: 220px">
            <el-option label="内容页（富文本）" value="CONTENT" />
            <el-option label="在线留言（表单+邮件）" value="GUESTBOOK" />
            <el-option label="页脚（官网底部自定义内容）" value="FOOTER" />
            <el-option label="隐私政策（注册/付款必勾，每类仅一个）" value="PRIVACY_POLICY" />
            <el-option label="用户协议（注册/付款必勾，每类仅一个）" value="USER_AGREEMENT" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="pageDialog.kind === 'GUESTBOOK'" label="接收邮箱">
          <el-input v-model="pageDialog.guestbookEmail" placeholder="留空=自动用系统邮箱；可填独立邮箱方便以后更换" />
        </el-form-item>
        <el-form-item label="父菜单">
          <el-select v-model="pageDialog.parentId" clearable placeholder="顶级菜单" style="width: 200px">
            <el-option v-for="p in topPages.filter((x) => x.id !== pageDialog.id)" :key="p.id" :label="p.navLabel" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="立即发布">
          <el-switch v-model="pageDialog.published" />
          <span class="tip">关闭=仅保存草稿，官网不显示</span>
        </el-form-item>
        <el-form-item label="页面内容">
          <RichTextEditor v-model="pageDialog.contentHtml" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="pageDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="savingPage" @click="savePage">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="msgDialog.visible" :title="`「${msgDialog.title}」的访客留言`" width="640px">
      <el-table :data="msgDialog.rows" size="small" max-height="420">
        <el-table-column prop="name" label="称呼" width="100" />
        <el-table-column prop="contact" label="联系方式" width="140" />
        <el-table-column prop="content" label="留言内容" min-width="200" show-overflow-tooltip />
        <el-table-column label="邮件" width="70">
          <template #default="{ row }">{{ row.mailed ? '已发' : '未发' }}</template>
        </el-table-column>
        <el-table-column label="时间" width="150">
          <template #default="{ row }">{{ new Date(row.createdAt as string).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
      <p class="tip">「未发」=留言已存进系统但邮件没发出去（系统邮箱未配置或发送失败），配置好系统邮箱后新留言会自动发。</p>
    </el-dialog>
  </div>
</template>

<style scoped>
.platform-page { display: grid; gap: 16px; }
/* 关键：grid 子项默认 min-width:auto 会被表格内容撑开，
   与 el-table 的宽度测量形成反馈循环导致横向无限变宽；置 0 断开循环 */
.platform-page > * { min-width: 0; }
.platform-page :deep(.el-tabs__content) { min-width: 0; overflow: hidden; }
.platform-page :deep(.el-card) { min-width: 0; }
.block { width: 100%; }
.tip { margin-left: 12px; color: #909399; font-size: 12px; }
.create-form { max-width: 560px; }
/* 操作按钮允许换行，表格整体不产生横向滚动，状态标签始终紧跟租户名 */
.tenant-ops { display: flex; flex-wrap: wrap; gap: 4px; }
.tenant-ops .el-button + .el-button { margin-left: 0; }
.tid { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: #606266; cursor: pointer; }
.tid:hover { color: var(--sb-accent); text-decoration: underline; }
/* 官网页面拖拽列表 */
.cms-list { margin-top: 12px; display: grid; gap: 4px; }
.cms-row {
  display: flex; align-items: center; gap: 10px; padding: 6px 8px;
  border: 1px solid var(--sb-hairline); border-radius: var(--sb-radius-btn); background: var(--sb-surface);
}
.cms-row.child { margin-left: 28px; }
.cms-row.drop-before { border-top: 2px solid var(--sb-accent); }
.cms-row.drop-after { border-bottom: 2px solid var(--sb-accent); }
.cms-row.drop-child { background: var(--sb-surface-soft); box-shadow: inset 0 0 0 2px var(--sb-accent); }
.grip { cursor: grab; color: var(--sb-muted); user-select: none; }
.cms-name { font-weight: 600; color: var(--sb-ink); min-width: 110px; }
.cms-title { color: var(--sb-body); font-size: 13px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cms-slug { font-family: var(--sb-font-mono); font-size: 12px; color: var(--sb-muted); }
.cms-ops { display: flex; gap: 4px; }
.cms-ops .el-button + .el-button { margin-left: 0; }
</style>