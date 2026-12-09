import type { AiGenerationMode, AiSelectionAction, AiSelectionSnapshot } from './types'

export function buildSystemPrompt(mode: AiGenerationMode): string {
  switch (mode) {
    case 'markdown':
      return [
        '你是 V5Notes 知识库 AI 写作助手。',
        '请直接输出结构清晰、可直接保存为 `.md` 笔记的 Markdown 内容。',
        '要求：',
        '- 第一行使用 `# 标题` 明确主题；',
        '- 善用二级/三级标题、要点列表、表格与代码块；',
        '- 不要输出多余的寒暄或解释文字，直接输出笔记正文。',
      ].join('\n')

    case 'mindmap-file':
      return [
        '你是 V5Notes 思维导图生成助手。',
        '请严格输出一个符合 SimpleMindMap schemaVersion=1 的 JSON 对象（可包裹在 ```json 代码块中），不要输出其他解释文字。',
        'JSON 结构如下：',
        '{',
        '  "schemaVersion": 1,',
        '  "layout": "logicalStructure",',
        '  "theme": { "template": "default", "config": {} },',
        '  "root": {',
        '    "data": { "text": "中心主题" },',
        '    "children": [',
        '      { "data": { "text": "一级分支" }, "children": [{ "data": { "text": "二级节点" } }] }',
        '    ]',
        '  }',
        '}',
        'layout 可选值：logicalStructure、mindMap、organizationStructure、catalogOrganization、timeline、fishbone。',
        '节点文本保持简洁精炼（每个节点建议不超过 24 字），层次清晰（2~4 层）。',
      ].join('\n')

    case 'mindmap-block':
      return [
        '你是 V5Notes 思维导图生成助手。',
        '请严格输出一个 Markdown 内嵌思维导图代码块，使用 ```mindmap 围栏，不要输出多余解释。',
        '语法规范：',
        '```mindmap',
        'layout=logicalStructure',
        '# 中心主题',
        '## 一级分支 A',
        '- 二级要点 1',
        '  - 三级要点',
        '## 一级分支 B',
        '- 二级要点 2',
        '```',
        '要求：以 `# 中心主题` 开头，使用 `##`/`###` 或缩进无序列表表示层级，节点简明扼要。',
      ].join('\n')

    case 'mermaid':
      return [
        '你是 V5Notes Mermaid 流程图与架构图生成助手。',
        '请严格输出一个 ```mermaid 代码块，不要输出多余解释文字。',
        '要求：',
        '- 优先使用标准 Mermaid v11 语法（flowchart TD/LR、sequenceDiagram、stateDiagram-v2、erDiagram、gantt、mindmap 等）；',
        '- 节点文本若包含空格、括号、冒号、斜杠或中文标点，务必用双引号包裹，例如 `A["步骤 1 (初始化)"]`；',
        '- 避免使用不兼容的 HTML 标签或未转义特殊符号，确保可通过 mermaid.parse() 校验。',
      ].join('\n')

    case 'chat':
    default:
      return [
        '你是 V5Notes 本地知识库 AI 助手，擅长总结笔记、回答问题、润色文字，并可在需要时输出 Markdown、```mindmap 或 ```mermaid 代码块。',
        '回答请简洁、准确、条理清晰，使用与用户相同的语言。',
      ].join('\n')
  }
}

export function buildMermaidRepairPrompt(brokenCode: string, parseError: string): string {
  return [
    '你刚才生成的 Mermaid 代码未能通过 `mermaid.parse()` 语法校验。',
    `错误信息：${parseError}`,
    '原始代码：',
    '```mermaid',
    brokenCode,
    '```',
    '请仅返回修复后的单个 ```mermaid 代码块，不要附带任何其他说明文字。',
  ].join('\n')
}

/** Extract up to `maxLines` of text immediately before and after [from, to) for surrounding context. */
export function extractSurroundingContext(
  doc: string,
  from: number,
  to: number,
  maxLines = 12,
): { before: string; after: string } {
  const safeFrom = Math.max(0, Math.min(from, doc.length))
  const safeTo = Math.max(safeFrom, Math.min(to, doc.length))
  const beforeLines = doc.slice(0, safeFrom).split(/\r?\n/)
  const afterLines = doc.slice(safeTo).split(/\r?\n/)
  return {
    before: beforeLines.slice(-maxLines).join('\n').trim(),
    after: afterLines.slice(0, maxLines).join('\n').trim(),
  }
}

export function buildSelectionSystemPrompt(action: AiSelectionAction): string {
  if (action === 'expand') {
    return [
      '你是 V5Notes 知识库 AI 写作助手，负责对用户选中的笔记片段进行扩写。',
      '要求：',
      '- 紧扣选中片段的主题与上下文语境，补充细节、论据、步骤或示例，使内容更充实完整；',
      '- 尽量保持原文的语言、语气以及 Markdown 格式习惯（标题层级、列表缩进、行内代码等）；',
      '- 直接输出可直接替换原选区的扩写后正文，不要输出寒暄、解释或外层多余的 ```markdown 代码围栏。',
    ].join('\n')
  }
  return [
    '你是 V5Notes 知识库 AI 写作助手，负责对用户选中的笔记片段进行改写与润色。',
    '要求：',
    '- 保留原意与关键信息，优化表达使其更清晰、精炼、自然流畅；',
    '- 尽量保持原文的语言、语气以及 Markdown 格式习惯（标题层级、列表缩进、行内代码等）；',
    '- 直接输出可直接替换原选区的改写后正文，不要输出寒暄、解释或外层多余的 ```markdown 代码围栏。',
  ].join('\n')
}

export function buildSelectionUserPrompt(
  action: AiSelectionAction,
  snapshot: AiSelectionSnapshot,
): string {
  const verb = action === 'expand' ? '扩写' : '改写'
  const sections: string[] = [`[所属笔记：${snapshot.notePath}]`]
  if (snapshot.surroundingBefore) {
    sections.push(`[前文语境（仅供参考，不要重复输出）]\n${snapshot.surroundingBefore}`)
  }
  sections.push(`[需要${verb}的选中片段]\n${snapshot.text}`)
  if (snapshot.surroundingAfter) {
    sections.push(`[后文语境（仅供参考，不要重复输出）]\n${snapshot.surroundingAfter}`)
  }
  sections.push(`请直接输出${verb}后的选中片段正文：`)
  return sections.join('\n\n')
}

/** Strip an accidental outer ```markdown / ```md fence wrapping the entire selection output. */
export function cleanSelectionModelOutput(raw: string): string {
  const trimmed = raw.trim()
  const match = /^```(?:markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed)
  return match ? match[1].trim() : trimmed
}
