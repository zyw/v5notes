/**
 * Shared JSON parsing helpers for backend API envelopes.
 * Preserves 64-bit snowflake IDs as strings before JSON.parse so JavaScript's
 * 53-bit IEEE-754 numbers never silently corrupt entity IDs.
 */

export function quoteLargeIntegers(raw: string): string {
  return raw.replace(
    /("(?:\\.|[^"\\])*")|(:[\s]*)(-?\d{16,})(?=[,\s}\]])/g,
    (match, str: string | undefined, colon: string | undefined, num: string | undefined) => {
      if (str !== undefined) return str
      return `${colon}"${num}"`
    },
  )
}

export function normalizeIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeIds)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (typeof item === 'number' && !Number.isSafeInteger(item)) {
        out[key] = String(item)
      } else {
        out[key] = normalizeIds(item)
      }
    }
    return out
  }
  return value
}

export async function parseJsonPreservingIds(
  response: Response,
  createError: (status: number) => Error = status => new Error(`服务端返回非 JSON 响应（HTTP ${status}）`),
): Promise<unknown> {
  if (typeof response.text === 'function') {
    const raw = await response.text()
    try {
      return normalizeIds(JSON.parse(quoteLargeIntegers(raw)))
    } catch {
      throw createError(response.status)
    }
  }
  return normalizeIds(await response.json())
}
