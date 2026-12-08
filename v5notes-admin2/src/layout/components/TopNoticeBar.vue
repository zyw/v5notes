<template>
  <transition name="top-notice-fade">
    <div
      v-if="noticeStore.showTopBanner && currentNotice"
      class="top-notice-bar"
      :class="`is-${severity}`"
      role="status"
      aria-live="polite"
    >
      <div class="top-notice-main">
        <el-icon class="top-notice-icon" aria-hidden="true">
          <WarningFilled v-if="severity !== 'info'" />
          <BellFilled v-else />
        </el-icon>
        <span class="top-notice-tag">{{ currentNotice.title || $t('notice.message') }}</span>
        <span class="top-notice-text" :title="currentNotice.message">{{ currentNotice.message }}</span>
        <span v-if="noticeStore.unreadCount > 1" class="top-notice-count">
          {{ $t('notice.unreadTotal', { count: noticeStore.unreadCount }) }}
        </span>
      </div>
      <div class="top-notice-actions">
        <el-button v-if="currentNotice.path" link size="small" class="top-notice-action" @click="handleOpen">
          {{ actionLabel }}
        </el-button>
        <el-button v-else link size="small" class="top-notice-action" @click="handleMarkCurrentRead">
          {{ $t('notice.markRead') }}
        </el-button>
        <el-button
          v-if="noticeStore.unreadCount > 1"
          link
          size="small"
          class="top-notice-secondary"
          @click="handleReadAll"
        >
          {{ $t('notice.readAll') }}
        </el-button>
        <button
          type="button"
          class="top-notice-close"
          :aria-label="$t('notice.closeBar')"
          @click="noticeStore.dismissTopBanner()"
        >
          <el-icon aria-hidden="true"><Close /></el-icon>
        </button>
      </div>
    </div>
  </transition>
</template>

<script setup lang="ts" name="TopNoticeBar">
import { BellFilled, Close, WarningFilled } from '@element-plus/icons-vue';
import { useI18n } from 'vue-i18n';
import router from '@/router';
import { useNoticeStore } from '@/store/modules/notice';
import { useUserStore } from '@/store/modules/user';
import { markMessageRead, markMessageReadBatch } from '@/utils/message-read';
import { resolveNoticeSeverity } from '@/utils/push-message';

const { t } = useI18n();
const noticeStore = useNoticeStore();
const userStore = useUserStore();

const currentNotice = computed(() => noticeStore.latestUnreadNotice);
const severity = computed(() => (currentNotice.value ? resolveNoticeSeverity(currentNotice.value) : 'info'));
const actionLabel = computed(() => {
  const bizType = currentNotice.value?.data?.bizType;
  if (bizType === 'vault_publish_report' || bizType === 'vault_publish_review') {
    return t('notice.handleAction');
  }
  return t('notice.viewAction');
});

const handleMarkCurrentRead = () => {
  const current = currentNotice.value;
  if (!current || current.messageId === undefined || current.messageId === null) {
    noticeStore.dismissTopBanner();
    return;
  }
  markMessageRead(userStore.userId, current.messageId);
  noticeStore.markRead(current.messageId);
};

const handleOpen = async () => {
  const current = currentNotice.value;
  if (!current) {
    return;
  }
  if (current.messageId !== undefined && current.messageId !== null) {
    markMessageRead(userStore.userId, current.messageId);
    noticeStore.markRead(current.messageId);
  }
  if (current.path) {
    await router.push(current.path);
  }
};

const handleReadAll = () => {
  const ids = noticeStore.unreadNotices
    .map(item => item.messageId)
    .filter((item): item is string | number => item !== undefined && item !== null);
  markMessageReadBatch(userStore.userId, ids);
  noticeStore.markReadBatch(ids);
};
</script>

<style scoped lang="scss">
.top-notice-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 38px;
  padding: 6px 12px;
  border-radius: var(--app-radius-base);
  border: 1px solid var(--el-color-primary-light-7);
  background: var(--el-color-primary-light-9);
  color: var(--app-text-title);
  box-shadow: var(--app-shadow-sm);
  font-size: 13px;

  &.is-warning {
    border-color: var(--el-color-warning-light-7);
    background: var(--el-color-warning-light-9);

    .top-notice-icon,
    .top-notice-tag {
      color: var(--el-color-warning-dark-2);
    }
  }

  &.is-danger {
    border-color: var(--el-color-danger-light-7);
    background: var(--el-color-danger-light-9);

    .top-notice-icon,
    .top-notice-tag {
      color: var(--el-color-danger);
    }
  }
}

.top-notice-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.top-notice-icon {
  flex-shrink: 0;
  font-size: 16px;
  color: var(--app-accent-strong);
}

.top-notice-tag {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--app-accent-strong);
}

.top-notice-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--app-text-title);
}

.top-notice-count {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(15, 23, 42, 0.08);
  color: var(--app-text-muted);
}

.top-notice-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.top-notice-action {
  font-weight: 600;
  color: var(--app-accent-strong);
}

.top-notice-secondary {
  color: var(--app-text-muted);
}

.top-notice-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--app-text-muted);
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    color 0.2s ease;

  &:hover {
    background: rgba(15, 23, 42, 0.08);
    color: var(--app-text-title);
  }
}

.top-notice-fade-enter-active,
.top-notice-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.top-notice-fade-enter-from,
.top-notice-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

html.dark {
  .top-notice-bar {
    background: rgba(43, 107, 211, 0.16);
    border-color: rgba(43, 107, 211, 0.35);

    &.is-warning {
      background: rgba(184, 121, 34, 0.18);
      border-color: rgba(217, 155, 58, 0.4);
    }

    &.is-danger {
      background: rgba(178, 74, 74, 0.2);
      border-color: rgba(220, 96, 96, 0.42);
    }
  }

  .top-notice-count {
    background: rgba(255, 255, 255, 0.1);
  }

  .top-notice-close:hover {
    background: rgba(255, 255, 255, 0.1);
  }
}
</style>
