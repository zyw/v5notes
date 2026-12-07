<template>
  <div ref="containerRef" class="editor-container">
    <div class="note-title">
      <el-card shadow="hover">
        <div class="note-title-bar">
          <el-text size="large" class="note-title-name" truncated>{{ notesName }}</el-text>
          <div class="note-title-actions">
            <el-button
              v-hasPermi="['notes:notes:edit']"
              type="primary"
              :icon="Edit"
              :disabled="notesId == null"
              @click="handleEditNotes"
            >
              {{ $t('notes.list.edit') }}
            </el-button>
            <el-button
              v-hasPermi="['notes:notes:query']"
              :disabled="notesId == null"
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
      :note-id="notesId"
      :note-name="notesName"
      @restored="onHistoryRestored"
    />
    <div class="editor-wrapper" aria-readonly="true">
      <V5Editor
        :key="previewKey"
        :model-value="notesContent"
        :locale="v5mdLocale"
        :theme="v5mdTheme"
        :editable="false"
        :plugins="v5mdPlugins"
        placeholder=""
      />
    </div>
  </div>
</template>

<script setup lang="ts" name="PreviewMd">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Edit } from '@element-plus/icons-vue';
import { ElLoading } from 'element-plus';
import { V5Editor } from '@v5md/vue';
import { getNotes } from '@/api/notes/notes';
import { useV5md } from '@/composables/useV5md';
import NoteHistoryDrawer from '@/views/notes/notes/history-drawer.vue';

const { t } = useI18n();
const { v5mdLocale, v5mdTheme, v5mdPlugins } = useV5md();

const containerRef = ref<HTMLDivElement>();
const notesId = ref<string | number>();
const notesName = ref('');
const notesContent = ref('');
const historyVisible = ref(false);

const previewKey = computed(() => (notesId.value != null ? String(notesId.value) : 'empty'));

const emit = defineEmits(['editNotes']);

/** 预览笔记内容 */
const previewNotes = async (id: string | number) => {
  const loading = ElLoading.service({
    target: containerRef.value ?? '.editor-container',
    lock: true,
    text: t('notes.editor.loading')
  });
  try {
    const res = await getNotes(id);
    if (res.data) {
      notesName.value = res.data.name;
      notesId.value = res.data.id;
      notesContent.value = res.data.content ?? '';
    }
  } finally {
    loading.close();
  }
};

const handleEditNotes = () => {
  emit('editNotes', notesId.value);
};

const onHistoryRestored = () => {
  if (notesId.value != null) {
    void previewNotes(notesId.value);
  }
};

defineExpose({ previewNotes });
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

    :deep(.v5md .v5-toolbar),
    :deep(.v5md .v5-outline) {
      display: none !important;
    }

    :deep(.v5md .v5-doc) {
      min-height: 0;
      padding: 20px 28px 48px;
    }
  }
}
</style>
