import { describe, expect, it } from 'vitest'
import {
  buildSelectionSystemPrompt,
  buildSelectionUserPrompt,
  cleanSelectionModelOutput,
  extractSurroundingContext,
} from './prompts'

describe('AI selection prompts & helpers', () => {
  it('extracts surrounding context capped by line count', () => {
    const lines = Array.from({ length: 30 }, (_, idx) => `line-${idx + 1}`)
    const doc = lines.join('\n')
    const target = 'line-16'
    const from = doc.indexOf(target)
    const to = from + target.length

    const ctx = extractSurroundingContext(doc, from, to, 3)
    expect(ctx.before).toBe('line-14\nline-15')
    expect(ctx.after).toBe('line-17\nline-18')
  })

  it('builds distinct system and user prompts for rewrite and expand', () => {
    const snapshot = {
      notePath: 'notes/demo.md',
      from: 10,
      to: 20,
      text: '这是一段需要优化的文字。',
      surroundingBefore: '# 标题',
      surroundingAfter: '## 总结',
    }

    const rewriteSys = buildSelectionSystemPrompt('rewrite')
    const expandSys = buildSelectionSystemPrompt('expand')
    expect(rewriteSys).toContain('改写')
    expect(expandSys).toContain('扩写')

    const rewriteUser = buildSelectionUserPrompt('rewrite', snapshot)
    const expandUser = buildSelectionUserPrompt('expand', snapshot)
    expect(rewriteUser).toContain('[所属笔记：notes/demo.md]')
    expect(rewriteUser).toContain('[需要改写的选中片段]')
    expect(rewriteUser).toContain('这是一段需要优化的文字。')
    expect(expandUser).toContain('[需要扩写的选中片段]')
    expect(expandUser).toContain('# 标题')
    expect(expandUser).toContain('## 总结')
  })

  it('strips an accidental outer markdown fence while keeping plain content intact', () => {
    const fenced = '```markdown\n优化后的**内容**\n```'
    expect(cleanSelectionModelOutput(fenced)).toBe('优化后的**内容**')

    const plain = '第一段\n\n```ts\nconst a = 1\n```\n\n第二段'
    expect(cleanSelectionModelOutput(plain)).toBe(plain)
  })
})
