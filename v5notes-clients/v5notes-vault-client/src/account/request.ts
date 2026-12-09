import { parseJsonPreservingIds } from './httpJson'

export interface RequestConnection {
  server: string
  clientId: string
  token: string
  refreshToken?: string
}

interface Envelope<T> {
  code: number
  msg?: string
  data: T
}

export function createRequest(
  config: () => RequestConnection,
  onUnauthorized: () => void,
  transport: typeof fetch = fetch,
  refresh?: () => Promise<boolean>,
) {
  return async function request<T>(
    path: string,
    init: RequestInit = {},
    authenticated = true,
    retried = false,
  ): Promise<T> {
    const { server, clientId, token } = config()
    const headers: Record<string, string> = {
      'Content-Language': 'zh_CN',
      clientid: clientId,
      ...(authenticated && token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    }
    const response = await transport(`${server.replace(/\/+$/, '')}${path}`, {
      ...init,
      headers: { ...headers, ...init.headers },
    })
    const result = await parseJsonPreservingIds(response) as Envelope<T>
    if (response.status === 401 || result.code === 401) {
      if (authenticated && !retried && refresh) {
        const refreshed = await refresh()
        if (refreshed) return request<T>(path, init, authenticated, true)
      }
      onUnauthorized()
      throw new Error(result.msg || '登录已过期，请重新登录')
    }
    if (!response.ok || result.code !== 200) {
      throw new Error(result.msg || `请求失败（${response.status}）`)
    }
    return result.data as T
  }
}
