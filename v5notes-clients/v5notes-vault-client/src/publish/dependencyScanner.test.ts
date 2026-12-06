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

  it('strips image size suffixes, decodes URL-encoded names, and resolves vault-root attachments from nested notes', () => {
    const md = [
      '![逻辑节点->列表](attachments/d3fdb793-172a-436e-bb86-5c8b19b7e452.webp =1020x)',
      '![resized-both](attachments/diagram.png =800x600)',
      '![titled](attachments/pic.png "caption" =640x)',
      '![encoded](attachments/%E7%85%A7%E7%89%87%201.webp =50%x)',
      '![bracketed](<attachments/my photo.png> =x400)',
    ].join('\n')

    const res = scanMarkdownDependencies('notes/sub/jpom.md', md)
    expect(res.assetPaths).toEqual([
      'attachments/d3fdb793-172a-436e-bb86-5c8b19b7e452.webp',
      'attachments/diagram.png',
      'attachments/pic.png',
      'attachments/照片 1.webp',
      'attachments/my photo.png',
    ])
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
