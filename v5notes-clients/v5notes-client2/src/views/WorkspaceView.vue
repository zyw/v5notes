<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useWorkspace } from '../hooks/useWorkspace'
import { provideWorkspace } from '../hooks/workspaceContext'
import LoginView from './LoginView.vue'
import WorkspaceSidebar from '../components/WorkspaceSidebar.vue'
import EditorPane from '../components/EditorPane.vue'
import TrashPane from '../components/TrashPane.vue'
import WorkspaceDialogs from '../components/WorkspaceDialogs.vue'
import NoteHistoryDialog from '../components/NoteHistoryDialog.vue'
import SettingsDialog from '../components/SettingsDialog.vue'
import UpdateDialog from '../components/UpdateDialog.vue'
import StarDialog from '../components/StarDialog.vue'
const { t } = useI18n()
const state = useWorkspace()
provideWorkspace(state)
const { server, useOfficialServer, saveServerSettings, username, password, email, emailCode, authMode, registerEnabled, socialLoginEnabled, enteringAfterRegister, codeBusy, codeWait, token, busy, error, login, showRegister, showLogin, sendRegisterCode, registerAccount, startSocialLogin, focusMode, directoryVisible, resizingSidebar, sidebarWidth, settingsDialogOpen, openSettings, defaultDirectoryVisible, setDefaultDirectoryVisible, defaultTreeExpanded, setDefaultTreeExpanded, defaultOutlineVisible, setDefaultOutlineVisible, trashOpen, updateState, currentVersion, updateChecking, updateDownloading, offeredVersion, updateReadyVersion, autoUpdateEnabled, readyNoticeVisible, releaseNotesAvailable, setAutoUpdateEnabled, requestUpdateCheck, showInstalledNotes, downloadUpdate, installReadyUpdate, retryUpdate, dismissUpdateLater, dismissReadyNotice, closeUpdate, cancelUpdateDownload, starVisible, starGhAvailable, starBusy, starFailed, starInApp, openStarInBrowser, starPromptLater } = state
</script>

<template>
  <LoginView v-if="!token" :server="server" :use-official="useOfficialServer" :username="username" :password="password" :email="email" :email-code="emailCode" :auth-mode="authMode" :register-enabled="registerEnabled" :social-login-enabled="socialLoginEnabled" :entering-after-register="enteringAfterRegister" :code-busy="codeBusy" :code-wait="codeWait" :busy="busy" :error="error"
    @update:username="username = $event" @update:password="password = $event" @update:email="email = $event" @update:email-code="emailCode = $event" @submit="login" @register="registerAccount" @send-code="sendRegisterCode" @show-register="showRegister" @show-login="showLogin" @social-login="startSocialLogin" @settings="openSettings" />
  <div v-else class="workspace" :class="{ 'directory-hidden': focusMode, 'sidebar-collapsed': !directoryVisible && !focusMode, 'focus-mode': focusMode, 'is-resizing': resizingSidebar }" :style="{ '--sidebar-width': `${sidebarWidth}px` }">
    <WorkspaceSidebar />
    <TrashPane v-if="trashOpen" />
    <EditorPane v-else />
    <WorkspaceDialogs />
    <NoteHistoryDialog />
  </div>
  <SettingsDialog v-if="settingsDialogOpen" :server="server" :use-official="useOfficialServer" :default-directory-visible="defaultDirectoryVisible" :default-tree-expanded="defaultTreeExpanded" :default-outline-visible="defaultOutlineVisible" :update-checking="updateChecking" :update-downloading="updateDownloading" :offered-version="offeredVersion" :update-ready-version="updateReadyVersion" :auto-update-enabled="autoUpdateEnabled" :release-notes-available="releaseNotesAvailable" @save-server="saveServerSettings" @set-default-directory-visible="setDefaultDirectoryVisible" @set-default-tree-expanded="setDefaultTreeExpanded" @set-default-outline-visible="setDefaultOutlineVisible" @set-auto-update="setAutoUpdateEnabled" @check-update="requestUpdateCheck" @show-release-notes="showInstalledNotes" @close="settingsDialogOpen = false" />
  <UpdateDialog v-if="updateState.visible" :phase="updateState.phase" :current-version="currentVersion" @download="downloadUpdate" @install="installReadyUpdate" @retry="retryUpdate" @later="dismissUpdateLater" @close="closeUpdate" @cancel="cancelUpdateDownload" />
  <StarDialog v-if="starVisible" :gh-available="starGhAvailable" :busy="starBusy" :failed="starFailed" @star="starInApp" @open-browser="openStarInBrowser" @later="starPromptLater" />
  <Transition name="update-ready-toast">
    <div v-if="readyNoticeVisible && updateReadyVersion" class="update-ready-toast" role="status" aria-live="polite">
      <button type="button" class="update-ready-action" :title="'V5Notes Cloud v' + updateReadyVersion" @click="installReadyUpdate">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 9.4V2.8M5.2 5.6 8 2.8l2.8 2.8" />
          <path d="M3.2 11.2v1.6h9.6v-1.6" />
        </svg>
        <span>{{ t('update.readyToast') }}</span>
      </button>
      <button type="button" class="update-ready-dismiss" :aria-label="t('update.dismissReadyToast')" :title="t('update.dismissReadyToast')" @click="dismissReadyNotice">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.4 4.4l7.2 7.2M11.6 4.4l-7.2 7.2" />
        </svg>
      </button>
    </div>
  </Transition>
</template>
