<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { sanitizeHtml } from '../utils/sanitize';

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>();

const editor = ref<HTMLDivElement | null>(null);

onMounted(() => {
  if (editor.value) editor.value.innerHTML = sanitizeHtml(props.modelValue || '');
});

watch(
  () => props.modelValue,
  (v) => {
    if (editor.value && editor.value.innerHTML !== v) editor.value.innerHTML = sanitizeHtml(v || '');
  },
);

function emitChange() {
  emit('update:modelValue', editor.value?.innerHTML ?? '');
}

function exec(command: string, value?: string) {
  editor.value?.focus();
  document.execCommand(command, false, value);
  emitChange();
}

async function insertLink() {
  let url = '';
  try {
    const r = await ElMessageBox.prompt('链接地址（https:// 开头）', '插入链接', {
      confirmButtonText: '插入',
      cancelButtonText: '取消',
      inputPattern: /^https?:\/\/.+/,
      inputErrorMessage: '请输入 http(s) 链接',
    });
    url = r.value;
  } catch {
    return;
  }
  exec('createLink', url);
}

const tools: { label: string; title: string; run: () => void }[] = [
  { label: 'B', title: '加粗', run: () => exec('bold') },
  { label: 'I', title: '斜体', run: () => exec('italic') },
  { label: 'U', title: '下划线', run: () => exec('underline') },
  { label: 'H2', title: '大标题', run: () => exec('formatBlock', '<h2>') },
  { label: 'H3', title: '小标题', run: () => exec('formatBlock', '<h3>') },
  { label: '正文', title: '恢复正文段落', run: () => exec('formatBlock', '<p>') },
  { label: '• 列表', title: '无序列表', run: () => exec('insertUnorderedList') },
  { label: '1. 列表', title: '有序列表', run: () => exec('insertOrderedList') },
  { label: '引用', title: '引用块', run: () => exec('formatBlock', '<blockquote>') },
  { label: '链接', title: '插入链接', run: () => void insertLink() },
  { label: '清除格式', title: '清除选中文字格式', run: () => exec('removeFormat') },
];
</script>

<template>
  <div class="rte">
    <div class="rte-bar">
      <button v-for="t in tools" :key="t.label" type="button" :title="t.title" @mousedown.prevent @click="t.run">
        {{ t.label }}
      </button>
    </div>
    <div ref="editor" class="rte-body" contenteditable="true" @input="emitChange" @blur="emitChange"></div>
    <p class="rte-tip">选中文字后点上面按钮加格式；内容保存后需要打开「发布」开关才会显示在官网。</p>
  </div>
</template>

<style scoped>
.rte { border: 1px solid var(--sb-hairline); border-radius: var(--sb-radius-btn); background: var(--sb-surface); }
.rte-bar { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px; border-bottom: 1px solid var(--sb-hairline); background: var(--sb-surface-soft); }
.rte-bar button {
  border: 1px solid var(--sb-hairline); background: var(--sb-surface); color: var(--sb-body);
  border-radius: 4px; padding: 2px 8px; font-size: 12px; cursor: pointer;
}
.rte-bar button:hover { color: var(--sb-accent); border-color: var(--sb-accent); }
.rte-body { min-height: 220px; max-height: 420px; overflow: auto; padding: 12px; outline: none; color: var(--sb-body); line-height: 1.7; }
.rte-body :deep(h2) { font-size: 20px; margin: 12px 0 6px; color: var(--sb-ink); }
.rte-body :deep(h3) { font-size: 16px; margin: 10px 0 4px; color: var(--sb-ink); }
.rte-body :deep(blockquote) { border-left: 3px solid var(--sb-accent); margin: 8px 0; padding: 4px 12px; color: var(--sb-muted); }
.rte-tip { margin: 0; padding: 6px 10px; font-size: 12px; color: var(--sb-muted); border-top: 1px dashed var(--sb-hairline); }
</style>