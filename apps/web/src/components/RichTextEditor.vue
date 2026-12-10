<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { sanitizeHtml } from '../utils/sanitize';

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>();

const editor = ref<HTMLDivElement | null>(null);
const color = ref('#cc785c');
const size = ref('3');
const iconOpen = ref(false);

/** 常用小图标库（emoji _unicode，零依赖、跨平台可显示） */
const ICONS = ['✅', '❌', '⚠️', '🔔', '📦', '', '💰', '📈', '📉', '', '🛒', '🏬', '🤝', '', '⭐', '❤️', '👍', '', '🔥', '⚡', '🔒', '🔑', '️', '️', '📞', '✉️', '💬', '📝', '', '📅', '⏰', '🚚', '✈️', '🌐', '💻', '', '🎯', '🎁', '', '🏆', '💡', '🔍', '️', '🗑️', '➡️', '⬅️', '⬆️', '⬇️'];

onMounted(() => {
  if (editor.value) editor.value.innerHTML = sanitizeHtml(props.modelValue || '');
  document.execCommand('styleWithCSS', false, 'true');
  editor.value?.addEventListener('click', onEditorClick);
});

watch(
  () => props.modelValue,
  (v) => {
    if (editor.value && editor.value.innerHTML !== v) editor.value.innerHTML = sanitizeHtml(v || '');
  },
);

function emitChange() {
  if (!editor.value) return;
  // 拖拽手柄是编辑器辅助元素，不进内容 HTML
  const h = handle;
  h?.remove();
  const html = editor.value.innerHTML;
  if (h) editor.value.appendChild(h);
  emit('update:modelValue', html);
}

function exec(command: string, value?: string) {
  editor.value?.focus();
  document.execCommand(command, false, value);
  emitChange();
}

async function promptUrl(title: string): Promise<string | null> {
  try {
    const r = await ElMessageBox.prompt('外链地址（https:// 开头）', title, {
      confirmButtonText: '插入', cancelButtonText: '取消',
      inputPattern: /^https?:\/\/.+/, inputErrorMessage: '请输入 http(s) 链接',
    });
    return r.value;
  } catch {
    return null;
  }
}

async function insertLink() {
  const url = await promptUrl('插入链接');
  if (!url) return;
  let newTab = false;
  try {
    await ElMessageBox.confirm('链接在新标签页打开？', '打开方式', {
      confirmButtonText: '新页面打开', cancelButtonText: '当前页打开', distinguishCancelAndClose: true,
    });
    newTab = true;
  } catch (action) {
    if (action !== 'cancel') return;
  }
  exec('insertHTML', `<a href="${url}"${newTab ? ' target="_blank" rel="noopener"' : ''}>${url}</a>`);
}

async function insertImage() {
  const url = await promptUrl('插入图片外链');
  if (!url) return;
  exec('insertHTML', `<img src="${url}" alt="" style="width:320px;max-width:100%">`);
}

async function insertVideo() {
  const url = await promptUrl('插入视频外链（mp4 等直链）');
  if (!url) return;
  exec('insertHTML', `<video controls preload="metadata" src="${url}" style="width:480px;max-width:100%"></video>`);
}

function insertIcon(ic: string) {
  iconOpen.value = false;
  exec('insertText', ic);
}

// ----- 图片/视频鼠标拖拽改大小：点媒体出现右下角手柄，拖手柄调宽度 -----
let handle: HTMLDivElement | null = null;
let target: HTMLElement | null = null;

function removeHandle() {
  handle?.remove();
  handle = null;
  target = null;
}

function onEditorClick(e: MouseEvent) {
  const el = e.target as HTMLElement;
  if (el.tagName === 'IMG' || el.tagName === 'VIDEO') {
    removeHandle();
    target = el;
    handle = document.createElement('div');
    handle.className = 'rte-handle';
    handle.title = '拖动调整大小';
    editor.value?.appendChild(handle);
    placeHandle();
    handle.addEventListener('mousedown', startResize);
  } else if (!el.classList.contains('rte-handle')) {
    removeHandle();
  }
}

function placeHandle() {
  if (!handle || !target || !editor.value) return;
  const er = editor.value.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  handle.style.left = `${tr.right - er.left - 10}px`;
  handle.style.top = `${tr.bottom - er.top - 10}px`;
}

function startResize(e: MouseEvent) {
  e.preventDefault();
  e.stopPropagation();
  if (!target) return;
  const startX = e.clientX;
  const startW = target.getBoundingClientRect().width;
  const move = (ev: MouseEvent) => {
    if (!target) return;
    const w = Math.max(60, startW + (ev.clientX - startX));
    target.style.width = `${Math.round(w)}px`;
    placeHandle();
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    emitChange();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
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
  { label: '链接', title: '插入链接（可选新页面打开）', run: () => void insertLink() },
  { label: '图片', title: '插入图片外链（可拖拽改大小）', run: () => void insertImage() },
  { label: '视频', title: '插入视频外链（可拖拽改大小）', run: () => void insertVideo() },
  { label: '清除格式', title: '清除选中文字格式', run: () => exec('removeFormat') },
];
</script>

<template>
  <div class="rte">
    <div class="rte-bar">
      <button v-for="t in tools" :key="t.label" type="button" :title="t.title" @mousedown.prevent @click="t.run">
        {{ t.label }}
      </button>
      <label class="rte-color" title="文字颜色">
        色<input type="color" :value="color" @input="color = ($event.target as HTMLInputElement).value; exec('foreColor', color)" />
      </label>
      <select v-model="size" class="rte-size" title="文字大小" @mousedown.stop @change="exec('fontSize', size)">
        <option value="1">小 10px</option>
        <option value="2">13px</option>
        <option value="3">正常 16px</option>
        <option value="4">18px</option>
        <option value="5">24px</option>
        <option value="6">32px</option>
        <option value="7">特大 48px</option>
      </select>
      <el-popover v-model:visible="iconOpen" placement="bottom" :width="260" trigger="click">
        <template #reference>
          <button type="button" title="常用小图标库" @mousedown.prevent>图标</button>
        </template>
        <div class="icon-grid">
          <span v-for="ic in ICONS" :key="ic" class="icon-cell" @click="insertIcon(ic)">{{ ic }}</span>
        </div>
      </el-popover>
    </div>
    <div ref="editor" class="rte-body" contenteditable="true" @input="emitChange" @blur="emitChange"></div>
    <p class="rte-tip">选中文字后点按钮加格式；点图片/视频出现右下角手柄，拖动即可改大小；内容保存后需打开「发布」开关才上官网。</p>
  </div>
</template>

<style scoped>
.rte { border: 1px solid var(--sb-hairline); border-radius: var(--sb-radius-btn); background: var(--sb-surface); }
.rte-bar { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px; border-bottom: 1px solid var(--sb-hairline); background: var(--sb-surface-soft); align-items: center; }
.rte-bar button {
  border: 1px solid var(--sb-hairline); background: var(--sb-surface); color: var(--sb-body);
  border-radius: 4px; padding: 2px 8px; font-size: 12px; cursor: pointer;
}
.rte-bar button:hover { color: var(--sb-accent); border-color: var(--sb-accent); }
.rte-color { display: inline-flex; align-items: center; gap: 2px; font-size: 12px; color: var(--sb-body); cursor: pointer; }
.rte-color input { width: 22px; height: 22px; padding: 0; border: 1px solid var(--sb-hairline); border-radius: 4px; background: none; cursor: pointer; }
.rte-size { font-size: 12px; border: 1px solid var(--sb-hairline); border-radius: 4px; background: var(--sb-surface); color: var(--sb-body); padding: 2px; }
.icon-grid { display: grid; grid-template-columns: repeat(8, 1fr); gap: 2px; }
.icon-cell { cursor: pointer; text-align: center; font-size: 16px; padding: 2px; border-radius: 4px; }
.icon-cell:hover { background: var(--sb-surface-soft); }
.rte-body { position: relative; min-height: 220px; max-height: 420px; overflow: auto; padding: 12px; outline: none; color: var(--sb-body); line-height: 1.7; }
.rte-body :deep(h2) { font-size: 20px; margin: 12px 0 6px; color: var(--sb-ink); }
.rte-body :deep(h3) { font-size: 16px; margin: 10px 0 4px; color: var(--sb-ink); }
.rte-body :deep(blockquote) { border-left: 3px solid var(--sb-accent); margin: 8px 0; padding: 4px 12px; color: var(--sb-muted); }
.rte-body :deep(img), .rte-body :deep(video) { max-width: 100%; border-radius: 4px; }
.rte-body :deep(.rte-handle) {
  position: absolute; width: 12px; height: 12px; background: var(--sb-accent);
  border: 2px solid #fff; border-radius: 3px; cursor: nwse-resize; z-index: 5;
}
.rte-tip { margin: 0; padding: 6px 10px; font-size: 12px; color: var(--sb-muted); border-top: 1px dashed var(--sb-hairline); }
</style>