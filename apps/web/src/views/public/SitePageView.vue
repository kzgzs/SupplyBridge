<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { http } from '../../api/http';
import { sanitizeHtml } from '../../utils/sanitize';

const route = useRoute();
const page = ref<{ title: string; contentHtml: string; updatedAt: string } | null>(null);
const error = ref('');
const loading = ref(false);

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
.content :deep(img) { max-width: 100%; }
.state { color: var(--sb-muted); text-align: center; padding: 48px 0; }
.updated { margin-top: 32px; font-size: 12px; color: var(--sb-muted); }
</style>