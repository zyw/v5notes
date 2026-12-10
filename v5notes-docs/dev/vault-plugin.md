# V5Notes Vault 插件与主题开发手册

本手册面向希望为 **V5Notes Vault** 开发功能插件、自定义文档编辑器、Markdown 块渲染器或社区主题的开发者。

官方提供两套脚手架与一份类型包：

- 类型定义包：`@v5notes/vault-plugin-api`（`v5notes-clients/packages/vault-plugin-api`）
- 插件脚手架：`@v5notes/create-vault-plugin`（`v5notes-clients/packages/create-vault-plugin`）
- 主题脚手架：`@v5notes/create-vault-theme`（`v5notes-clients/packages/create-vault-theme`）
- 官方参考插件：`v5-mindmap`（`v5notes-clients/plugins/v5-mindmap`，完整示范了 `editor:provide` + `editor:extend` + `ui:commands`）

---

## 1. 先理解三层数据模型

Vault 插件系统将 **扩展代码**、**全局设置** 与 **库级设置** 清晰分离：

| 数据内容 | 归属层级 | 磁盘位置 | 是否随库同步 |
| --- | --- | --- | --- |
| 插件代码（`manifest.json` / `main.js`） | 全局（装一次全机可用） | `<应用配置目录>/extensions/plugins/<id>/` | 否 |
| 插件启用状态列表 | 全局 | `<应用配置目录>/extensions/community-plugins.json` | 否 |
| 主题包（`manifest.json` / `theme.css`） | 全局 | `<应用配置目录>/extensions/themes/<id>/` | 否 |
| 插件全局设置 | 全局 | `<应用配置目录>/extensions/plugins/<id>/data.json` | 否 |
| 插件库级设置 | 库级（跟随当前库） | `<库根目录>/.v5notes/plugins/<id>/data.json` | **是** |

> `<应用配置目录>` 为 Tauri App Config 目录（macOS 默认位于 `~/Library/Application Support/xin.v5ai.v5notes.vault/`）。

---

## 2. 使用脚手架 3 分钟创建第一个插件

```bash
cd v5notes-clients/packages/create-vault-plugin
npm install

# 生成插件项目
node bin/create-vault-plugin.js ../my-vault-plugin --id my-vault-plugin --name "我的插件"

cd ../my-vault-plugin
npm install
npm run build        # esbuild 打包并自动校验 manifest.json
npm run install:app  # 复制到本机 Vault 应用配置目录
```

生成的目录结构：

```text
my-vault-plugin/
├── manifest.json       # 插件清单（随包分发）
├── main.js             # 构建产物（随包分发）
├── src/main.ts         # TypeScript 源码
├── scripts/build.mjs   # esbuild 构建与 manifest 校验脚本
└── scripts/install.mjs # 一键安装到本机应用目录
```

### 最小插件示例

`manifest.json`：

```json
{
  "id": "my-vault-plugin",
  "name": "我的插件",
  "kind": "plugin",
  "version": "1.0.0",
  "minAppVersion": "0.1.0",
  "description": "一句话说明插件用途",
  "author": "your-name",
  "permissions": ["ui:commands"],
  "main": "main.js"
}
```

`main.js`（宿主通过 `new Function('Plugin', 'module', 'exports', ...)` 注入 `Plugin` 基类）：

```js
module.exports = class MyVaultPlugin extends Plugin {
  async onload() {
    this.addCommand({
      id: 'say-hello',
      name: '向当前库问好',
      callback: () => {
        const active = this.app.workspace.getActiveFile()
        const tip = active ? `当前笔记：${active.path}` : '尚未打开笔记'
        this.app.workspace.openNotice(`Hello Vault! ${tip}`)
      },
    })
  }
}
```

> **关键禁忌**：**切勿将 `@v5notes/vault-plugin-api` 打包进 `main.js`**！运行时 `Plugin` 基类由宿主注入，重复打包会导致 `instanceof Plugin` 校验失败并报错「main.js 必须导出 Plugin 子类」。在源码中仅使用 `import type`，构建时将其标记为 external（官方脚手架已默认配置）。

---

## 3. 生命周期与权限体系

### 3.1 生命周期钩子

| 钩子 | 触发时机 | 最佳实践 |
| --- | --- | --- |
| `onload()` | 应用启动或插件被启用时（不要求先打开知识库） | 在此注册命令、Ribbon、编辑器或块渲染器；禁止在模块顶层执行副作用 |
| `onunload()` | 插件被禁用、切换安全模式或应用退出时 | 释放自定义句柄；定时器/监听器建议使用 `this.register(() => ...)` 由宿主自动清理 |
| `onUserEnable()` | 用户**首次**在本机开启该插件时（全机至多执行一次） | 放置一次性欢迎提示或全局初始化逻辑 |

### 3.2 最小权限声明

在 `manifest.json` 的 `permissions` 数组中按需申请，未声明的能力调用时会抛出权限错误：

| 权限 | 允许能力 |
| --- | --- |
| `vault:read` | `app.vault.list / read / exists`（路径均相对库根目录） |
| `vault:write` | `app.vault.write / delete / rename` |
| `ui:commands` | `this.addCommand(...)` 注册到命令面板 |
| `ui:ribbon` | `this.addRibbonIcon(...)` 添加工作区工具条图标 |
| `ui:settings` | `this.addSettingTab(...)` 在设置页添加插件专属分区 |
| `ui:theme` | `app.theme.setActive(id)` 切换主题 |
| `editor:provide` | `this.registerEditorProvider(...)` 提供自定义文档编辑器 |
| `editor:extend` | `this.registerMarkdownBlock(...)` 扩展 Markdown 围栏代码块渲染与工具栏/斜杠命令 |
| `network:safe` | `app.network.request(url, opts)` 受限白名单联网（必须同时声明 `networkAllowlist`） |

**永不发放的高危权限**：`network`（无限制联网）、`publish` / `publish:*`、`sync:control`、`fs:arbitrary`、`shell`。包含这些权限的包会在校验阶段直接被拒绝。

#### `network:safe` 安全规则

```json
{
  "permissions": ["network:safe"],
  "networkAllowlist": ["api.example.com", "*.trusted.org"]
}
```

- 仅允许 `GET` / `HEAD` / `POST`；`POST` 请求体上限 **64 KiB**，响应体上限 **1 MiB**；
- 重定向最多跟随 5 跳且每一跳均重新校验白名单；
- 自动拦截包含发布类路径特征（如 `publish`、`deploy`、`wp-json/wp/v2/posts`）的请求。

---

## 4. 数据持久化（库级 vs 全局）

```ts
// 默认写入当前库（.v5notes/plugins/<id>/data.json），随库同步
const vaultCfg = await this.loadData<{ templateDir?: string }>()
await this.saveData({ templateDir: '模板' })

// 显式传入 'global' 写入本机全局目录，跨库共享
const globalCfg = await this.loadData<{ compact?: boolean }>('global')
await this.saveData({ compact: true }, 'global')
```

> 当未打开任何库时，`loadData()`（库级）返回 `null`，`saveData()` 会抛错；全局层在任意时刻均可读写。

---

## 5. 进阶扩展：自定义编辑器与 Markdown 代码块

### 5.1 注册新文档类型与编辑器（`editor:provide`）

通过 `registerEditorProvider` 配合 `docKindSpec`，你可以像官方 `v5-mindmap` 插件一样，为 Vault 增加全新的文件类型（如 `.mind` 思维导图、`.csv` 表格），并自动出现在左侧树的「新建」菜单中：

```ts
this.registerEditorProvider({
  id: 'my-mindmap-editor',
  name: '思维导图编辑器',
  docKind: 'mindmap',
  docKindSpec: {
    id: 'mindmap',
    label: '思维导图',
    newLabel: '新建思维导图',
    extension: '.mind',
    initialContent: '{"root":{"data":{"text":"{title}"},"children":[]}}',
  },
  mount(container, options) {
    // 渲染自定义画布，返回完整的 EditorSession 实现
    return session
  },
})
```

> **重要约定**：宿主在切换预览态与编辑态时只调用 `session.setEditable(editable)`，不会销毁重建 `mount`，请确保你的 `EditorSession` 正确响应 `setEditable` 与 `setMarkdown` 以保留撤销历史。

### 5.2 扩展 Markdown 围栏代码块（`editor:extend`）

需要直接在普通 `.md` 笔记中渲染可视化块（例如内嵌思维导图、自定义图表），并向工具栏与 `/` 斜杠菜单注入插入指令时，使用 `registerMarkdownBlock`：

```ts
this.registerMarkdownBlock({
  id: 'mindmap-block',
  lang: ['mindmap', 'mind'],
  toolbar: [
    {
      command: 'insert-mindmap',
      label: '插入思维导图',
      icon: '<svg viewBox="0 0 24 24">...</svg>',
      group: 'insert',
    },
  ],
  slash: [
    {
      title: '思维导图块',
      command: 'insert-mindmap',
      keywords: ['mindmap', '导图'],
    },
  ],
  commands: {
    'insert-mindmap': {
      run(ctx) {
        ctx.insertText('\n```mindmap\n# 中心主题\n## 分支一\n## 分支二\n```\n')
        ctx.focus()
      },
    },
  },
  mount(container, ctx) {
    // ctx 提供 source、theme、editable、signal、readVaultFile、openVaultFile 等能力
    // 支持读取当前库内的 .mind 相对路径并渲染
    return {
      update(nextCtx) { /* 增量更新 */ },
      destroy() { /* 销毁画布与事件监听 */ },
    }
  },
})
```

---

## 6. 开发社区主题

使用官方主题脚手架 `@v5notes/create-vault-theme` 可一键生成符合校验规范的三段式 `theme.css`：

```bash
cd v5notes-clients/packages/create-vault-theme
node bin/create-vault-theme.js ../ink-night --name "墨夜" --accent indigo --mode cool
cd ../ink-night
npm run check        # 校验 CSS 安全与变量覆盖率
npm run build        # 输出可分发包
npm run install:app  # 安装到本机 Vault 主题目录
```

**主题 CSS 强制规范**：

- 必须定义核心 Token：`--bg`、`--panel`、`--ink`、`--muted`、`--line`、`--accent`、`--accent-hover`、`--surface`、`--danger`、`--danger-bg`；
- 所有 `:root` 必须限定作用域，例如 `:root[data-community-theme='ink-night']`，防止污染其他主题；
- 禁止 `@import`、远程 `url(http...)`、`expression()`、`javascript:`、`position: fixed` 与 `* { all: unset }`，校验不通过时宿主会自动回退至内置主题并在外观页给出原因。

---

## 7. 调试、打包分发与排错

### 7.1 本地调试与安装

- **开发期热更新循环**：宿主不监听扩展目录文件变化。修改代码后执行 `npm run build && npm run install:app`，然后在 Vault 的 **全局设置 → 插件与安全** 中点击 **「禁用 → 启用」** 即可完成重载，无需重启应用。
- **用户侧 `.zip` 导入**：将 `manifest.json` 与 `main.js`（或 `theme.css`）打包为 `.zip`，用户可在 **插件与安全 → 导入本地扩展** 中一键安装。
- **扩展市场分发**：在管理后台 **Vault 管理 → 扩展市场管理** 上传并上架扩展包（或对接服务端 `/vault/v1/catalog/plugins` 接口），用户即可在客户端插件目录中一键安装。

### 7.2 常见错误速查

| 现象 | 原因与解决方法 |
| --- | --- |
| 设置页列表里完全看不到插件 | 目录名与 `manifest.id` 不一致，或 `manifest.json` 存在 JSON 语法错误（扫描器会静默跳过） |
| 提示「加载失败：main.js 必须导出 Plugin 子类」 | 误将 `@v5notes/vault-plugin-api` 打进了产物，或使用了未转为 CJS 的 ESM `export default` |
| 改完代码重新安装没有生效 | 未触发重载：在设置页对该插件执行一次「禁用 → 启用」 |
| 调用 `app.network.request` 报 `undefined` | `manifest.json` 未声明 `network:safe` 与合法的 `networkAllowlist` |
| 换台电脑后插件或全局配置不见了 | 符合预期：插件代码与 `global` 设置不随库同步，需在新设备重新安装；跟库走的设置请用默认 `'vault'` scope |
