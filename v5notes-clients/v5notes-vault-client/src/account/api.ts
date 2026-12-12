import { DEFAULT_CLIENT_ID, DEVICE_TYPE } from './constants'
import { encryptLogin } from './loginCrypto'
import { createRequest, type RequestConnection } from './request'
import type { AccountPlan } from './quota'
import { mapCloudQuotaToPlan, mapVaultQuota } from './quota'

export interface UserProfile {
  userId: string
  userName: string
  nickName: string
  email?: string
  avatar?: string
}

export interface LoginResult {
  access_token: string
  refresh_token?: string
  expire_in?: number
}

export interface Connection extends RequestConnection {}

export async function probeServer(
  server: string,
  options: { transport?: typeof fetch; timeoutMs?: number; clientId?: string } = {},
): Promise<void> {
  const transport = options.transport ?? fetch
  const timeoutMs = options.timeoutMs ?? 8000
  const clientId = options.clientId || import.meta.env.VITE_CLIENT_ID || DEFAULT_CLIENT_ID
  const base = server.replace(/\/+$/, '')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await transport(`${base}/client/ping`, {
      method: 'GET',
      headers: { 'Content-Language': 'zh_CN', clientid: clientId },
      signal: controller.signal,
    })
    let envelope: { code?: number }
    try {
      envelope = await response.json() as { code?: number }
    } catch {
      throw new Error('无法连接服务器')
    }
    if (!response.ok || envelope.code !== 200) throw new Error('无法连接服务器')
  } catch (cause) {
    if (cause instanceof Error && cause.message === '无法连接服务器') throw cause
    throw new Error('无法连接服务器')
  } finally {
    clearTimeout(timer)
  }
}

function publicKey(): string {
  const key = import.meta.env.VITE_API_PUBLIC_KEY?.trim()
  if (!key) {
    throw new Error('未配置登录加密公钥（VITE_API_PUBLIC_KEY），请检查环境配置文件')
  }
  return key
}

/**
 * Vault Account 客户端：登录 / 资料 / 套餐查询。
 * 不包含笔记 CRUD；Sync 走 `/vault/v1`。
 */
export function createAccountApi(
  config: () => Connection,
  onUnauthorized: () => void,
  transport: typeof fetch = fetch,
  onTokensRefreshed?: (accessToken: string, refreshToken: string) => void | Promise<void>,
) {
  const rawCall = createRequest(config, onUnauthorized, transport)

  let refreshInFlight: Promise<boolean> | null = null

  const performRefresh = async (): Promise<boolean> => {
    if (refreshInFlight) return refreshInFlight
    const refreshToken = config().refreshToken
    if (!refreshToken) return false
    refreshInFlight = (async () => {
      try {
        const encrypted = encryptLogin(JSON.stringify({ refreshToken }), publicKey())
        const pair = await rawCall<{ access_token: string; refresh_token?: string }>(
          '/auth/refresh',
          { method: 'POST', body: encrypted.body, headers: { 'encrypt-key': encrypted.key } },
          false,
        )
        if (!pair?.access_token || !pair.refresh_token) return false
        // Awaited: credential persistence must complete before the caller retries
        // the original request (and before a reload could race the write).
        await onTokensRefreshed?.(pair.access_token, pair.refresh_token)
        return true
      } catch {
        return false
      } finally {
        refreshInFlight = null
      }
    })()
    return refreshInFlight
  }

  const call = createRequest(config, onUnauthorized, transport, performRefresh)

  return {
    ping: () => call<unknown>('/client/ping', {}, false),
    refreshSession: () => performRefresh(),
    logout: () => call<void>('/auth/logout', { method: 'POST' }),
    userInfo: async () => (await call<{ user: UserProfile }>('/system/user/getInfo')).user,
    login: async (username: string, password: string) => {
      const encrypted = encryptLogin(JSON.stringify({
        tenantId: '000000',
        username,
        password,
        clientId: config().clientId,
        grantType: 'clientPassword',
        deviceType: DEVICE_TYPE,
      }), publicKey())
      return call<LoginResult>(
        '/auth/login',
        { method: 'POST', body: encrypted.body, headers: { 'encrypt-key': encrypted.key } },
        false,
      )
    },
    /** app=vault → justauth.vault-client-address → v5notes-vault:// */
    socialAuthUrl: (source: string) =>
      call<string>(`/auth/binding/${encodeURIComponent(source)}?${new URLSearchParams({ app: 'vault' })}`, {}, false),
    loginSocial: async (body: { source: string; socialCode: string; socialState: string }) => {
      const encrypted = encryptLogin(JSON.stringify({
        tenantId: '000000',
        clientId: config().clientId,
        grantType: 'social',
        deviceType: DEVICE_TYPE,
        source: body.source,
        socialCode: body.socialCode,
        socialState: body.socialState,
      }), publicKey())
      return call<LoginResult>(
        '/auth/login',
        { method: 'POST', body: encrypted.body, headers: { 'encrypt-key': encrypted.key } },
        false,
      )
    },
    thirdPartyLoginEnabled: async () => Boolean(await call<boolean>('/auth/client/third-party-login-enabled', {}, false)),
    registerEnabled: async () => Boolean(await call<boolean>('/auth/client/register-enabled', {}, false)),
    sendRegisterCode: (email: string) =>
      call<void>(`/resource/email/code?${new URLSearchParams({ email, scene: 'register' })}`, {}, false),
    register: async (body: { password: string; email: string; emailCode: string }) => {
      const encrypted = encryptLogin(JSON.stringify(body), publicKey())
      return call<void>(
        '/auth/client/register',
        { method: 'POST', body: encrypted.body, headers: { 'encrypt-key': encrypted.key } },
        false,
      )
    },
    /**
     * 套餐形态 B：一账号双配额字段。
     * Cloud → `/client/account/quota`；Vault sync → `/vault/v1/quota`（超额仍允许 pull）。
     */
    plan: async (): Promise<AccountPlan> => {
      let cloud: {
        limited: boolean
        expired: boolean
        usedBytes: number
        quotaBytes: number
        expireAt?: string | null
        planName?: string | null
      } | null = null
      try {
        cloud = await call<{
          limited: boolean
          expired: boolean
          usedBytes: number
          quotaBytes: number
          expireAt?: string | null
          planName?: string | null
        }>('/client/account/quota')
      } catch {
        cloud = null
      }
      let vaultSync = mapVaultQuota(null)
      try {
        vaultSync = mapVaultQuota(await call<{
          available?: boolean
          limited?: boolean
          usedBytes?: number
          quotaBytes?: number
          vaultLimit?: number
          vaultUsed?: number
          noteLimit?: number
          noteUsed?: number
          replicaLimit?: number
          replicaUsed?: number
          planName?: string | null
          overQuota?: boolean
          maxFileBytes?: number
        }>('/vault/v1/quota'))
      } catch {
        // 后端未返回同步配额时回退为不可用状态
      }
      return mapCloudQuotaToPlan(cloud, vaultSync)
    },
  }
}

export type AccountApi = ReturnType<typeof createAccountApi>
