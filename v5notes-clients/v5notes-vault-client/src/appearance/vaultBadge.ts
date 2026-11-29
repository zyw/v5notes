import { ref } from 'vue'

export type VaultBadgeType = 'auto' | 'text' | 'icon'

export type VaultBadgeIconId =
  | 'book'
  | 'code'
  | 'flask'
  | 'calendar'
  | 'star'
  | 'briefcase'
  | 'pen'
  | 'leaf'
  | 'bulb'
  | 'folder'
  | 'music'
  | 'compass'

export interface VaultBadgeConfig {
  badgeType: VaultBadgeType
  badgeText?: string
  badgeIcon?: VaultBadgeIconId
}

export interface VaultBadgeIconOption {
  id: VaultBadgeIconId
  label: string
  svg: string
}

export const VAULT_BADGE_ICONS: readonly VaultBadgeIconOption[] = [
  {
    id: 'book',
    label: '书本',
    svg: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  },
  {
    id: 'code',
    label: '代码',
    svg: '<path d="m8 9-4 3 4 3M16 9l4 3-4 3M13 6l-2 12"/>',
  },
  {
    id: 'flask',
    label: '实验',
    svg: '<path d="M9 3h6M10 3v6l-5 8.5A1.5 1.5 0 0 0 6.3 20h11.4a1.5 1.5 0 0 0 1.3-2.5L14 9V3"/>',
  },
  {
    id: 'calendar',
    label: '日程',
    svg: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  },
  {
    id: 'star',
    label: '星标',
    svg: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>',
  },
  {
    id: 'briefcase',
    label: '工作',
    svg: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  },
  {
    id: 'pen',
    label: '写作',
    svg: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  },
  {
    id: 'leaf',
    label: '自然',
    svg: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10ZM2 21c0-3 1.8-5.4 5-6"/>',
  },
  {
    id: 'bulb',
    label: '灵感',
    svg: '<path d="M9 18h6M10 21h4M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.3 1 2.3h6c0-1 .3-1.7 1-2.3A7 7 0 0 0 12 2z"/>',
  },
  {
    id: 'folder',
    label: '档案',
    svg: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  },
  {
    id: 'music',
    label: '音乐',
    svg: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  },
  {
    id: 'compass',
    label: '探索',
    svg: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8z"/>',
  },
]

const ICON_SET = new Set<string>(VAULT_BADGE_ICONS.map(item => item.id))
const STORAGE_KEY = 'v5notes.vault.vault-badge.v1'

/** Bumped on every badge write so reactive views re-resolve without prop drilling. */
export const vaultBadgeRevision = ref(0)

const badgeByPath = new Map<string, VaultBadgeConfig>()

export function clampBadgeText(raw: string): string {
  return Array.from(raw.trim()).slice(0, 2).join('')
}

function normalizeBadge(raw: Partial<VaultBadgeConfig> | null | undefined): VaultBadgeConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const badgeType: VaultBadgeType =
    raw.badgeType === 'text' || raw.badgeType === 'icon' ? raw.badgeType : 'auto'
  const badgeText = typeof raw.badgeText === 'string' ? clampBadgeText(raw.badgeText) : undefined
  const badgeIcon =
    typeof raw.badgeIcon === 'string' && ICON_SET.has(raw.badgeIcon)
      ? (raw.badgeIcon as VaultBadgeIconId)
      : undefined
  return {
    badgeType,
    ...(badgeText ? { badgeText } : {}),
    ...(badgeIcon ? { badgeIcon } : {}),
  }
}

function loadOverrides(): Record<string, VaultBadgeConfig> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, Partial<VaultBadgeConfig>>
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Record<string, VaultBadgeConfig> = {}
    for (const [k, v] of Object.entries(parsed)) {
      const normalized = normalizeBadge(v)
      if (normalized) out[k] = normalized
    }
    return out
  } catch {
    return {}
  }
}

function saveOverrides(map: Record<string, VaultBadgeConfig>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

export function setVaultBadgeFromVault(
  config: Partial<VaultBadgeConfig> | null | undefined,
  rootPath?: string | null,
): void {
  if (!rootPath) return
  const normalized = normalizeBadge(config)
  if (normalized && (normalized.badgeType !== 'auto' || normalized.badgeText || normalized.badgeIcon)) {
    badgeByPath.set(rootPath, normalized)
  } else {
    badgeByPath.delete(rootPath)
  }
  vaultBadgeRevision.value += 1
}

export function setVaultBadge(rootPath: string, config: VaultBadgeConfig): VaultBadgeConfig {
  const normalized = normalizeBadge(config) ?? { badgeType: 'auto' }
  badgeByPath.set(rootPath, normalized)
  const map = loadOverrides()
  map[rootPath] = normalized
  saveOverrides(map)
  vaultBadgeRevision.value += 1
  return normalized
}

export function resolveVaultBadge(rootPath: string | null | undefined): VaultBadgeConfig {
  void vaultBadgeRevision.value
  if (rootPath) {
    const fromVault = badgeByPath.get(rootPath)
    if (fromVault) return fromVault
    const local = loadOverrides()[rootPath]
    if (local) return local
  }
  return { badgeType: 'auto' }
}

/**
 * When multiple vaults share the same display name, return the minimal
 * parent/leaf suffix (e.g. `Work/notes` vs `Personal/notes`). Unique names
 * map to `''`.
 */
export function disambiguateVaultPaths(
  entries: readonly { rootPath: string; name: string }[],
): Map<string, string> {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1)
  }
  const result = new Map<string, string>()
  for (const entry of entries) {
    if ((counts.get(entry.name) ?? 0) > 1) {
      const parts = entry.rootPath.replace(/[\\/]+$/, '').split(/[\\/]+/).filter(Boolean)
      result.set(entry.rootPath, parts.slice(-2).join('/'))
    } else {
      result.set(entry.rootPath, '')
    }
  }
  return result
}
