import { mindMapToMarkdown, restoreVaultImagePaths, serializeMindMapDocument, type MindMapDocument } from './serializer'

export type MindMapExportFormat = 'png' | 'svg' | 'md' | 'xmind' | 'json'

export interface ExportableMindMap {
  doExport?: {
    export: (type: string, isDownload?: boolean, name?: string, ...args: unknown[]) => Promise<unknown>
    png?: (name?: string, transparent?: boolean) => Promise<string>
    svg?: (name?: string, plusCssText?: string) => Promise<string>
    xmind?: (name?: string) => Promise<string>
  }
}

function sanitizeFileStem(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .trim()
  return cleaned || '思维导图'
}

function triggerDownloadUrl(url: string, filename: string): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

function triggerDownloadText(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  try {
    triggerDownloadUrl(url, filename)
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export async function exportMindMap(
  mindMap: ExportableMindMap,
  doc: MindMapDocument,
  format: MindMapExportFormat,
  title: string,
): Promise<void> {
  const stem = sanitizeFileStem(title)

  if (format === 'md') {
    const md = mindMapToMarkdown(doc.root)
    triggerDownloadText(md, `${stem}.md`, 'text/markdown;charset=utf-8')
    return
  }

  if (format === 'json') {
    const cleanDoc: MindMapDocument = {
      ...doc,
      root: restoreVaultImagePaths(doc.root),
    }
    triggerDownloadText(serializeMindMapDocument(cleanDoc), `${stem}.mind`, 'application/json;charset=utf-8')
    return
  }

  if (!mindMap.doExport) {
    throw new Error('导出插件未就绪')
  }

  if (format === 'png') {
    await mindMap.doExport.export('png', true, stem)
    return
  }

  if (format === 'svg') {
    await mindMap.doExport.export('svg', true, stem)
    return
  }

  if (format === 'xmind') {
    await mindMap.doExport.export('xmind', true, stem)
  }
}
