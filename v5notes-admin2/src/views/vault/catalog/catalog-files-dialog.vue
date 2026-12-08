<template>
  <FormDrawer
    :model-value="modelValue"
    :title="$t('vault.catalog.editFilesTitle')"
    size="960px"
    :submitting="submitting"
    @update:model-value="emit('update:modelValue', $event)"
    @submit="submit"
  >
    <template #hero>
      <div class="catalog-hero">
        <div class="catalog-hero__top">
          <span class="catalog-hero__brand"><img :src="logoUrl" alt="" />V5Notes {{ $t('vault.catalog.title') }}</span>
          <span class="catalog-hero__divider">·</span>
          <span class="catalog-hero__action">{{ $t('vault.catalog.editFilesTitle') }}</span>
        </div>
        <div class="catalog-hero__profile">
          <div class="catalog-hero__avatar" :class="{ 'has-cover': Boolean(detail?.coverUrl) }">
            <img v-if="detail?.coverUrl" :src="detail.coverUrl" alt="" />
            <span v-else>{{ avatarText }}</span>
          </div>
          <div class="catalog-hero__info">
            <div class="catalog-hero__name">{{ detail?.name || editingId }}</div>
            <div class="catalog-hero__meta">
              <span class="catalog-hero__tag">{{ detail?.kind === 'theme' ? $t('vault.catalog.kindTheme') : $t('vault.catalog.kindPlugin') }}</span>
              <span v-if="detail?.id">{{ detail.id }}</span>
              <span v-if="detail?.version">v{{ detail.version }}</span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div v-loading="loading" class="files-drawer-content">
      <el-alert
        v-for="(w, idx) in warnings"
        :key="idx"
        :title="w"
        type="warning"
        show-icon
        :closable="false"
      />

      <div class="required-bar">
        <div class="required-bar__left">
          <span class="required-bar__label">{{ $t('vault.catalog.requiredFiles') }}</span>
          <el-tag
            v-for="req in requiredFileStates"
            :key="req.name"
            size="small"
            :type="req.ready ? 'success' : 'warning'"
            effect="light"
          >
            {{ req.name }} · {{ req.ready ? $t('vault.catalog.fileReady') : $t('vault.catalog.fileMissing') }}
          </el-tag>
        </div>
        <el-button
          v-if="hasMissingRequired"
          size="small"
          type="primary"
          plain
          icon="MagicStick"
          @click="fillMissingRequiredFiles"
        >
          {{ $t('vault.catalog.fillRequiredFiles') }}
        </el-button>
      </div>

      <section class="files-section">
        <div class="files-header">
          <div class="files-header__left">
            <h4>{{ $t('vault.catalog.files') }}</h4>
            <div class="mode-segmented" role="tablist" aria-label="编辑模式">
              <button
                type="button"
                role="tab"
                class="mode-segmented__btn"
                :class="{ 'is-active': fileViewMode === 'preview' }"
                :aria-selected="fileViewMode === 'preview'"
                @click="fileViewMode = 'preview'"
              >
                {{ $t('common.preview') }}
              </button>
              <button
                type="button"
                role="tab"
                class="mode-segmented__btn"
                :class="{ 'is-active': fileViewMode === 'edit' }"
                :aria-selected="fileViewMode === 'edit'"
                @click="fileViewMode = 'edit'"
              >
                {{ $t('common.edit') }}
              </button>
            </div>
          </div>
          <div class="files-add">
            <el-input
              v-model="newFileName"
              size="small"
              :placeholder="$t('vault.catalog.fileNamePh')"
              style="width: 210px"
              @keyup.enter="addFileTab"
            />
            <el-button size="small" icon="Plus" @click="addFileTab">{{ $t('vault.catalog.addFile') }}</el-button>
          </div>
        </div>

        <el-empty v-if="fileNames.length === 0" :description="$t('vault.catalog.noFilesHint')" :image-size="64" />
        <div v-else class="files-workbench">
          <div class="files-tabbar" role="tablist">
            <div
              v-for="name in fileNames"
              :key="name"
              role="tab"
              tabindex="0"
              class="file-tab"
              :class="{ 'is-active': activeFile === name }"
              :aria-selected="activeFile === name"
              @click="activeFile = name"
              @keydown.enter.prevent="activeFile = name"
            >
              <span class="file-tab__dot" :class="fileExtClass(name)" aria-hidden="true" />
              <span class="file-tab__name">{{ name }}</span>
              <button
                type="button"
                class="file-tab__close"
                :aria-label="`${$t('common.delete')} ${name}`"
                @click.stop="removeFileTab(name)"
              >
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
                  <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
                </svg>
              </button>
            </div>
          </div>

          <div v-if="activeFile && files[activeFile] !== undefined" class="files-stage">
            <div v-if="fileViewMode === 'preview'" class="catalog-code-preview">
              <CodePreview :code="files[activeFile] || ''" :file-name="activeFile" />
            </div>
            <el-input
              v-else
              v-model="files[activeFile]"
              type="textarea"
              resize="none"
              class="code-textarea"
            />
          </div>
        </div>
      </section>
    </div>
  </FormDrawer>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import logoUrl from '@/assets/logo/logo.png';
import CodePreview from '@/components/CodePreview/index.vue';
import FormDrawer from '@/components/FormDrawer/index.vue';
import { getVaultCatalogDetail, updateVaultCatalogFiles } from '@/api/vault/catalog';
import type { VaultAdminCatalogDetail } from '@/api/vault/catalog/types';

const props = defineProps<{
  modelValue: boolean;
  editingId: string | null;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'saved'): void;
}>();

const { t } = useI18n();
const { proxy } = getCurrentInstance() as ComponentInternalInstance;

const loading = ref(false);
const submitting = ref(false);
const detail = ref<VaultAdminCatalogDetail | null>(null);
const files = ref<Record<string, string>>({});
const warnings = ref<string[]>([]);
const activeFile = ref('');
const fileViewMode = ref<'preview' | 'edit'>('preview');
const newFileName = ref('');

const fileNames = computed(() => Object.keys(files.value));

const fileExtClass = (name: string) => {
  if (name.endsWith('.json')) return 'is-json';
  if (name.endsWith('.js') || name.endsWith('.ts')) return 'is-js';
  if (name.endsWith('.css')) return 'is-css';
  return 'is-other';
};

const avatarText = computed(() => {
  const src = detail.value?.name?.trim() || detail.value?.id?.trim() || props.editingId || '';
  if (src) return src.slice(0, 1).toUpperCase();
  return detail.value?.kind === 'theme' ? 'T' : 'P';
});

const requiredFileNames = computed(() => {
  return detail.value?.kind === 'theme' ? ['manifest.json', 'theme.css'] : ['manifest.json', 'main.js'];
});

const requiredFileStates = computed(() =>
  requiredFileNames.value.map((name) => ({
    name,
    ready: Boolean(files.value[name] && files.value[name].trim().length > 0)
  }))
);

const hasMissingRequired = computed(() => requiredFileStates.value.some((s) => !s.ready));

const buildManifestTemplate = () => {
  const d = detail.value;
  if (!d) return '{}';
  const manifest: Record<string, any> = {
    id: d.id,
    name: d.name,
    kind: d.kind,
    version: d.version,
    minAppVersion: d.minAppVersion || '0.1.0'
  };
  if (d.description) manifest.description = d.description;
  if (d.author) manifest.author = d.author;
  if (d.authorUrl) manifest.authorUrl = d.authorUrl;
  if (d.coverUrl) manifest.coverUrl = d.coverUrl;
  manifest.permissions = d.permissions || [];
  if (d.networkAllowlist?.length) manifest.networkAllowlist = d.networkAllowlist;
  if (d.tags?.length) manifest.tags = d.tags;
  if (d.kind === 'theme') {
    manifest.theme = 'theme.css';
  } else {
    manifest.main = 'main.js';
  }
  return JSON.stringify(manifest, null, 2);
};

const fillMissingRequiredFiles = () => {
  const isTheme = detail.value?.kind === 'theme';
  if (!files.value['manifest.json'] || !files.value['manifest.json'].trim()) {
    files.value['manifest.json'] = buildManifestTemplate();
  }
  if (isTheme) {
    if (!files.value['theme.css'] || !files.value['theme.css'].trim()) {
      const id = detail.value?.id || 'custom-theme';
      files.value['theme.css'] =
        `:root[data-community-theme='${id}'] {\n` +
        `  --bg: #f5f7f4;\n` +
        `  --panel: #ffffff;\n` +
        `  --ink: #1f2a22;\n` +
        `  --muted: #5c6b60;\n` +
        `  --line: #d5e0d6;\n` +
        `  --accent: #3d6b4f;\n` +
        `  --accent-hover: #31573f;\n` +
        `  --surface: #e9efe9;\n` +
        `  --danger: #8a3b2e;\n` +
        `  --danger-bg: #f3e4e0;\n` +
        `}\n`;
    }
    activeFile.value = 'theme.css';
  } else {
    if (!files.value['main.js'] || !files.value['main.js'].trim()) {
      files.value['main.js'] = 'module.exports = class CustomPlugin extends Plugin {\n  async onload() {}\n}\n';
    }
    activeFile.value = 'main.js';
  }
  fileViewMode.value = 'edit';
};

const addFileTab = () => {
  const name = newFileName.value.trim();
  if (!name || name === '.' || name === '..' || name.startsWith('.') || name.includes('/') || name.includes('\\')) {
    proxy?.$modal.msgWarning(t('vault.catalog.invalidFileName'));
    return;
  }
  if (files.value[name] !== undefined) {
    proxy?.$modal.msgWarning(t('vault.catalog.fileExists'));
    activeFile.value = name;
    return;
  }
  files.value[name] = name === 'manifest.json' ? buildManifestTemplate() : '';
  activeFile.value = name;
  fileViewMode.value = 'edit';
  newFileName.value = '';
};

const removeFileTab = (name: string | number) => {
  const key = String(name);
  delete files.value[key];
  const rest = Object.keys(files.value);
  if (activeFile.value === key) {
    activeFile.value = rest[0] || '';
  }
};

const submit = async () => {
  if (!props.editingId) return;
  submitting.value = true;
  try {
    await updateVaultCatalogFiles(props.editingId, files.value);
    proxy?.$modal.msgSuccess(t('vault.catalog.filesSaveSuccess'));
    emit('update:modelValue', false);
    emit('saved');
  } finally {
    submitting.value = false;
  }
};

watch(
  () => [props.modelValue, props.editingId] as const,
  async ([open, editingId]) => {
    if (!open || !editingId) return;
    warnings.value = [];
    newFileName.value = '';
    loading.value = true;
    try {
      const res = await getVaultCatalogDetail(editingId);
      detail.value = res.data;
      files.value = res.data.files ? { ...res.data.files } : {};
      warnings.value = res.data.warnings || [];
      const keys = Object.keys(files.value);
      activeFile.value =
        files.value['main.js'] != null
          ? 'main.js'
          : files.value['theme.css'] != null
            ? 'theme.css'
            : keys[0] || '';
      fileViewMode.value = keys.length > 0 ? 'preview' : 'edit';
    } finally {
      loading.value = false;
    }
  }
);
</script>

<style scoped lang="scss">
.catalog-hero {
  position: relative;
  overflow: hidden;
  padding: 22px 28px;
  color: #fff;
  background: linear-gradient(148deg, #0f3d33 0%, #1c5a48 70%, #256a55 100%);
}

.catalog-hero::after {
  content: '';
  position: absolute;
  top: -130px;
  right: -90px;
  width: 260px;
  height: 260px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.07);
}

.catalog-hero__top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 700;
  color: #dff1e8;
  letter-spacing: 0.02em;
}

.catalog-hero__brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;

  img {
    width: 22px;
    height: 22px;
    border-radius: 6px;
  }
}

.catalog-hero__divider {
  color: rgba(223, 241, 232, 0.5);
}

.catalog-hero__action {
  color: #c9e4d7;
}

.catalog-hero__profile {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 15px;
  margin-top: 20px;
}

.catalog-hero__avatar {
  width: 54px;
  height: 54px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.16);
  font-size: 22px;
  font-weight: 700;
  overflow: hidden;

  &.has-cover {
    background: rgba(0, 0, 0, 0.2);
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.catalog-hero__info {
  min-width: 0;
  flex: 1;
}

.catalog-hero__name {
  margin-bottom: 6px;
  font-size: 20px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.catalog-hero__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #c9e4d7;
}

.catalog-hero__tag {
  padding: 3px 9px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  color: #eafff5;
  font-size: 11.5px;
  font-weight: 700;
}

.files-drawer-content {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 100%;
}

.required-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 14px;
  border-radius: 12px;
  border: 1px solid #e4ebe7;
  background: #fff;
}

.required-bar__left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.required-bar__label {
  font-size: 12.5px;
  font-weight: 700;
  color: #4f6158;
}

.files-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;

  h4 {
    margin: 0;
    font-size: 13px;
    font-weight: 700;
    color: #36473f;
  }
}

.files-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.files-header__left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.mode-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  border: 1px solid #dde6e1;
  background: #eff4f1;
}

.mode-segmented__btn {
  height: 26px;
  padding: 0 13px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #55675e;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;

  &:hover:not(.is-active) {
    color: #1f3329;
    background: rgba(255, 255, 255, 0.65);
  }

  &.is-active {
    background: #1c5a48;
    color: #fff;
    box-shadow: 0 1px 3px rgba(15, 61, 51, 0.24);
  }
}

.files-add {
  display: flex;
  align-items: center;
  gap: 8px;
}

.files-workbench {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 480px;
  border: 1px solid #dde6e1;
  border-radius: 12px;
  background: #fff;
  overflow: hidden;
  box-shadow: 0 2px 10px rgba(15, 61, 51, 0.04);
}

.files-tabbar {
  flex: none;
  display: flex;
  align-items: flex-end;
  gap: 4px;
  padding: 8px 10px 0;
  background: #f3f7f4;
  box-shadow: inset 0 -1px 0 #e1e9e4;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.file-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 10px 0 12px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 8px 8px 0 0;
  background: transparent;
  color: #5c6e65;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;

  &:hover:not(.is-active) {
    color: #1f2e27;
    background: rgba(255, 255, 255, 0.6);
  }

  &.is-active {
    background: #fff;
    color: #154c3d;
    font-weight: 600;
    border-color: #e1e9e4;
    box-shadow: inset 0 2px 0 #1c5a48;
  }
}

.file-tab__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: #94a39b;

  &.is-json {
    background: #d97706;
  }

  &.is-js {
    background: #1c5a48;
  }

  &.is-css {
    background: #2563eb;
  }
}

.file-tab__name {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
}

.file-tab__close {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #8b9a92;
  cursor: pointer;
  opacity: 0.65;
  transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;

  &:hover {
    opacity: 1;
    background: #fdecec;
    color: #d64545;
  }
}

.file-tab:hover .file-tab__close,
.file-tab.is-active .file-tab__close {
  opacity: 1;
}

.files-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #fff;
}

.catalog-code-preview {
  flex: 1;
  height: calc(100vh - 380px);
  min-height: 440px;

  :deep(.code-preview) {
    border: 0;
    border-radius: 0;
    background: #fff;
  }
}

.code-textarea {
  flex: 1;
  display: flex;

  :deep(textarea) {
    min-height: calc(100vh - 380px) !important;
    height: 100%;
    padding: 14px 16px;
    border: 0;
    border-radius: 0;
    box-shadow: none !important;
    background: #fff;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 13px;
    line-height: 1.65;
    color: #1f2937;
  }
}
</style>
