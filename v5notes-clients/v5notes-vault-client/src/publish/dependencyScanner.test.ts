import { describe, expect, it } from 'vitest'
import { guessMimeType, resolveVaultRelativePath, scanMarkdownDependencies } from './dependencyScanner'

describe('scanMarkdownDependencies', () => {
  it('resolves relative attachments, wiki embeds, and internal note links while ignoring external URLs', () => {
    const md = [
      '# Title',
      '![img](./assets/cover.png)',
      '![remote](https://example.com/a.png)',
      '![[diagram.svg]]',
      '[guide](../shared/guide.md#sec)',
      '[[Architecture Overview|arch]]',
    ].join('\n')

    const res = scanMarkdownDependencies('notes/sub/page.md', md)
    expect(res.assetPaths).toEqual(['notes/sub/assets/cover.png', 'diagram.svg'])
    expect(res.noteLinks).toEqual(['notes/shared/guide.md', 'Architecture Overview.md'])
  })

  it('rejects parent traversal past vault root', () => {
    expect(resolveVaultRelativePath('a.md', '../../secret.png')).toBeNull()
  })

  it('guesses common mime types', () => {
    expect(guessMimeType('pic.png')).toBe('image/png')
    expect(guessMimeType('doc.pdf')).toBe('application/pdf')
    expect(guessMimeType('bin.unknown')).toBe('application/octet-stream')
  })
})
