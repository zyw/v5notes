/**
 * 更新说明只保留标题、段落、列表、表格、加粗、行内代码和 http(s) 链接，其余内容按纯文本显示。
 * 清单来自远端，任何内容都不允许变成可执行标记。
 */

export type NoteInline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string }

export type NoteBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; inlines: NoteInline[] }
  | { kind: 'paragraph'; inlines: NoteInline[] }
  | { kind: 'list'; ordered?: boolean; items: NoteInline[][] }
  | { kind: 'table'; headers: NoteInline[][]; rows: NoteInline[][][] }

const INLINE_PATTERN = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+)/g
const TABLE_SEPARATOR_PATTERN = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/

function isTableRow(line: string): boolean {
  return line.includes('|') && line.replace(/\|/g, '').trim().length > 0
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map(cell => cell.trim())
}

function isRelativeLink(href: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(href.trim())
}

export function parseReleaseNotes(source: string): NoteBlock[] {
  const blocks: NoteBlock[] = []
  let paragraph: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null

  const flushParagraph = () => {
    const text = paragraph.join(' ').trim()
    paragraph = []
    if (text) blocks.push({ kind: 'paragraph', inlines: parseInlines(text) })
  }
  const flushList = () => {
    if (!list?.items.length) {
      list = null
      return
    }
    blocks.push({
      kind: 'list',
      ...(list.ordered ? { ordered: true } : {}),
      items: list.items.map(item => parseInlines(item)),
    })
    list = null
  }

  const lines = source.replace(/\r\n/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (!trimmed) {
      flushParagraph()
      flushList()
      continue
    }
    if (isTableRow(trimmed) && i + 1 < lines.length && TABLE_SEPARATOR_PATTERN.test(lines[i + 1].trim())) {
      flushParagraph()
      flushList()
      const headers = splitTableCells(trimmed).map(cell => parseInlines(cell))
      const rows: NoteInline[][][] = []
      i += 1
      while (i + 1 < lines.length && isTableRow(lines[i + 1].trim())) {
        i += 1
        rows.push(splitTableCells(lines[i].trim()).map(cell => parseInlines(cell)))
      }
      blocks.push({ kind: 'table', headers, rows })
      continue
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (heading) {
      flushParagraph()
      flushList()
      const level = Math.min(3, heading[1].length) as 1 | 2 | 3
      blocks.push({ kind: 'heading', level, inlines: parseInlines(heading[2]) })
      continue
    }
    const unordered = /^[-*]\s+(.+)$/.exec(trimmed)
    if (unordered) {
      flushParagraph()
      if (list && list.ordered) flushList()
      list ??= { ordered: false, items: [] }
      list.items.push(unordered[1])
      continue
    }
    const ordered = /^\d+\.\s+(.+)$/.exec(trimmed)
    if (ordered) {
      flushParagraph()
      if (list && !list.ordered) flushList()
      list ??= { ordered: true, items: [] }
      list.items.push(ordered[1])
      continue
    }
    flushList()
    paragraph.push(trimmed)
  }
  flushParagraph()
  flushList()
  return blocks
}

export function isHttpLink(href: string): boolean {
  return /^https?:\/\//i.test(href)
}

function parseInlines(input: string): NoteInline[] {
  const inlines: NoteInline[] = []
  let cursor = 0
  for (const match of input.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0
    if (index > cursor) pushText(inlines, input.slice(cursor, index))
    if (match[1] !== undefined) {
      inlines.push({ kind: 'code', text: match[1] })
    } else if (match[2] !== undefined) {
      inlines.push({ kind: 'strong', text: match[2] })
    } else if (match[3] !== undefined && match[4] !== undefined) {
      if (isHttpLink(match[4])) {
        inlines.push({ kind: 'link', text: match[3], href: match[4] })
      } else if (isRelativeLink(match[4])) {
        pushText(inlines, match[3])
      } else {
        pushText(inlines, match[0])
      }
    } else if (match[5] !== undefined) {
      const cleaned = match[5].replace(/[.,;:!?。，；：！？]+$/, '')
      const trailing = match[5].slice(cleaned.length)
      inlines.push({ kind: 'link', text: cleaned, href: cleaned })
      if (trailing) pushText(inlines, trailing)
    } else {
      pushText(inlines, match[0])
    }
    cursor = index + match[0].length
  }
  if (cursor < input.length) pushText(inlines, input.slice(cursor))
  return inlines
}

function pushText(inlines: NoteInline[], text: string): void {
  if (!text) return
  const last = inlines.at(-1)
  if (last?.kind === 'text') last.text += text
  else inlines.push({ kind: 'text', text })
}
