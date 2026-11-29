import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clampBadgeText,
  disambiguateVaultPaths,
  resolveVaultBadge,
  setVaultBadge,
  setVaultBadgeFromVault,
} from './vaultBadge'

const store = new Map<string, string>()

vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, v)
  },
  removeItem: (k: string) => {
    store.delete(k)
  },
  clear: () => {
    store.clear()
  },
})

describe('vaultBadge', () => {
  beforeEach(() => {
    store.clear()
    setVaultBadgeFromVault(null, '/tmp/a')
    setVaultBadgeFromVault(null, '/tmp/b')
  })

  it('clamps custom badge text to 2 graphemes after trimming', () => {
    expect(clampBadgeText('  研究库  ')).toBe('研究')
    expect(clampBadgeText('AI2026')).toBe('AI')
    expect(clampBadgeText(' 研 ')).toBe('研')
    expect(clampBadgeText('   ')).toBe('')
  })

  it('persists custom badge and resolves it from storage', () => {
    setVaultBadge('/tmp/a', { badgeType: 'text', badgeText: '科研笔记' })
    expect(resolveVaultBadge('/tmp/a')).toEqual({
      badgeType: 'text',
      badgeText: '科研',
    })

    setVaultBadge('/tmp/b', { badgeType: 'icon', badgeIcon: 'flask' })
    expect(resolveVaultBadge('/tmp/b')).toEqual({
      badgeType: 'icon',
      badgeIcon: 'flask',
    })
  })

  it('gives in-vault config precedence over local overrides', () => {
    setVaultBadge('/tmp/a', { badgeType: 'text', badgeText: '本' })
    setVaultBadgeFromVault({ badgeType: 'icon', badgeIcon: 'compass' }, '/tmp/a')
    expect(resolveVaultBadge('/tmp/a')).toEqual({
      badgeType: 'icon',
      badgeIcon: 'compass',
    })
  })

  it('disambiguates duplicate vault names by parent folder', () => {
    const map = disambiguateVaultPaths([
      { rootPath: '/Users/demo/Work/notes', name: 'notes' },
      { rootPath: '/Users/demo/Personal/notes', name: 'notes' },
      { rootPath: '/Users/demo/Documents/research-vault', name: '研究库' },
    ])
    expect(map.get('/Users/demo/Work/notes')).toBe('Work/notes')
    expect(map.get('/Users/demo/Personal/notes')).toBe('Personal/notes')
    expect(map.get('/Users/demo/Documents/research-vault')).toBe('')
  })
})
