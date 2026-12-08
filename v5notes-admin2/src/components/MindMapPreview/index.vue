<template>
  <div class="mindmap-preview" :class="{ 'is-dark': isDark }">
    <template v-if="parseResult.ok">
      <div v-loading="initializing" class="mindmap-stage">
        <div ref="canvasRef" class="mindmap-canvas" />
        <div v-if="!initializing" class="mindmap-toolbar">
          <el-tooltip :content="$t('file.preview.mindmap.zoomOut')" placement="top">
            <button type="button" class="mindmap-tool-btn" :aria-label="$t('file.preview.mindmap.zoomOut')" @click="zoomOut">
              <el-icon><ZoomOut /></el-icon>
            </button>
          </el-tooltip>
          <el-tooltip :content="$t('file.preview.mindmap.resetZoom')" placement="top">
            <button type="button" class="mindmap-tool-btn mindmap-tool-zoom" :aria-label="$t('file.preview.mindmap.resetZoom')" @click="resetZoom">
              {{ zoomPercent }}%
            </button>
          </el-tooltip>
          <el-tooltip :content="$t('file.preview.mindmap.zoomIn')" placement="top">
            <button type="button" class="mindmap-tool-btn" :aria-label="$t('file.preview.mindmap.zoomIn')" @click="zoomIn">
              <el-icon><ZoomIn /></el-icon>
            </button>
          </el-tooltip>
          <span class="mindmap-tool-divider" />
          <el-tooltip :content="$t('file.preview.mindmap.fitView')" placement="top">
            <button type="button" class="mindmap-tool-btn" :aria-label="$t('file.preview.mindmap.fitView')" @click="fitView">
              <el-icon><FullScreen /></el-icon>
            </button>
          </el-tooltip>
          <el-tooltip :content="$t('file.preview.mindmap.expandAll')" placement="top">
            <button type="button" class="mindmap-tool-btn" :aria-label="$t('file.preview.mindmap.expandAll')" @click="expandAll">
              <el-icon><Plus /></el-icon>
            </button>
          </el-tooltip>
          <el-tooltip :content="$t('file.preview.mindmap.collapseAll')" placement="top">
            <button type="button" class="mindmap-tool-btn" :aria-label="$t('file.preview.mindmap.collapseAll')" @click="collapseAll">
              <el-icon><Minus /></el-icon>
            </button>
          </el-tooltip>
        </div>
      </div>
    </template>

    <el-empty v-else-if="parseError === 'empty'" :description="$t('file.preview.emptyText')" />

    <div v-else class="mindmap-fallback">
      <el-alert
        :title="$t('file.preview.mindmap.parseError', { reason: parseError })"
        type="warning"
        :closable="false"
        show-icon
        class="mindmap-fallback-alert"
      />
      <pre class="mindmap-fallback-code">{{ content }}</pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { FullScreen, Minus, Plus, ZoomIn, ZoomOut } from '@element-plus/icons-vue';
import { useThemeMode } from '@/composables/useThemeMode';
import { buildMindMapThemeBundle, parseMindMapContent, type MindMapDocument } from '@/utils/mindMap';

const props = defineProps<{
  content: string;
}>();

const { resolved } = useThemeMode();
const isDark = computed(() => resolved.value === 'dark');
const parseResult = computed(() => parseMindMapContent(props.content));
const parseError = computed(() => {
  const res = parseResult.value;
  return 'error' in res ? res.error : '';
});

const canvasRef = ref<HTMLElement | null>(null);
const initializing = ref(false);
const zoomPercent = ref(100);

let mindMapInstance: any = null;
let resizeObserver: ResizeObserver | null = null;
let resizeTimer: ReturnType<typeof setTimeout> | null = null;
let renderSeq = 0;
let currentDoc: MindMapDocument | null = null;
let pluginRegistered = false;

const destroyMindMap = () => {
  if (resizeTimer) {
    clearTimeout(resizeTimer);
    resizeTimer = null;
  }
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (mindMapInstance) {
    try {
      mindMapInstance.destroy();
    } catch {
      /* ignore cleanup errors */
    }
    mindMapInstance = null;
  }
  if (canvasRef.value) {
    canvasRef.value.innerHTML = '';
  }
  currentDoc = null;
};

const fitView = () => {
  mindMapInstance?.view?.fit?.();
};

const zoomIn = () => {
  mindMapInstance?.view?.enlarge?.();
};

const zoomOut = () => {
  mindMapInstance?.view?.narrow?.();
};

const resetZoom = () => {
  mindMapInstance?.view?.setScale?.(1);
};

const expandAll = () => {
  mindMapInstance?.execCommand?.('EXPAND_ALL');
  requestAnimationFrame(() => fitView());
};

const collapseAll = () => {
  mindMapInstance?.execCommand?.('UNEXPAND_TO_LEVEL', 1);
  requestAnimationFrame(() => fitView());
};

const applyTheme = () => {
  if (!mindMapInstance || !currentDoc) return;
  const bundle = buildMindMapThemeBundle(isDark.value, currentDoc.theme.template);
  mindMapInstance.opt.rainbowLinesConfig = {
    open: bundle.rainbowLines.open,
    colorsList: [...bundle.rainbowLines.colorsList]
  };
  mindMapInstance.opt.alwaysShowExpandBtn = bundle.expandBtn.alwaysShowExpandBtn;
  mindMapInstance.opt.expandBtnSize = bundle.expandBtn.expandBtnSize;
  mindMapInstance.opt.expandBtnStyle = { ...bundle.expandBtn.expandBtnStyle };
  mindMapInstance.opt.expandBtnIcon = { ...bundle.expandBtn.expandBtnIcon };
  if (bundle.id === 'markmap') {
    mindMapInstance.setThemeConfig({ ...bundle.themeConfig, ...currentDoc.theme.config }, true);
    mindMapInstance.reRender();
  } else {
    mindMapInstance.setThemeConfig({
      ...bundle.themeConfig,
      ...currentDoc.theme.config
    });
  }
};

const mountMindMap = async () => {
  const seq = ++renderSeq;
  destroyMindMap();
  zoomPercent.value = 100;

  const parsed = parseResult.value;
  if (!parsed.ok) {
    initializing.value = false;
    return;
  }

  initializing.value = true;
  await nextTick();
  if (seq !== renderSeq || !canvasRef.value) {
    initializing.value = false;
    return;
  }

  try {
    const [{ default: MindMap }, { default: AssociativeLine }, { default: RainbowLines }] = await Promise.all([
      import('simple-mind-map'),
      import('simple-mind-map/src/plugins/AssociativeLine.js'),
      import('simple-mind-map/src/plugins/RainbowLines.js')
    ]);
    if (seq !== renderSeq || !canvasRef.value) return;

    if (!pluginRegistered) {
      pluginRegistered = true;
      MindMap.usePlugin(AssociativeLine).usePlugin(RainbowLines);
    }

    const doc = parsed.doc;
    currentDoc = doc;
    const bundle = buildMindMapThemeBundle(isDark.value, doc.theme.template);

    const instance: any = new (MindMap as any)({
      el: canvasRef.value,
      data: doc.root,
      layout: doc.layout,
      theme: 'default',
      themeConfig: {
        ...bundle.themeConfig,
        ...doc.theme.config
      },
      rainbowLinesConfig: {
        ...bundle.rainbowLines
      },
      alwaysShowExpandBtn: bundle.expandBtn.alwaysShowExpandBtn,
      expandBtnSize: bundle.expandBtn.expandBtnSize,
      expandBtnStyle: { ...bundle.expandBtn.expandBtnStyle },
      expandBtnIcon: { ...bundle.expandBtn.expandBtnIcon },
      readonly: true,
      fit: true,
      enableFreeDrag: false,
      mousewheelAction: 'zoom',
      mouseScaleCenterUseMousePosition: true,
      initRootNodePosition: ['center', 'center']
    });

    mindMapInstance = instance;

    instance.on('scale', (scale: number) => {
      if (typeof scale === 'number' && Number.isFinite(scale)) {
        zoomPercent.value = Math.round(scale * 100);
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      let hasFittedAfterSize = false;
      resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (seq !== renderSeq || !mindMapInstance) return;
          mindMapInstance.resize();
          if (!hasFittedAfterSize) {
            hasFittedAfterSize = true;
            mindMapInstance.view?.fit?.();
          }
        }, 60);
      });
      resizeObserver.observe(canvasRef.value);
    }

    requestAnimationFrame(() => {
      if (seq !== renderSeq || !mindMapInstance) return;
      mindMapInstance.resize();
      mindMapInstance.view?.fit?.();
    });
  } finally {
    if (seq === renderSeq) {
      initializing.value = false;
    }
  }
};

onMounted(() => {
  void mountMindMap();
});

watch(
  () => props.content,
  () => {
    void mountMindMap();
  }
);

watch(isDark, () => {
  applyTheme();
});

onBeforeUnmount(() => {
  renderSeq += 1;
  destroyMindMap();
});
</script>

<style scoped lang="scss">
.mindmap-preview {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 360px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: inherit;
  background: #faf9f6;

  &.is-dark {
    background: #181a1b;
  }
}

.mindmap-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.mindmap-canvas {
  width: 100%;
  height: 100%;
  min-height: 360px;
}

.mindmap-toolbar {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--el-border-color-light);
  background: rgba(255, 255, 255, 0.92);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.08);
  backdrop-filter: blur(8px);
}

.mindmap-preview.is-dark .mindmap-toolbar {
  background: rgba(35, 38, 41, 0.92);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

.mindmap-tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  min-width: 28px;
  padding: 0 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-regular);
  font-size: 14px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;

  &:hover {
    background: var(--el-fill-color);
    color: var(--el-color-primary);
  }
}

.mindmap-tool-zoom {
  min-width: 48px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.mindmap-tool-divider {
  width: 1px;
  height: 16px;
  margin: 0 3px;
  background: var(--el-border-color-lighter);
}

.mindmap-fallback {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  overflow: hidden;
  background: var(--el-bg-color);
}

.mindmap-fallback-alert {
  flex: none;
}

.mindmap-fallback-code {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 12px;
  overflow: auto;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
