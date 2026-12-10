import { describe, expect, it } from 'vitest'
import { computeLineDiff } from './diff'

describe('computeLineDiff', () => {
  it('marks identical texts as identical with context lines only', () => {
    const result = computeLineDiff('a\nb\nc', 'a\nb\nc')
    expect(result.identical).toBe(true)
    expect(result.added).toBe(0)
    expect(result.removed).toBe(0)
    expect(result.lines.map(l => l.kind)).toEqual(['context', 'context', 'context'])
  })

  it('detects added and removed lines with accurate 1-based line numbers', () => {
    const result = computeLineDiff('line1\nold\nline3', 'line1\nnew1\nnew2\nline3')
    expect(result.identical).toBe(false)
    expect(result.removed).toBe(1)
    expect(result.added).toBe(2)
    expect(result.lines).toEqual([
      { kind: 'context', text: 'line1', oldLine: 1, newLine: 1 },
      { kind: 'remove', text: 'old', oldLine: 2, newLine: null },
      { kind: 'add', text: 'new1', oldLine: null, newLine: 2 },
      { kind: 'add', text: 'new2', oldLine: null, newLine: 3 },
      { kind: 'context', text: 'line3', oldLine: 3, newLine: 4 },
    ])
  })

  it('handles empty base or target texts cleanly', () => {
    const fromEmpty = computeLineDiff('', 'hello\nworld')
    expect(fromEmpty.added).toBe(2)
    expect(fromEmpty.removed).toBe(0)

    const toEmpty = computeLineDiff('hello\nworld', '')
    expect(toEmpty.added).toBe(0)
    expect(toEmpty.removed).toBe(2)
  })

  it('normalizes CRLF and CR line endings before diffing', () => {
    expect(computeLineDiff('a\r\nb\r\n', 'a\nb\n').identical).toBe(true)
    expect(computeLineDiff('a\rb\r', 'a\nb\n').identical).toBe(true)
  })

  it('falls back cleanly on very large inputs without throwing', () => {
    const base = Array.from({ length: 600 }, (_, i) => `base-${i}`).join('\n')
    const target = Array.from({ length: 600 }, (_, i) => `target-${i}`).join('\n')
    const result = computeLineDiff(base, target)
    expect(result.identical).toBe(false)
    expect(result.removed).toBe(600)
    expect(result.added).toBe(600)
  })
})
