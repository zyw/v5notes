import { computed, onMounted, onUnmounted, ref } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { createAccountApi, probeServer, type UserProfile } from './api'
import {
  fieldErrorText,
  validateEmail,
  validateEmailCode,
  validateLoginAccount,
  validatePassword,
} from './authValidation'
import { DEFAULT_CLIENT_ID, DUAL_PRODUCT_LINE, OFFICIAL_SERVER, STORAGE_KEYS } from './constants'
import { openExternalUrl } from './openExternal'
import type { AccountPlan } from './quota'
import { formatBytes } from './quota'
import {
  clearSocialCallbackUrl,
  clearSocialOAuthIntent,
  hasSocialOAuthPending,
  isSocialCodeConsumed,
  mapSocialLoginError,
  markSocialCodeConsumed,
  readSocialCallbackParams,
  setSocialOAuthIntent,
  SOCIAL_PROVIDERS,
} from './socialAuth'
import { clearTokens, readSession, writeSession } from './session'
import {
  normalizeServer,
  readServerSettings,
  writeServerSettings,
  type ServerSettings,
} from './serverSettings'

/** 同一 webview 生命周期内只消费一次 getCurrent()，避免 remount 重放旧 deep link。 */
let deepLinkColdStartApplied = false

/** Username is stored in plain localStorage (not a secret) — readable synchronously. */
function readUsername(): string {
  if (typeof localStorage === 'undefined') return ''
  return localStorage.getItem(STORAGE_KEYS.username) || ''
}

export function useAccount() {
  const clientId = import.meta.env.VITE_CLIENT_ID || DEFAULT_CLIENT_ID
  const stored = readServerSettings()
  const server = ref(stored.server)
  const useOfficialServer = ref(stored.official)
  const customServer = ref(stored.official ? '' : stored.server)

  const authMode = ref<'login' | 'register'>('login')
  const registerEnabled = ref(false)
  const email = ref('')
  const emailCode = ref('')
  const username = ref(readUsername())
  const password = ref('')
  const token = ref('')
  const refreshToken = ref('')

  const busy = ref(false)
  const error = ref('')
  const fieldAccountError = ref('')
  const fieldEmailError = ref('')
  const fieldPasswordError = ref('')
  const fieldEmailCodeError = ref('')
  const codeBusy = ref(false)
  const codeWait = ref(0)
  const codeSentTo = ref('')
  const enteringAfterRegister = ref(false)
  const sessionExpired = ref(false)
  const socialLoginEnabled = ref(false)
  /** 上一次开关探测是否失败（断网 / 服务未启动）；用于在设置页给出手动重试入口。 */
  const socialProbeFailed = ref(false)
  const profile = ref<UserProfile | null>(null)
  const plan = ref<AccountPlan | null>(null)
  const loggedIn = computed(() => Boolean(token.value))

  let unlistenDeepLink: (() => void) | undefined
  let codeTimer: ReturnType<typeof setInterval> | undefined

  function handleUnauthorized() {
    // 401：清 token，保留未保存草稿（Vault 本地编辑不依赖登录）
    sessionExpired.value = true
    token.value = ''
    refreshToken.value = ''
    void clearTokens()
    profile.value = null
    plan.value = null
  }

  const api = createAccountApi(
    () => ({
      server: server.value,
      clientId,
      token: token.value,
      refreshToken: refreshToken.value,
    }),
    handleUnauthorized,
    fetch,
    async (accessToken, newRefreshToken) => {
      token.value = accessToken
      refreshToken.value = newRefreshToken
      await writeSession({ token: accessToken, refreshToken: newRefreshToken })
    },
  )

  async function applyLoginResult(result: { access_token: string; refresh_token?: string }, account: string) {
    token.value = result.access_token
    refreshToken.value = result.refresh_token || ''
    username.value = account.trim()
    password.value = ''
    sessionExpired.value = false
    error.value = ''
    await writeSession({
      token: result.access_token,
      refreshToken: result.refresh_token,
      username: account.trim(),
    })
  }

  async function refreshProfileAndPlan() {
    if (!token.value) {
      profile.value = null
      plan.value = null
      return
    }
    try {
      profile.value = await api.userInfo()
    } catch {
      profile.value = null
    }
    try {
      plan.value = await api.plan()
    } catch {
      plan.value = null
    }
  }

  function stopCodeCountdown() {
    if (codeTimer !== undefined) {
      clearInterval(codeTimer)
      codeTimer = undefined
    }
    codeWait.value = 0
  }

  function startCodeCountdown(seconds = 120) {
    stopCodeCountdown()
    codeWait.value = seconds
    codeTimer = setInterval(() => {
      codeWait.value -= 1
      if (codeWait.value <= 0) stopCodeCountdown()
    }, 1000)
  }

  function clearAuthErrors() {
    error.value = ''
    fieldAccountError.value = ''
    fieldEmailError.value = ''
    fieldPasswordError.value = ''
    fieldEmailCodeError.value = ''
  }

  /**
   * 探测第三方登录与客户端注册开关。开关在服务端参数里随时会变，打开设置页或切服务器时需重探；
   * 单个请求失败一律按关闭处理。
   */
  async function probeAuthFeatures(): Promise<boolean> {
    const [socialResult, registerResult] = await Promise.allSettled([
      api.thirdPartyLoginEnabled(),
      api.registerEnabled(),
    ])
    socialLoginEnabled.value = socialResult.status === 'fulfilled' ? socialResult.value : false
    registerEnabled.value = registerResult.status === 'fulfilled' ? registerResult.value : false
    const anySucceeded = socialResult.status === 'fulfilled' || registerResult.status === 'fulfilled'
    socialProbeFailed.value = !anySucceeded
    if (!registerEnabled.value && authMode.value === 'register') {
      authMode.value = 'login'
      clearAuthErrors()
    }
    return anySucceeded
  }

  async function saveServer(next: ServerSettings) {
    const normalized = next.official
      ? { server: OFFICIAL_SERVER, official: true }
      : { server: normalizeServer(next.server), official: false }
    await probeServerSafe(normalized.server)
    server.value = normalized.server
    useOfficialServer.value = normalized.official
    customServer.value = normalized.official ? '' : normalized.server
    writeServerSettings(normalized)
    stopCodeCountdown()
    codeSentTo.value = ''
    void probeAuthFeatures()
  }

  async function probeServerSafe(address: string) {
    await probeServer(address, { clientId })
  }

  function showRegister() {
    if (!registerEnabled.value) return
    if (!email.value && username.value.includes('@')) {
      email.value = username.value.trim()
    }
    enteringAfterRegister.value = false
    clearAuthErrors()
    authMode.value = 'register'
  }

  function showLogin(prefillEmail?: string) {
    if (prefillEmail?.trim()) {
      username.value = prefillEmail.trim()
    }
    enteringAfterRegister.value = false
    clearAuthErrors()
    authMode.value = 'login'
  }

  async function sendRegisterCode(): Promise<boolean> {
    fieldEmailError.value = fieldErrorText(validateEmail(email.value))
    if (fieldEmailError.value) return false
    error.value = ''
    codeBusy.value = true
    try {
      await probeServerSafe(server.value)
      const targetEmail = email.value.trim()
      await api.sendRegisterCode(targetEmail)
      codeSentTo.value = targetEmail
      startCodeCountdown(120)
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '发送验证码失败'
      return false
    } finally {
      codeBusy.value = false
    }
  }

  async function login(): Promise<boolean> {
    fieldAccountError.value = fieldErrorText(validateLoginAccount(username.value))
    fieldPasswordError.value = fieldErrorText(validatePassword(password.value, 'login'))
    if (fieldAccountError.value || fieldPasswordError.value) return false
    busy.value = true
    error.value = ''
    try {
      await probeServerSafe(server.value)
      const result = await api.login(username.value.trim(), password.value)
      await applyLoginResult(result, username.value)
      await refreshProfileAndPlan()
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '登录失败'
      return false
    } finally {
      busy.value = false
    }
  }

  async function register(): Promise<boolean> {
    fieldEmailError.value = fieldErrorText(validateEmail(email.value))
    fieldPasswordError.value = fieldErrorText(validatePassword(password.value, 'register'))
    fieldEmailCodeError.value = fieldErrorText(validateEmailCode(emailCode.value))
    if (fieldEmailError.value || fieldPasswordError.value || fieldEmailCodeError.value) return false

    busy.value = true
    error.value = ''
    enteringAfterRegister.value = false
    const accountEmail = email.value.trim()
    const rawPassword = password.value
    try {
      await probeServerSafe(server.value)
      await api.register({
        email: accountEmail,
        password: rawPassword,
        emailCode: emailCode.value.trim(),
      })
      username.value = accountEmail
      emailCode.value = ''
      codeSentTo.value = ''
      stopCodeCountdown()
      enteringAfterRegister.value = true
      authMode.value = 'login'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '注册失败'
      busy.value = false
      enteringAfterRegister.value = false
      return false
    }

    try {
      const result = await api.login(accountEmail, rawPassword)
      await applyLoginResult(result, accountEmail)
      await refreshProfileAndPlan()
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '登录失败'
      return false
    } finally {
      enteringAfterRegister.value = false
      busy.value = false
    }
  }

  async function logout() {
    if (token.value && server.value.trim()) {
      try {
        await api.logout()
      } catch {
        // Best-effort server-side revocation; always clear local credentials even offline.
      }
    }
    stopCodeCountdown()
    codeSentTo.value = ''
    token.value = ''
    refreshToken.value = ''
    password.value = ''
    sessionExpired.value = false
    profile.value = null
    plan.value = null
    await clearTokens()
  }

  async function startSocialLogin(source: string) {
    busy.value = true
    error.value = ''
    try {
      await probeServerSafe(server.value)
      setSocialOAuthIntent('login', source)
      const authUrl = await api.socialAuthUrl(source)
      await openExternalUrl(authUrl)
    } catch (cause) {
      clearSocialOAuthIntent()
      error.value = cause instanceof Error ? cause.message : '无法发起第三方登录'
    } finally {
      busy.value = false
    }
  }

  async function completeSocialLogin(params: { source: string; code: string; state: string }) {
    if (isSocialCodeConsumed(params.code, params.state)) {
      clearSocialCallbackUrl()
      return
    }
    markSocialCodeConsumed(params.code, params.state)
    busy.value = true
    error.value = ''
    try {
      const result = await api.loginSocial({
        source: params.source,
        socialCode: params.code,
        socialState: params.state,
      })
      await applyLoginResult(result, username.value || params.source)
      clearSocialOAuthIntent()
      clearSocialCallbackUrl()
      await refreshProfileAndPlan()
    } catch (cause) {
      clearSocialOAuthIntent()
      clearSocialCallbackUrl()
      error.value = mapSocialLoginError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      busy.value = false
    }
  }

  async function applyDeepLink(urls: string[] | null | undefined) {
    if (!urls?.length) return
    for (const href of urls) {
      const params = readSocialCallbackParams(href)
      if (params) {
        await completeSocialLogin(params)
        return
      }
    }
  }

  async function bootstrap() {
    // Restore the saved session from the credential store (OS keychain under
    // Tauri). Awaited so auto-refresh and sync see the token immediately.
    const session = await readSession().catch(() => ({ token: '', refreshToken: '', username: '' }))
    if (session.token) {
      token.value = session.token
      refreshToken.value = session.refreshToken
      if (session.username && !username.value) username.value = session.username
    }
    await probeAuthFeatures()
    if (token.value) {
      try {
        await api.ping()
        await refreshProfileAndPlan()
      } catch {
        // ping/profile 失败时，若已 401 会走 onUnauthorized；其它错误保留本地编辑
      }
    }

    if (!isTauri()) {
      const params = readSocialCallbackParams()
      if (params && (hasSocialOAuthPending() || !token.value)) {
        await completeSocialLogin(params)
      }
      return
    }

    try {
      const { getCurrent, onOpenUrl } = await import('@tauri-apps/plugin-deep-link')
      if (!deepLinkColdStartApplied) {
        deepLinkColdStartApplied = true
        const coldStart = await getCurrent().catch(() => null)
        await applyDeepLink(coldStart)
      }
      unlistenDeepLink = await onOpenUrl((urls) => { void applyDeepLink(urls) })
    } catch {
      // deep link 插件不可用时仍可密码登录
    }
  }

  onMounted(() => { void bootstrap() })
  onUnmounted(() => {
    unlistenDeepLink?.()
    stopCodeCountdown()
  })

  return {
    dualProductLine: DUAL_PRODUCT_LINE,
    clientId,
    server,
    useOfficialServer,
    customServer,
    authMode,
    registerEnabled,
    email,
    emailCode,
    username,
    password,
    token,
    loggedIn,
    busy,
    error,
    fieldAccountError,
    fieldEmailError,
    fieldPasswordError,
    fieldEmailCodeError,
    codeBusy,
    codeWait,
    codeSentTo,
    enteringAfterRegister,
    sessionExpired,
    socialLoginEnabled,
    socialProbeFailed,
    socialProviders: SOCIAL_PROVIDERS,
    profile,
    plan,
    formatBytes,
    clearAuthErrors,
    showRegister,
    showLogin,
    sendRegisterCode,
    register,
    login,
    logout,
    refreshSession: () => api.refreshSession(),
    handleUnauthorized,
    startSocialLogin,
    saveServer,
    refreshProfileAndPlan,
    probeAuthFeatures,
    dismissSessionExpired: () => { sessionExpired.value = false },
  }
}

export type AccountState = ReturnType<typeof useAccount>
