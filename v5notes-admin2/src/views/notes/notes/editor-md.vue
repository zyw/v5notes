<template>
  <div ref="containerRef" class="editor-container">
    <div class="note-title">
      <el-card shadow="hover">
        <div class="note-title-bar">
          <el-text size="large" class="note-title-name" truncated>{{ mdEditorForm?.name }}</el-text>
          <div class="note-title-actions">
            <el-tooltip effect="dark" :content="$t('notes.editor.saveTooltip')" placement="top">
              <el-button
                type="primary"
                icon="Check"
                :loading="saving"
                :disabled="mdEditorForm?.id == null"
                @click="handleSaveContent"
              >
                {{ $t('notes.editor.saveTip') }}
              </el-button>
            </el-tooltip>
            <el-button
              v-hasPermi="['notes:notes:query']"
              :disabled="mdEditorForm?.id == null"
              icon="Clock"
              @click="historyVisible = true"
            >
              {{ $t('notes.history.title') }}
            </el-button>
          </div>
        </div>
      </el-card>
    </div>
    <note-history-drawer
      v-if="historyVisible"
      v-model="historyVisible"
      :note-id="mdEditorForm?.id"
      :note-name="mdEditorForm?.name"
      @restored="onHistoryRestored"
    />
    <div class="editor-wrapper">
      <V5Editor
        :key="editorKey"
        v-model="content"
        :locale="v5mdLocale"
        :theme="v5mdTheme"
        :editable="true"
        :plugins="v5mdPlugins"
        :on-upload-image="uploadV5mdImage"
        :on-ready="handleEditorReady"
      />
    </div>
  </div>
</template>

<script setup lang="ts" name="EditorMd">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElLoading } from 'element-plus';
import type { Editor } from '@v5md/view';
import { V5Editor } from '@v5md/vue';
import { getNotes, updateNotes } from '@/api/notes/notes';
import type { NotesForm } from '@/api/notes/notes/types';
import { uploadV5mdImage, useV5md } from '@/composables/useV5md';
import NoteHistoryDrawer from '@/views/notes/notes/history-drawer.vue';
import modal from '@/plugins/modal';

const { t } = useI18n();
const { v5mdLocale, v5mdTheme, v5mdPlugins } = useV5md();

const containerRef = ref<HTMLDivElement>();
const editorInstance = ref<Editor | null>(null);
const mdEditorForm = ref<NotesForm>();
const content = ref('');
const saving = ref(false);
const historyVisible = ref(false);

const editorKey = computed(() => (mdEditorForm.value?.id != null ? String(mdEditorForm.value.id) : 'empty'));

const handleEditorReady = (editor: Editor) => {
  editorInstance.value = editor;
};

/** 保存笔记内容 */
const handleSaveContent = async () => {
  if (!mdEditorForm.value || saving.value) {
    return;
  }
  saving.value = true;
  try {
    const markdown = editorInstance.value ? editorInstance.value.getMarkdown() : content.value;
    content.value = markdown;
    mdEditorForm.value.content = markdown;
    await updateNotes(mdEditorForm.value);
    modal.msgSuccess(t('notes.editor.saved'));
  } finally {
    saving.value = false;
  }
};

/** 载入笔记内容用于编辑 */
const notesInfo = async (id: string | number) => {
  const loading = ElLoading.service({
    target: containerRef.value ?? '.editor-container',
    lock: true,
    text: t('notes.editor.loading')
  });
  try {
    const res = await getNotes(id);
    mdEditorForm.value = res.data;
    content.value = res.data?.content ?? '';
  } finally {
    loading.close();
  }
};

// Ctrl/Cmd + S 保存（仅当前编辑视图可见时触发）
const handleKeydown = (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    if (!containerRef.value || containerRef.value.offsetParent === null) {
      return;
    }
    e.preventDefault();
    void handleSaveContent();
  }
};

const onHistoryRestored = () => {
  if (mdEditorForm.value?.id != null) {
    void notesInfo(mdEditorForm.value.id);
  }
};

defineExpose({ notesInfo });

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  editorInstance.value = null;
});
</script>

<style scoped lang="scss">
.editor-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;

  .note-title {
    flex: none;
    margin-bottom: 12px;
  }

  .note-title-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .note-title-name {
    min-width: 0;
    font-weight: 600;
  }

  .note-title-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }

  .editor-wrapper {
    flex: 1;
    min-height: 0;
    overflow: auto;
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    background: var(--el-bg-color);

    :deep(.v5md-host) {
      width: 100%;
      min-height: 100%;
    }

    :deep(.v5md) {
      display: block;
      min-height: 100%;
    }

    :deep(.v5md .v5-toolbar) {
      position: sticky;
      top: 0;
      z-index: 5;
      border-radius: 0;
    }

    :deep(.v5md .v5-doc) {
      min-height: 0;
      padding: 20px 28px 64px;
    }

    :deep(.v5md .v5-outline) {
      display: none !important;
    }

    :deep(.v5md.v5-source-mode .v5-source-doc) {
      overflow: visible;
    }
  }
}
</style>
