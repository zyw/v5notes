<template>
  <FormDrawer
    :model-value="modelValue"
    :title="$t('vault.catalog.importZipTitle')"
    size="860px"
    :submit-text="existingItem ? $t('vault.catalog.importZipUpdateConfirm') : $t('vault.catalog.importZipConfirm')"
    :submitting="submitting"
    @update:model-value="emit('update:modelValue', $event)"
    @submit="submit"
  >
    <template #hero>
      <div class="catalog-hero">
        <div class="catalog-hero__top">
          <span class="catalog-hero__brand"><img :src="logoUrl" alt="" />V5Notes {{ $t('vault.catalog.title') }}</span>
          <span class="catalog-hero__divider">·</span>
          <span class="catalog-hero__action">{{ $t('vault.catalog.importZipTitle') }}</span>
        </div>
        <div class="catalog-hero__profile">
          <div class="catalog-hero__avatar" :class="{ 'has-cover': Boolean(coverUrl) }">
            <img v-if="coverUrl" :src="coverUrl" alt="" />
            <span v-else>{{ avatarText }}</span>
          </div>
          <div class="catalog-hero__info">
            <div class="catalog-hero__name">{{ preview?.name || $t('vault.catalog.importZipTitle') }}</div>
            <div class="catalog-hero__meta">
              <span v-if="preview" class="catalog-hero__tag">
                {{ preview.kind === 'theme' ? $t('vault.catalog.kindTheme') : $t('vault.catalog.kindPlugin') }}
              </span>
              <span v-if="preview?.id">{{ preview.id }}</span>
              <span v-if="preview?.version">v{{ preview.version }}</span>
            </div>
          </div>
          <el-upload
            v-if="preview"
            :show-file-list="false"
            accept=".zip"
            :http-request="handleZipUpload"
          >
            <el-button class="catalog-hero__zip-btn" icon="Upload" :loading="parsingZip">
              {{ $t('vault.catalog.reuploadZip') }}
            </el-button>
          </el-upload>
        </div>
      </div>
    </template>

    <div class="zip-drawer-content">
      <el-upload
        v-if="!preview"
        drag
        :show-file-list="false"
        accept=".zip"
        :http-request="handleZipUpload"
        v-loading="parsingZip"
        class="zip-dropzone"
      >
        <el-icon class="el-icon--upload"><UploadFilled /></el-icon>
        <div class="el-upload__text">{{ $t('vault.catalog.importZipDesc') }}</div>
        <template #tip>
          <div class="el-upload__tip">{{ $t('vault.catalog.importZipTip') }}</div>
        </template>
      </el-upload>

      <template v-else>
        <el-alert
          v-if="existingItem"
          :title="$t('vault.catalog.importZipUpdateTip', { id: existingItem.id, currentVersion: existingItem.version, nextVersion: preview.version })"
          type="info"
          show-icon
          :closable="false"
        />
        <el-alert
          v-for="(w, idx) in preview.warnings || []"
          :key="idx"
          :title="w"
          type="warning"
          show-icon
          :closable="false"
        />

        <section class="form-section">
          <h4>{{ $t('common.basicInfo') }}</h4>
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item :label="$t('vault.catalog.id')">{{ preview.id }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.catalog.name')">{{ preview.name }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.catalog.kind')">
              <el-tag size="small" :type="preview.kind === 'theme' ? 'success' : 'primary'">
                {{ preview.kind === 'theme' ? $t('vault.catalog.kindTheme') : $t('vault.catalog.kindPlugin') }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item :label="$t('vault.catalog.version')">{{ preview.version }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.catalog.minAppVersion')">{{ preview.minAppVersion || '0.1.0' }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.catalog.author')">{{ preview.author || '-' }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.catalog.permissions')" :span="2">
              <div class="perm-list">
                <el-tag v-for="p in preview.permissions || []" :key="p" size="small" type="info">{{ p }}</el-tag>
              </div>
            </el-descriptions-item>
            <el-descriptions-item v-if="preview.description" :label="$t('vault.catalog.description')" :span="2">
              {{ preview.description }}
            </el-descriptions-item>
          </el-descriptions>
        </section>

        <section class="form-section">
          <h4>{{ $t('vault.catalog.cover') }}</h4>
          <div class="cover-editor">
            <div class="cover-preview">
              <el-image
                v-if="coverUrl"
                :src="coverUrl"
                :preview-src-list="[coverUrl]"
                fit="cover"
                preview-teleported
                class="cover-preview__img"
              />
              <div v-else class="cover-preview__empty">
                <el-icon :size="22"><Picture /></el-icon>
                <span>{{ $t('vault.catalog.noCover') }}</span>
              </div>
            </div>
            <div class="cover-controls">
              <div class="cover-controls__actions">
                <el-upload
                  :show-file-list="false"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  :http-request="handleCoverUpload"
                >
                  <el-button type="primary" plain size="small" icon="Upload" :loading="uploadingCover">
                    {{ $t('vault.catalog.uploadCover') }}
                  </el-button>
                </el-upload>
                <el-button v-if="coverUrl" link size="small" type="danger" @click="coverUrl = ''">
                  {{ $t('vault.catalog.removeCover') }}
                </el-button>
              </div>
              <el-input
                v-model="coverUrl"
                size="small"
                :placeholder="$t('vault.catalog.coverUrlPh')"
                clearable
                maxlength="500"
              />
            </div>
          </div>
        </section>

        <section class="form-section">
          <h4>{{ $t('vault.catalog.files') }} ({{ fileNames.length }})</h4>
          <div class="files-workbench">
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
              </div>
            </div>
            <div v-if="activeFile" class="catalog-code-preview">
              <CodePreview :code="preview.files[activeFile] || ''" :file-name="activeFile" />
            </div>
          </div>
        </section>
      </template>
    </div>
  </FormDrawer>
</template>

<script setup lang="ts">
import type { UploadRequestOptions } from 'element-plus';
import { Picture, UploadFilled } from '@element-plus/icons-vue';
import { useI18n } from 'vue-i18n';
import logoUrl from '@/assets/logo/logo.png';
import CodePreview from '@/components/CodePreview/index.vue';
import FormDrawer from '@/components/FormDrawer/index.vue';
import {
  createVaultCatalog,
  listVaultCatalog,
  parseVaultCatalogZip,
  updateVaultCatalog,
  uploadVaultCatalogCover
} from '@/api/vault/catalog';
import type { VaultAdminCatalogItem, VaultCatalogZipPreview } from '@/api/vault/catalog/types';

const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const props = defineProps<{
  modelValue: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'saved'): void;
}>();

const { t } = useI18n();
const { proxy } = getCurrentInstance() as ComponentInternalInstance;

const parsingZip = ref(false);
const uploadingCover = ref(false);
const submitting = ref(false);
const preview = ref<VaultCatalogZipPreview | null>(null);
const existingItem = ref<VaultAdminCatalogItem | null>(null);
const coverUrl = ref('');
const activeFile = ref('');

const fileNames = computed(() => Object.keys(preview.value?.files || {}));

const fileExtClass = (name: string) => {
  if (name.endsWith('.json')) return 'is-json';
  if (name.endsWith('.js') || name.endsWith('.ts')) return 'is-js';
  if (name.endsWith('.css')) return 'is-css';
  return 'is-other';
};

const avatarText = computed(() => {
  const src = preview.value?.name?.trim() || preview.value?.id?.trim();
  if (src) return src.slice(0, 1).toUpperCase();
  return 'Z';
});

const handleZipUpload = async (options: UploadRequestOptions) => {
  parsingZip.value = true;
  try {
    const res = await parseVaultCatalogZip(options.file as File);
    preview.value = res.data;
    let matched: VaultAdminCatalogItem | null = null;
    try {
      const listRes = await listVaultCatalog({ keyword: res.data.id, pageNum: 1, pageSize: 50 });
      matched = (listRes.data?.rows || []).find((row) => row.id === res.data.id) || null;
    } catch {
      matched = null;
    }
    existingItem.value = matched;
    coverUrl.value = res.data.coverUrl || matched?.coverUrl || '';
    const files = res.data.files || {};
    activeFile.value =
      files['main.js'] != null
        ? 'main.js'
        : files['theme.css'] != null
          ? 'theme.css'
          : Object.keys(files)[0] || '';
    proxy?.$modal.msgSuccess(t('vault.catalog.zipParsed'));
  } finally {
    parsingZip.value = false;
  }
};

const handleCoverUpload = async (options: UploadRequestOptions) => {
  const file = options.file as File;
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    proxy?.$modal.msgError(t('vault.catalog.coverInvalidType'));
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    proxy?.$modal.msgError(t('vault.catalog.coverSizeExceeded'));
    return;
  }
  uploadingCover.value = true;
  try {
    const res = await uploadVaultCatalogCover(file);
    coverUrl.value = res.data.url || '';
    proxy?.$modal.msgSuccess(t('vault.catalog.coverUploadSuccess'));
  } finally {
    uploadingCover.value = false;
  }
};

const submit = async () => {
  if (!preview.value) {
    proxy?.$modal.msgWarning(t('vault.catalog.importZipDesc'));
    return;
  }
  submitting.value = true;
  try {
    const d = preview.value;
    const payload = {
      id: d.id,
      name: d.name,
      kind: d.kind,
      version: d.version,
      minAppVersion: d.minAppVersion || '0.1.0',
      description: d.description || undefined,
      author: d.author || undefined,
      authorUrl: d.authorUrl || undefined,
      coverUrl: coverUrl.value.trim() || undefined,
      permissions: d.permissions || [],
      networkAllowlist: d.networkAllowlist || [],
      tags: d.tags || [],
      files: d.files || {},
      sortOrder: existingItem.value?.sortOrder ?? 0
    };
    if (existingItem.value) {
      await updateVaultCatalog(d.id, payload);
      proxy?.$modal.msgSuccess(t('vault.catalog.importZipUpdateSuccess'));
    } else {
      await createVaultCatalog(payload);
      proxy?.$modal.msgSuccess(t('vault.catalog.importZipSuccess'));
    }
    emit('update:modelValue', false);
    emit('saved');
  } finally {
    submitting.value = false;
  }
};

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      preview.value = null;
      existingItem.value = null;
      coverUrl.value = '';
      activeFile.value = '';
    }
  }
);
</script>

<style scoped lang="scss">
.catalog-hero {
  position: relative;
  overflow: hidden;
  padding: 24px 28px;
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
  margin-top: 24px;
}

.catalog-hero__avatar {
  width: 56px;
  height: 56px;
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

.catalog-hero__zip-btn {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  border-radius: 10px;
  font-weight: 600;

  &:hover,
  &:focus {
    border-color: rgba(255, 255, 255, 0.45);
    background: rgba(255, 255, 255, 0.22);
    color: #fff;
  }
}

.zip-drawer-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.zip-dropzone {
  :deep(.el-upload-dragger) {
    border-radius: 14px;
    padding: 46px 24px;
  }
}

.form-section {
  padding: 0 0 15px;
  border-bottom: 1px solid #edf0ef;

  &:last-child {
    padding-bottom: 0;
    border-bottom: 0;
  }

  h4 {
    margin: 0 0 12px;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: #6b7d74;
  }
}

.perm-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.cover-editor {
  display: flex;
  align-items: center;
  gap: 14px;
}

.cover-preview {
  width: 96px;
  height: 64px;
  flex: none;
  border-radius: 10px;
  border: 1px dashed #cfd8d3;
  background: #f4f7f5;
  overflow: hidden;
  display: grid;
  place-items: center;
}

.cover-preview__img {
  width: 100%;
  height: 100%;
}

.cover-preview__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  color: #8c9c94;
  font-size: 11px;
}

.cover-controls {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cover-controls__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.files-workbench {
  border: 1px solid #dde6e1;
  border-radius: 12px;
  background: #fff;
  overflow: hidden;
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
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 8px 8px 0 0;
  background: transparent;
  color: #5c6e65;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;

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
}

.catalog-code-preview {
  height: 320px;

  :deep(.code-preview) {
    border: 0;
    border-radius: 0;
    background: #fff;
  }
}
</style>
