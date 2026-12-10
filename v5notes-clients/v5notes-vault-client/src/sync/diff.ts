export interface DiffLine {
  kind: 'context' | 'add' | 'remove'
  text: string
  oldLine: number | null
  newLine: number | null
}

export interface LineDiffResult {
  lines: DiffLine[]
  added: number
  removed: number
  identical: boolean
}

const MAX_LCS_CELLS = 250_000

function splitNormalizedLines(text: string): string[] {
  if (!text) return []
  return text.replace(/\r\n?/g, '\n').split('\n')
}

/**
 * Computes a line-by-line diff from `baseText` (older / original) to `targetText` (newer / current).
 * Falls back to common prefix/suffix block diff when the LCS matrix exceeds MAX_LCS_CELLS.
 */
export function computeLineDiff(baseText: string, targetText: string): LineDiffResult {
  const a = splitNormalizedLines(baseText)
  const b = splitNormalizedLines(targetText)

  if (a.length === b.length && a.every((line, idx) => line === b[idx])) {
    return {
      lines: a.map((text, idx) => ({
        kind: 'context',
        text,
        oldLine: idx + 1,
        newLine: idx + 1,
      })),
      added: 0,
      removed: 0,
      identical: true,
    }
  }

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < a.length - prefix
    && suffix < b.length - prefix
    && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  const midA = a.slice(prefix, a.length - suffix)
  const midB = b.slice(prefix, b.length - suffix)

  const lines: DiffLine[] = []
  for (let i = 0; i < prefix; i++) {
    lines.push({
      kind: 'context',
      text: a[i],
      oldLine: i + 1,
      newLine: i + 1,
    })
  }

  let added = 0
  let removed = 0

  if (midA.length * midB.length <= MAX_LCS_CELLS) {
    const m = midA.length
    const n = midB.length
    const dp = new Int32Array((m + 1) * (n + 1))
    const stride = n + 1

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1
        } else {
          const down = dp[(i + 1) * stride + j]
          const right = dp[i * stride + (j + 1)]
          dp[i * stride + j] = down >= right ? down : right
        }
      }
    }

    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        lines.push({
          kind: 'context',
          text: midA[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        })
        i++
        j++
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        lines.push({
          kind: 'remove',
          text: midA[i],
          oldLine: prefix + i + 1,
          newLine: null,
        })
        removed++
        i++
      } else {
        lines.push({
          kind: 'add',
          text: midB[j],
          oldLine: null,
          newLine: prefix + j + 1,
        })
        added++
        j++
      }
    }
    while (i < m) {
      lines.push({
        kind: 'remove',
        text: midA[i],
        oldLine: prefix + i + 1,
        newLine: null,
      })
      removed++
      i++
    }
    while (j < n) {
      lines.push({
        kind: 'add',
        text: midB[j],
        oldLine: null,
        newLine: prefix + j + 1,
      })
      added++
      j++
    }
  } else {
    for (let i = 0; i < midA.length; i++) {
      lines.push({
        kind: 'remove',
        text: midA[i],
        oldLine: prefix + i + 1,
        newLine: null,
      })
      removed++
    }
    for (let j = 0; j < midB.length; j++) {
      lines.push({
        kind: 'add',
        text: midB[j],
        oldLine: null,
        newLine: prefix + j + 1,
      })
      added++
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = a.length - suffix + k
    const newIdx = b.length - suffix + k
    lines.push({
      kind: 'context',
      text: a[oldIdx],
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
    })
  }

  return {
    lines,
    added,
    removed,
    identical: added === 0 && removed === 0,
  }
}
