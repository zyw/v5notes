# V5Notes 官方文档中心

欢迎使用 **V5Notes** —— 一套以 **本地优先知识库（V5Notes Vault）** 为核心、兼顾 **轻量云端写作（V5Notes Cloud）**，并同时支持 **私有自部署** 与 **官方云服务** 的新一代 Markdown 知识管理系统。

---

## 产品体系一览

| 组件 | 目录 | 定位 | 适用场景 |
| --- | --- | --- | --- |
| **V5Notes Vault（主力客户端）** | `v5notes-clients/v5notes-vault-client` | 本地优先桌面端（Tauri 2 + Vue 3 + Rust） | 个人与团队核心知识库：纯本地 `.md` 文件、思维导图、Mermaid、AI 助手与 MCP、增量云同步、单篇分享与整站发布、插件与主题生态 |
| **V5Notes Cloud（云端客户端）** | `v5notes-clients/v5notes-client2` | 轻量纯云端桌面端（Tauri 2 + Vue 3） | 办公/公用设备即登即写：无需维护本地文件夹，实时直连云端、30 天云端回收站与历史版本 |
| **V5Notes Publish（公开阅读站）** | `v5notes-clients/v5notes-publish` | 零框架高性能公开阅读 Web 应用（TS + Vite） | 承载单篇笔记分享链接与知识库整站发布，支持大纲、全站搜索、导图预览与 4 套内置主题 |
| **V5Notes Admin（管理后台）** | `v5notes-admin2` | 组织权限与 Vault 治理后台（Vue 3 + Element Plus） | 用户/部门/角色管理、Vault 云端库/副本/配额治理、发布与敏感词审核、扩展市场包管理、操作审计 |
| **V5Notes Server（后端服务）** | `v5notes2` | Java 21 + Spring Boot 4.1 多模块服务端 | 提供 `/vault/v1/**` 同步与发布服务、`/client/notes/**` 云笔记接口、`/notes/**` 与 `/system/**` 管理接口 |

---

## 文档目录

### 一、用户使用手册

1. **[用户手册（总纲）](guide/user.md)**
   产品体系与角色、三类用户快速上手路径、账号与服务器切换、写作与同步核心流程、分享发布、管理员日常治理与备份策略。
2. **[V5Notes Vault 客户端使用手册（核心）](guide/vault-client.md)**
   本地库结构、多库与云端库管理、v5md 编辑器与图表/思维导图、跨库全局搜索、AI 助手与 MCP、云同步与多端副本、单篇分享与整站发布、主题外观与备份迁移。
2. **[V5Notes Cloud 客户端（v5notes-client2）使用手册](guide/cloud-client.md)**
   服务器连接与账号登录、目录树与笔记管理、所见即所得/源码/预览三模式、历史版本与 30 天回收站、本地草稿防丢与导出设置。
3. **[V5Notes 管理后台（v5notes-admin2）使用手册](guide/admin.md)**
   工作台概览、用户与客户端账号管理、Vault 治理中心（空间、副本、附件、配额、发布审核、扩展市场）、Cloud 笔记管理与系统监控审计。

### 二、用户部署手册

1. **[安装手册](deploy/install.md)**
   Docker Compose 一键部署（后端 + 数据库 + 管理后台）、第三方登录落地页（`v5notes-oauth-landing`）部署与 OAuth 回调登记、公开阅读站（`v5notes-publish`）部署、PostgreSQL 切换、上线检查清单、备份恢复与故障排查。
2. **[服务端部署手册](deploy/server.md)**
   Docker Compose 一键部署、Jar + systemd + Nginx 生产部署、PostgreSQL 数据库切换、公开阅读站（`v5notes-publish`）部署、环境变量参考、备份恢复与上线安全检查。
3. **[Vault 对象存储直传与 CDN 部署手册](deploy/vault-oss-cdn.md)**
   三桶隔离架构、后台 `VAULT_ASSET` 存储配置、自建 MinIO 多桶与 Nginx/Cloudflare CDN 搭建、公有云对照、`vault.storage.*` 参数与上线排查。
4. **[客户端安装与接入指南](deploy/client.md)**
   Vault 客户端（macOS / Windows / Linux）安装与服务器模式切换（官方云服务 / 自部署）、Cloud 客户端安装与自编译接入配置、应用内更新与故障排查。

### 三、用户开发手册

1. **[二次开发手册](dev/secondary-dev.md)**
   多模块源码结构与后端分层、本地联调环境搭建、Flyway 双库方言迁移、接口路径与多端认证约定、雪花 ID 字符串化、接口加解密、新增第三方登录平台、Tauri 客户端与阅读站开发规范、API 文档与测试约定。
2. **[Vault 插件与主题开发手册](dev/vault-plugin.md)**
   三层数据模型、脚手架快速创建、宿主生命周期与权限体系、`App` API 与自定义编辑器（`editor:provide`）、Markdown 块扩展（`editor:extend`）、社区主题开发、打包安装与市场分发。

---

## 两种使用方式：自部署 vs 云服务

- **官方云服务**：下载 V5Notes Vault 后直接连接官方服务器即可开启多设备增量同步、单篇分享与整站发布，零运维开箱即用。
- **私有自部署**：使用 Docker Compose 或 Jar 将服务端、MySQL/PostgreSQL、Redis 与管理后台部署在自有服务器或内网 NAS 中；在 Vault 客户端「全局设置 → 账户」中切换为**自定义服务器**即可无缝接入，所有正文、附件与数据库完全由你掌控。
