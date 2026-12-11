import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccountApi } from './api'
import { DEVICE_TYPE } from './constants'

vi.mock('./loginCrypto', () => ({
  encryptLogin: (body: string) => ({ body, key: 'k' }),
}))

describe('createAccountApi', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.stubEnv('VITE_API_PUBLIC_KEY', 'test-public-key')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('sends deviceType=vault_client on password login', async () => {
    const transport = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { deviceType?: string; grantType?: string }
      expect(payload.deviceType).toBe(DEVICE_TYPE)
      expect(payload.grantType).toBe('clientPassword')
      return new Response(JSON.stringify({ code: 200, data: { access_token: 'tok', refresh_token: 'ref' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const api = createAccountApi(
      () => ({ server: 'https://example.test', clientId: 'vault-client', token: '', refreshToken: '' }),
      () => {},
      transport as unknown as typeof fetch,
    )
    const result = await api.login('alice', 'Secret1!')
    expect(result.access_token).toBe('tok')
    expect(transport).toHaveBeenCalled()
  })

  it('requests social authorize with app=vault', async () => {
    const transport = vi.fn(async (url: string) => {
      expect(String(url)).toContain('/auth/binding/gitee?')
      expect(String(url)).toContain('app=vault')
      return new Response(JSON.stringify({ code: 200, data: 'https://gitee.com/oauth/authorize' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    const api = createAccountApi(
      () => ({ server: 'https://example.test', clientId: 'vault-client', token: '', refreshToken: '' }),
      () => {},
      transport as unknown as typeof fetch,
    )
    await expect(api.socialAuthUrl('gitee')).resolves.toContain('gitee.com')
  })

  it('requests email verification code with scene=register', async () => {
    const transport = vi.fn(async (url: string) => {
      expect(String(url)).toContain('/resource/email/code?')
      expect(String(url)).toContain('email=alice%40example.com')
      expect(String(url)).toContain('scene=register')
      return new Response(JSON.stringify({ code: 200, data: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    const api = createAccountApi(
      () => ({ server: 'https://example.test', clientId: 'vault-client', token: '', refreshToken: '' }),
      () => {},
      transport as unknown as typeof fetch,
    )
    await expect(api.sendRegisterCode('alice@example.com')).resolves.toBeNull()
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it('sends encrypted email register payload to /auth/client/register', async () => {
    const transport = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toBe('https://example.test/auth/client/register')
      expect(init?.method).toBe('POST')
      const headers = init?.headers as Record<string, string>
      expect(headers['encrypt-key']).toBe('k')
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        email?: string
        password?: string
        emailCode?: string
      }
      expect(payload).toEqual({
        email: 'alice@example.com',
        password: 'Abcd123#',
        emailCode: '482910',
      })
      return new Response(JSON.stringify({ code: 200, data: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    const api = createAccountApi(
      () => ({ server: 'https://example.test', clientId: 'vault-client', token: '', refreshToken: '' }),
      () => {},
      transport as unknown as typeof fetch,
    )
    await expect(api.register({
      email: 'alice@example.com',
      password: 'Abcd123#',
      emailCode: '482910',
    })).resolves.toBeNull()
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it('throws a clear error when VITE_API_PUBLIC_KEY is missing', async () => {
    vi.stubEnv('VITE_API_PUBLIC_KEY', '')
    const transport = vi.fn()
    const api = createAccountApi(
      () => ({ server: 'https://example.test', clientId: 'vault-client', token: '', refreshToken: '' }),
      () => {},
      transport as unknown as typeof fetch,
    )
    await expect(api.login('alice', 'Secret1!')).rejects.toThrow('未配置登录加密公钥（VITE_API_PUBLIC_KEY）')
    expect(transport).not.toHaveBeenCalled()
  })
})
