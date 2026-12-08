# v5-mindmap（V5Notes Vault 思维导图编辑器插件）

基于开源 [SimpleMindMap](https://github.com/wanglin2/mind-map)（MIT License）构建的独立外部编辑器插件，为 `v5notes-vault-client` 提供 `.mind` 思维导图文档的创建、编辑、预览、同步、大纲定位与多格式导出能力。

## 功能特性

- **原生文档类型 `.mind`**：通过 `docKindSpec` 注册，新建菜单自动出现「新建思维导图」，走文本同步链路（支持云同步、回收站、全文检索）。
- **预览 / 编辑复用实例**：切换预览与编辑不销毁画布，保留撤销重做栈与当前视图。
- **多种结构布局**：逻辑结构图、思维导图、组织结构图、目录组织图、时间轴、鱼骨图。
- **Vault 深度融合**：自动适配当前明暗/社区主题配色、支持右侧大纲点击定位、支持从 Vault 附件库插入节点图片。
- **多格式导出**：支持导出 PNG、SVG、Markdown 大纲、XMind 与 JSON（`.mind`）。

## 开发与安装

```bash
cd v5notes-clients/plugins/v5-mindmap
npm install
npm run build        # 校验 manifest 并生成单文件 CJS main.js
npm test             # 运行单元测试与宿主加载契约测试
```

### 安装方式

1. **目录直接安装（开发期推荐）**：
   ```bash
   npm run install:app
   ```
   随后打开 Vault Client「设置 → 插件与安全」，启用「思维导图」。

2. **打包 `.zip` 本地导入**：
   ```bash
   npm run pack:zip
   ```
   在 `dist/v5-mindmap-1.1.0.zip` 生成安装包，于 Vault Client「设置 → 插件与安全 → 导入本地扩展」选择导入。
