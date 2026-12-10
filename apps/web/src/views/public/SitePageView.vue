<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { http } from '../../api/http';
import { sanitizeHtml } from '../../utils/sanitize';

const route = useRoute();
const page = ref<{ title: string; contentHtml: string; updatedAt: string; kind: string } | null>(null);
const error = ref('');
const loading = ref(false);

// 在线留言表单（仅 kind=GUESTBOOK 的页面显示）
const msg = ref({ name: '', contact: '', content: '' });
const sending = ref(false);
async function sendMsg() {
  if (!msg.value.name.trim() || !msg.value.contact.trim() || !msg.value.content.trim()) {
    ElMessage.warning('称呼、联系方式、留言内容都要填');
    return;
  }
  sending.value = true;
  try {
    const { data: r } = await http.post(`/public/site/pages/${route.params.slug}/messages`, { ...msg.value });
    ElMessage.success(r.mailed ? '留言已提交，站长会尽快联系你' : '留言已提交（邮件通道未配置，站长可在后台查看）');
    msg.value = { name: '', contact: '', content: '' };
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '提交失败，请稍后再试');
  } finally {
    sending.value = false;
  }
}

async function load() {
  loading.value = true;
  error.value = '';
  page.value = null;
  try {
    const { data } = await http.get(`/public/site/pages/${route.params.slug}`);
    page.value = { ...data, contentHtml: sanitizeHtml(data.contentHtml ?? '') };
    document.title = `${data.title} - SupplyBridge`;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '页面加载失败';
  } finally {
    loading.value = false;
  }
}

watch(() => route.params.slug, load, { immediate: true });
</script>

<template>
  <article class="site-page">
    <p v-if="loading" class="state">加载中…</p>
    <p v-else-if="error" class="state">{{ error }}</p>
    <template v-else-if="page">
      <h1>{{ page.title }}</h1>
      <div class="content" v-html="page.contentHtml"></div>
      <section v-if="page.kind === 'GUESTBOOK'" class="gb">
        <h2>给我们留言</h2>
        <p class="gb-tip">留下你的称呼和联系方式，站长收到邮件后会尽快回复你。</p>
        <div class="gb-row">
          <input v-model="msg.name" maxlength="50" placeholder="怎么称呼你 *" />
          <input v-model="msg.contact" maxlength="100" placeholder="微信 / QQ / 邮箱 / 电话 *" />
        </div>
        <textarea v-model="msg.content" maxlength="2000" rows="5" placeholder="想咨询或合作的内容 *"></textarea>
        <button class="gb-btn" :disabled="sending" @click="sendMsg">{{ sending ? '提交中…' : '提交留言' }}</button>
      </section>
      <p class="updated">更新于 {{ new Date(page.updatedAt).toLocaleDateString() }}</p>
    </template>
  </article>
</template>

<style scoped>
.site-page { max-width: 800px; margin: 0 auto; padding: 56px 24px; }
.site-page h1 { font-size: 32px; margin: 0 0 24px; }
.content { line-height: 1.8; font-size: 15px; color: var(--sb-body); }
.content :deep(h2) { font-size: 22px; margin: 24px 0 10px; color: var(--sb-ink); }
.content :deep(h3) { font-size: 17px; margin: 18px 0 8px; color: var(--sb-ink); }
.content :deep(blockquote) { border-left: 3px solid var(--sb-accent); margin: 12px 0; padding: 6px 14px; color: var(--sb-muted); }
.content :deep(a) { color: var(--sb-accent); }
.content :deep(img), .content :deep(video) { max-width: 100%; }
.gb { margin-top: 36px; border: 1px solid var(--sb-hairline); border-radius: var(--sb-radius-card); padding: 20px; background: var(--sb-surface); }
.gb h2 { font-size: 20px; margin: 0 0 6px; }
.gb-tip { color: var(--sb-muted); font-size: 13px; margin: 0 0 14px; }
.gb-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px; }
.gb input, .gb textarea {
  width: 100%; border: 1px solid var(--sb-hairline); border-radius: var(--sb-radius-btn);
  padding: 8px 10px; font-size: 14px; background: var(--sb-canvas); color: var(--sb-body); font-family: inherit;
}
.gb textarea { resize: vertical; }
.gb-btn {
  margin-top: 12px; background: var(--sb-accent); color: #fff; border: 0; cursor: pointer;
  border-radius: var(--sb-radius-btn); padding: 9px 22px; font-size: 14px;
}
.gb-btn:disabled { opacity: 0.6; }
.state { color: var(--sb-muted); text-align: center; padding: 48px 0; }
.updated { margin-top: 32px; font-size: 12px; color: var(--sb-muted); }
</style>