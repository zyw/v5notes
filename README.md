# V5Notes

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md)

[![Release](https://img.shields.io/badge/Release-v3.0.0-2F6F4E)](docs/releases/v3.0.0.md)
[![Java](https://img.shields.io/badge/Java-21-4479A1?logo=openjdk&logoColor=white)](v5notes2/)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-4.1-6DB33F?logo=springboot&logoColor=white)](v5notes2/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vuedotjs&logoColor=white)](v5notes-admin2/)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](v5notes-clients/v5notes-vault-client/)
[![License](https://img.shields.io/badge/License-Apache%202.0%20%2F%20MIT-blue)](LICENSE)

知识留在本地，云端由你掌控。

V5Notes 是一套以**本地优先知识库（V5Notes Vault）**为核心、兼顾**轻量纯云端写作（V5Notes Cloud）**的 Markdown 知识管理系统，同时支持**官方云服务**与**私有自部署**。本地文件夹就是你的知识库，正文以标准 `.md` 明文落盘，支持多库管理、跨库全文搜索、思维导图、Mermaid、AI 助手与 MCP、增量云同步、单篇分享、整站公开阅读以及插件与主题生态。

本文说明核心组件：[`v5notes-vault-client`](v5notes-clients/v5notes-vault-client/)、[`v5notes-client2`](v5notes-clients/v5notes-client2/)、[`v5notes-publish`](v5notes-clients/v5notes-publish/)、[`v5notes-admin2`](v5notes-admin2/) 与 [`v5notes2`](v5notes2/)。完整使用手册与开发文档见 [`v5notes-docs`](v5notes-docs/README.md)，最新更新说明见 [v3.0.0 发布说明](docs/releases/v3.0.0.md)。

## 目录

- [它解决什么问题](#它解决什么问题)
- [产品架构与组件](#产品架构与组件)
- [界面截图](#界面截图)
- [功能一览](#功能一览)
- [技术栈](#技术栈)
- [环境准备](#环境准备)
- [本地运行](#本地运行)
- [部署](#部署)
- [二次开发与扩展](#二次开发与扩展)
- [配置](#配置)
- [常见问题](#常见问题)
- [上线前检查](#上线前检查)
- [文档中心](#文档中心)
- [后期功能规划](#后期功能规划)

## 它解决什么问题

云笔记很好用，直到你想把数据拿回来；本地 Markdown 很自由，直到多库检索、版本回退、多设备同步和对外分享把事情变乱。V5Notes 把本地明文存储、可选云同步、公开阅读站与组织管理合成一套既能离线单机使用、也能私有部署或接入官方云的系统。

| 你遇到的情况 | V5Notes 的做法 |
| --- | --- |
| 担心平台锁定，希望正文始终以纯文件留在本地 | **V5Notes Vault** 直接读写本地文件夹，正文为 `.md`，附件在 `attachments/`，元数据隔离在 `.v5notes/`，零网络即可使用 |
| 需要在多台电脑同步，但不想依赖第三方网盘 | 按需绑定官方云服务或私有服务器，增量同步正文与附件，支持 OSS/S3 预签名直传与冲突副本保护 |
| 临时或办公电脑不想维护本地文件夹 | **V5Notes Cloud** 提供纯云端轻量桌面客户端，即登即写，保留 30 天回收站与历史版本 |
| 想把单篇笔记或整套知识库发给同事或公开发布 | 内置单篇分享（有效期/密码）与知识库整站发布，由 **V5Notes Publish** 提供带目录树、大纲和全站搜索的阅读体验 |
| 需要画图、思维导图或 AI 辅助写作与外部代理协作 | 内置 Mermaid、`v5-mindmap` 思维导图（`.mind` 与嵌入式）、多服务商 AI 助手及按库授权的 MCP 服务 |
| 改乱了内容，或需要给家人和小团队管账号与审核发布 | 正文保留可预览、可按行对比的历史版本；管理后台集中处理用户、配额、副本、发布审批、敏感词与扩展市场 |

## 产品架构与组件

```mermaid
flowchart LR
  Vault["V5Notes Vault<br/>本地优先主力客户端"] -->|"/vault/v1"| API["v5notes2<br/>Java API"]
  Cloud["V5Notes Cloud<br/>轻量纯云端客户端"] -->|"/client/notes"| API
  Publish["V5Notes Publish<br/>公开阅读站"] -->|"/public/v1"| API
  Admin["V5Notes Admin<br/>管理后台"] -->|"/notes · /system · /basics"| API
  API --> DB[("MySQL 8.4 / PostgreSQL")]
  API --> Redis[("Redis 7.4")]
  API --> Storage["本地文件 / OSS / S3"]
```

| 组件 | 目录 | 定位与职责 | 技术 |
| --- | --- | --- | --- |
| **V5Notes Vault** | [`v5notes-clients/v5notes-vault-client`](v5notes-clients/v5notes-vault-client/) | 主力桌面客户端：本地优先知识库、多库轨道、SQLite FTS5 搜索、AI/MCP、增量同步、分享发布、插件与主题 | Vue 3.5、TypeScript、Tauri 2、Rust、`@v5md/*` 0.1.1 |
| **V5Notes Cloud** | [`v5notes-clients/v5notes-client2`](v5notes-clients/v5notes-client2/) | 轻量纯云端桌面客户端：免维护本地目录，直连云端笔记、30 天回收站与历史版本 | Vue 3.5、TypeScript、Tauri 2、`@v5md/*` 0.1.1 |
| **V5Notes Publish** | [`v5notes-clients/v5notes-publish`](v5notes-clients/v5notes-publish/) | 公开阅读端：零 UI 框架渲染单篇分享（`/s/{token}`）与整站发布（`/p/{slug}/...`） | TypeScript、Vite 6、`simple-mind-map` |
| **V5Notes Admin** | [`v5notes-admin2`](v5notes-admin2/) | 管理后台：组织权限、审计监控、Vault 空间/副本/配额/附件/扩展市场、发布审核与 Cloud 笔记管理 | Vue 3.5、TypeScript、Element Plus 2.14、Vite 8 |
| **V5Notes Server** | [`v5notes2`](v5notes2/) | 后端服务：认证、Vault 同步与发布、云笔记、文件存储与管理接口 | Java 21、Spring Boot 4.1.2、MyBatis-Plus、Sa-Token、Flyway |

仓库内同时包含文档中心 [`v5notes-docs`](v5notes-docs/)、官方网站 [`v5notes-website`](v5notes-website/)、扩展 API 与脚手架 [`v5notes-clients/packages`](v5notes-clients/packages/) 以及内置思维导图插件 [`v5notes-clients/plugins/v5-mindmap`](v5notes-clients/plugins/v5-mindmap/)。

> **双客户端边界**：同一账号可登录 Vault 与 Cloud，但二者默认各自独立——Cloud 笔记存在服务端目录树中，Vault 知识库存在本机文件夹中并可选云同步。Vault 客户端内置了整库 Zip 导出与 Cloud ↔ Vault 迁移指引；切勿把开启官方同步的 Vault 库放进第三方网盘同步目录中，以免产生双重冲突。

## 界面截图

以下截图来自实际运行的界面，覆盖本地优先主力客户端（V5Notes Vault）、公开阅读端（V5Notes Publish）、轻量云端客户端（V5Notes Cloud）与管理后台（V5Notes Admin）。

### V5Notes Vault（本地优先主力客户端）

| 主工作区（浅色） | 主工作区（深色） |
|:---:|:---:|
| ![main1](images/vault-client/main1.png) | ![main2](images/vault-client/main2.png) |

| 全部库中枢（浅色） | 全部库中枢（深色） |
|:---:|:---:|
| ![all-libs1](images/vault-client/all-libs1.png) | ![all-libs2](images/vault-client/all-libs2.png) |

| 跨库全局搜索（浅色） | 跨库全局搜索（深色） |
|:---:|:---:|
| ![global-search1](images/vault-client/global-search1.png) | ![global-search2](images/vault-client/global-search2.png) |

| 库设置（浅色） | 库设置（深色） |
|:---:|:---:|
| ![lib-setting1](images/vault-client/lib-setting1.png) | ![lib-setting2](images/vault-client/lib-setting2.png) |

| 全局设置（浅色） | 全局设置（深色） |
|:---:|:---:|
| ![global-setting1](images/vault-client/global-setting1.png) | ![global-setting2](images/vault-client/global-setting2.png) |

### V5Notes Publish（公开阅读端）

| 知识库整站发布（浅色 · 画纸主题） | 知识库整站发布（深色 · 文档主题） |
|:---:|:---:|
| ![publish-site1](images/vault-client/publish-site1.png) | ![publish-site](images/vault-client/publish-site.png) |

| 单篇笔记分享（浅色 · 纸墨主题） | 单篇笔记分享（深色 · 画纸主题） |
|:---:|:---:|
| ![note-fx](images/vault-client/note-fx.png) | ![note-fx2](images/vault-client/note-fx2.png) |

### V5Notes Cloud（轻量纯云端客户端）

| 登录（浅色） | 登录（深色） |
|:---:|:---:|
| ![登录-浅](images/client/登录-浅.png) | ![登录-深](images/client/登录-深.png) |

| 工作区首页 | 深色主题 |
|:---:|:---:|
| ![home-img](images/client/home-img.png) | ![home-dark](images/client/home-dark.png) |

| 编辑模式 | 预览模式 |
|:---:|:---:|
| ![编辑模式](images/client/编辑模式.png) | ![预览模式](images/client/预览模式.png) |

| 源码模式 | 查找 |
|:---:|:---:|
| ![源码模式](images/client/源码模式.png) | ![查找](images/client/查找.png) |

| 大纲 | 命令面板 |
|:---:|:---:|
| ![大纲操作](images/client/大纲操作.png) | ![命令面板](images/client/命令面板.png) |

| 回收站 | 历史版本 |
|:---:|:---:|
| ![回收站](images/client/回收站.png) | ![历史版本](images/client/历史版本.png) |

| 设置 |
|:---:|
| ![设置](images/client/设置.png) |

### V5Notes Admin（管理后台）

| 登录（浅色） | 登录（深色） |
|:---:|:---:|
| ![login-light](images/admin/login-light.png) | ![login-dark](images/admin/login-dark.png) |

| 工作台（浅色） | 工作台（深色） |
|:---:|:---:|
| ![home-light](images/admin/home-light.png) | ![home-dark](images/admin/home-dark.png) |

| 笔记管理 | 成员管理 |
|:---:|:---:|
| ![notes-light](images/admin/notes-light.png) | ![user-light](images/admin/user-light.png) |

| 笔记历史版本 |
|:---:|
| ![his-light](images/admin/his-light.png) |

## 功能一览

**本地优先知识库（V5Notes Vault）**

- **明文落盘，零格式锁定**：打开任意本地文件夹即为知识库，笔记为标准 `.md`，图片与音视频统一存于 `attachments/`，元数据与本地回收站隔离在 `.v5notes/`。
- **多库轨道与「全部库」中枢**：支持多库置顶/隐藏、节气库色与自定义徽标、目录扫描找回、系统托盘常驻、自定义快捷键与整库 Zip 备份。
- **SQLite FTS5 跨库全文检索**：支持筛选语法（`vault:`、`ext:`、`in:title`、`is:trash`、`>` 命令）、右侧实时预览以及命令/设置项直达。
- **版本历史与差异对比**：持久化版本快照，支持按修订号预览/恢复、行级差异对比与「仅看变更」视图。
- **编辑器、图表与思维导图**：统一使用 `@v5md/*` 0.1.1（支持所见即所得、预览、源码模式与音视频插入），内置 Mermaid 与 `v5-mindmap` 思维导图插件（`.mind` 文件与 Markdown 嵌入式导图）。
- **内置 AI 助手与 MCP 服务**：支持多服务商导入、流式思考过程展示、选区改写/扩写/插入、对话附件与 Markdown/导图/Mermaid 生成；内置 MCP 服务端并支持按库粒度授权外部代理访问。
- **插件与主题生态**：全局级 `PluginHost` 与 `ThemeHost`，支持双层设置（库层/全局层）、安全模式、自定义文档类型、本地 Zip 导入安装与一键卸载，内置「林墨」「晚晴」等主题。

**增量云同步、单篇分享与整站发布**

- **官方云 / 自部署随心切换**：在「全局设置 → 账户」一键切换官方服务器或私有部署服务器；新设备可一键拉取云端库，删除云端库时自动解除绑定并保留本地文件。
- **批量增量同步与对象存储直传**：`note-vault-sync` 支持批量上传、分页同步、冲突副本保护与副本管理；附件与公开资源支持 OSS/S3 预签名直传、ETag 校验与 CDN 分发。
- **单篇分享与知识库站点**：单篇笔记支持有效期、访问密码与快照更新；知识库站点支持私有 / 不公开链接 / 公开三态、自定义域名 DNS 验证、发布快照回滚、近 14 天访问统计、音视频与思维导图公开预览。

**轻量纯云端写作（V5Notes Cloud）与组织管理后台（V5Notes Admin）**

- **V5Notes Cloud**：免维护本地目录，支持混合目录树、编辑/预览/源码三模式、专注模式、大纲、正文查找、30 天云端回收站与历史版本恢复。
- **V5Notes Admin**：提供用户、部门、岗位、角色、菜单、字典、通知与操作/登录审计；新增 **Vault 管理**（空间、副本、配额、跨库附件列表、扩展市场管理）与 **发布与内容安全治理**（发布审批流、敏感词库、内容举报处置与发布封禁）。
- **认证与安全**：支持访问令牌 + 30 天一次性轮换刷新令牌、邮箱验证码注册与第三方 OAuth 登录；桌面端使用操作系统钥匙串保存会话令牌，不保存明文密码；全端支持简体中文、繁体中文与英文。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 后端 | Java 21、Spring Boot 4.1.2、MyBatis-Plus 3.5、Sa-Token 1.46、Flyway、Redisson、Hutool、AWS SDK S3 |
| 管理后台 | Vue 3.5、TypeScript、Vite 8、Element Plus 2.14、Pinia、UnoCSS、vue-i18n |
| 桌面客户端（Vault / Cloud） | Vue 3.5、TypeScript、Vite 6、Tauri 2、Rust、`@v5md/*` 0.1.1、SQLite FTS5（Vault） |
| 公开阅读端（`v5notes-publish`） | TypeScript、Vite 6、`simple-mind-map`（零 UI 框架） |
| 数据与存储 | MySQL 8.4 或 PostgreSQL，Redis 7.4，本地文件或兼容 S3 的对象存储 |
| 部署与发版 | Docker Compose、可执行 Jar、Nginx、GitHub Actions（macOS / Windows / Linux） |

后端按 Maven 多模块组织，`groupId` 为 `xin.v5ai`：

| 模块 | 职责 |
| --- | --- |
| `note-admin` | 启动入口 `xin.v5ai.V5Notes2Application`，登录、验证码、令牌、邮箱注册与 OAuth |
| `note-modules/note-vault-sync` | Vault 增量同步、副本与配额、单篇分享、整站发布、审批治理、扩展目录（`/vault/v1/**`、`/public/v1/**`） |
| `note-modules/note-notes` | Cloud 目录树、笔记、搜索、回收站、历史版本（`/client/notes/**`、`/notes/**`） |
| `note-modules/note-system` | 用户、角色、菜单、字典、部门、客户端 |
| `note-modules/note-basics` | 本地文件与 S3/OSS 预签名直传文件服务 |
| `note-common` / `note-extend` / `note-api` | 安全、缓存、数据访问、加解密等基础设施 |

数据库结构在 API 启动时由 Flyway 自动迁移，脚本位于 `v5notes2/note-admin/src/main/resources/db/migration`（当前已演进至 `V45`），内置 MySQL 与 PostgreSQL 双套方言脚本。

## 环境准备

| 工具 | 版本 |
| --- | --- |
| JDK | 21 |
| Maven | 3.9 或更高 |
| Node.js | 22.12+、24 或 26 |
| pnpm | 10 或更高（用于管理后台、公开阅读端与官网） |
| npm | 用于 Vault 与 Cloud 桌面客户端 |
| Rust | 稳定版（仅打包桌面安装包或运行 `tauri dev` 时需要） |
| 数据库 | MySQL 8.4 或 PostgreSQL 15+ |
| Redis | 7.4 |

## 本地运行

先准备好 MySQL 和 Redis，再按 `v5notes2/note-admin/src/main/resources/application-dev.yml` 核对连接（开发库默认名为 `v5notes2-dev`）。

```bash
# 1. 后端，默认端口 8080。首次启动自动执行 Flyway 迁移。
cd v5notes2
mvn -DskipTests package
java -jar note-admin/target/v5notes2.jar --spring.profiles.active=dev
```

```bash
# 2. 管理后台。默认端口 80，/dev-api 代理到 http://localhost:8080。
# 80 端口需要权限时，修改 .env.development 里的 VITE_APP_PORT。
cd v5notes-admin2
pnpm install
pnpm dev
```

```bash
# 3. V5Notes Vault（主力客户端）。Vite 开发端口为 1421。
cd v5notes-clients/v5notes-vault-client
npm install
npm run tauri dev    # 完整桌面壳（打开/新建本地库、钥匙串等需桌面壳）
npm test
```

```bash
# 4. V5Notes Cloud（纯云端客户端）。Vite 开发端口为 1420。
cd v5notes-clients/v5notes-client2
npm install
npm run dev          # 只跑页面
npm run tauri dev    # 带桌面壳
npm test
```

```bash
# 5. V5Notes Publish（公开阅读端，可选）。默认端口 5177，/public/v1 代理到 8080。
cd v5notes-clients/v5notes-publish
pnpm install
pnpm dev
```

接口文档由 SpringDoc 默认开启。

## 部署

数据库表由 API 启动时的 Flyway 自动创建与升级。使用 Flyway 时，不要再对同一个库手工执行 `v5notes2/script/sql`。更完整的生产配置见 [服务端部署手册](v5notes-docs/deploy/server.md) 与 [客户端安装与接入指南](v5notes-docs/deploy/client.md)。

### 方式一：Docker Compose

适合首次快速部署与单机生产。Compose 会拉起 MySQL 8.4、Redis 7.4、API 和管理后台；镜像只复制已构建产物，不在容器内编译源码。

```bash
cd v5notes2
mvn -DskipTests package

cd ../v5notes-admin2
pnpm install
pnpm build

cd ../v5notes2/docker
cp env.example .env    # 对外服务前先改密码
docker compose up -d --build
```

| 服务 | 默认地址 |
| --- | --- |
| 管理后台 | http://localhost:8988 |
| API | http://localhost:8080 |
| MySQL | `localhost:3306`，库名 `v5notes2` |
| Redis | `localhost:6379` |

需要备份时，拷走这三个目录：

| 数据 | 位置 |
| --- | --- |
| 数据库 | `v5notes2/docker/mysql/data` |
| 缓存持久化 | `v5notes2/docker/redis/data` |
| 上传与同步文件 | `v5notes2/docker/uploadfile` |

MySQL 官方镜像只在数据目录为空时初始化 root 密码。已经启动过再改 `MYSQL_ROOT_PASSWORD`，要同时改 `.env` 里的数据源密码，或清空数据目录后重建。

### 方式二：Jar 与 Nginx

适合已有 MySQL、Redis，或要把管理后台挂载到现有 HTTPS 域名后面的场景。

1. 打包 API，用 `prod` 配置启动：

```bash
cd v5notes2
mvn -DskipTests package

export V5NOTES_DB_DIALECT=mysql
export V5NOTES_DATASOURCE_MYSQL_URL='jdbc:mysql://127.0.0.1:3306/v5notes2?useUnicode=true&characterEncoding=utf8&serverTimezone=Asia/Shanghai&useSSL=false&allowPublicKeyRetrieval=true&nullCatalogMeansCurrent=true'
export V5NOTES_DATASOURCE_MYSQL_USERNAME=v5notes
export V5NOTES_DATASOURCE_MYSQL_PASSWORD='请替换'
export V5NOTES_REDIS_HOST=127.0.0.1
export V5NOTES_REDIS_PASSWORD='请替换'
export V5NOTES_JWT_SECRET='请替换为一串足够长的随机字符串'

java -jar note-admin/target/v5notes2.jar --spring.profiles.active=prod
```

用 systemd 托管时，可将环境变量写入 `/etc/v5notes2.env`：

```ini
[Unit]
Description=V5Notes API
After=network.target

[Service]
WorkingDirectory=/opt/v5notes/v5notes2
EnvironmentFile=/etc/v5notes2.env
ExecStart=/usr/bin/java -Xms512m -Xmx512m -jar /opt/v5notes/v5notes2/note-admin/target/v5notes2.jar --spring.profiles.active=prod
Restart=on-failure
User=v5notes

[Install]
WantedBy=multi-user.target
```

2. 构建管理后台并用 Nginx 托管 `dist/`（生产接口前缀为 `/prod-api`）：

```bash
cd v5notes-admin2
pnpm install
pnpm build
```

```nginx
server {
    listen 80;
    server_name notes.example.com;
    root /var/www/v5notes-admin;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /prod-api/ {
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_pass http://127.0.0.1:8080/;
        client_max_body_size 10000m;
    }
}
```

`proxy_pass` 末尾的 `/` 会去掉 `/prod-api` 前缀，后端收到的仍是 `/auth/login` 这样的路径。

### 方式三：PostgreSQL

API 用同一个开关切换方言与 Flyway 目录。先建空库 `v5notes2`，再启动：

```bash
export V5NOTES_DB_DIALECT=postgresql
export V5NOTES_DATASOURCE_POSTGRESQL_URL='jdbc:postgresql://127.0.0.1:5432/v5notes2'
export V5NOTES_DATASOURCE_POSTGRESQL_USERNAME=v5notes
export V5NOTES_DATASOURCE_POSTGRESQL_PASSWORD='请替换'
```

Docker Compose 默认附带的是 MySQL。使用外部 PostgreSQL 时，把 API 的方言与连接指向该实例，不要将 MySQL 脚本导入 PostgreSQL。

### 方式四：公开阅读站（`v5notes-publish`）

如需启用 V5Notes Vault 的单篇分享与知识库整站发布，构建并托管 `v5notes-publish`：

```bash
cd v5notes-clients/v5notes-publish
pnpm install
pnpm build
```

```nginx
server {
    listen 80;
    server_name share.example.com;
    root /var/www/v5notes-publish/dist;
    index index.html;

    location /public/v1/ {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

部署完成后，在管理后台开启发布/分享开关并配置对应的分享域名。

### 方式五：桌面安装包

可直接从 [GitHub Releases](https://github.com/zyw/v5notes/releases) 下载 macOS（Apple Silicon / Intel）、Windows x64、Linux（x64 / ARM64）预编译安装包，或本机安装 Rust 后自行构建：

```bash
# 构建 V5Notes Vault
cd v5notes-clients/v5notes-vault-client
npm install
npm run tauri build

# 构建 V5Notes Cloud
cd v5notes-clients/v5notes-client2
npm install
npm run tauri build
```

安装包生成在各自项目的 `src-tauri/target/release/bundle/` 下。应用内自动更新分别读取 GitHub Releases 上的 `vault-latest.json`（Vault）与 `latest.json`（Cloud）。若服务端的客户端编号、登录 RSA 公钥或官方服务器地址与仓库默认值不同，打包前设置：

```bash
export VITE_OFFICIAL_SERVER='官方服务器 API 地址'
export VITE_CLIENT_ID='与 sys_client 中一致的客户端编号'
export VITE_API_PUBLIC_KEY='与服务端 api-decrypt 成对的公钥'
```

### 第一次打开

1. **离线体验 Vault**：直接安装并打开 V5Notes Vault，点击「新建库」或「打开文件夹」，无需账号和网络即可开始写作。
2. **接入自部署服务端**：
   - 打开管理后台（Docker 默认 [http://localhost:8988](http://localhost:8988)），初始管理员为 `admin` / `admin123`（需验证码），进入后立即修改密码；
   - 新建用户并将用户类型设为「客户端用户」（`cli_user`）；
   - 在 **V5Notes Vault** 的「全局设置 → 账户」中切换为**自定义服务器**并填入 API 地址（如 `http://192.168.1.10:8080`）登录后，在任意库的「库设置 → 同步」开启云同步；
   - 如使用 **V5Notes Cloud**，在登录页填写 API 地址并用该 `cli_user` 账号登录。

## 二次开发与扩展

各个目录职责清晰，可按需独立演进：

| 想做的事 | 从这里开始 |
| --- | --- |
| Vault 同步、副本、配额、分享与整站发布接口 | `v5notes2/note-modules/note-vault-sync` |
| Cloud 笔记、目录、回收站或版本接口 | `v5notes2/note-modules/note-notes` |
| 登录、验证码、访问令牌、刷新令牌与 OAuth | `v5notes2/note-admin` 中的 `xin.v5ai.web` |
| 用户、角色、菜单、字典 | `v5notes2/note-modules/note-system` |
| 本地文件与 OSS/S3 预签名直传 | `v5notes2/note-modules/note-basics` |
| 管理后台页面与接口 | `v5notes-admin2/src/views` 与 `src/api` |
| Vault 主力客户端与扩展运行时 | `v5notes-clients/v5notes-vault-client/src` 与 `src-tauri` |
| Cloud 客户端界面 | `v5notes-clients/v5notes-client2/src` |
| 公开阅读站页面与主题 | `v5notes-clients/v5notes-publish/src` |
| 数据库表结构迁移 | `v5notes2/note-admin/src/main/resources/db/migration` |

**开发 Vault 插件与主题**

V5Notes Vault 提供全局级插件与主题宿主，可使用仓库内脚手架快速创建项目：

- 插件 API 类型包：[`v5notes-clients/packages/vault-plugin-api`](v5notes-clients/packages/vault-plugin-api/)
- 插件脚手架：[`v5notes-clients/packages/create-vault-plugin`](v5notes-clients/packages/create-vault-plugin/)
- 主题脚手架：[`v5notes-clients/packages/create-vault-theme`](v5notes-clients/packages/create-vault-theme/)
- 官方示例插件（思维导图）：[`v5notes-clients/plugins/v5-mindmap`](v5notes-clients/plugins/v5-mindmap/)

详细架构规范、Flyway 双库迁移约定与插件开发指南见 [二次开发手册](v5notes-docs/dev/secondary-dev.md) 和 [Vault 插件与主题开发手册](v5notes-docs/dev/vault-plugin.md)。各子目录也有独立说明：[v5notes2/README.md](v5notes2/README.md)、[v5notes-admin2/README.md](v5notes-admin2/README.md)、[v5notes-vault-client/README.md](v5notes-clients/v5notes-vault-client/README.md)、[v5notes-client2/README.md](v5notes-clients/v5notes-client2/README.md)、[v5notes-publish/README.md](v5notes-clients/v5notes-publish/README.md)。

## 配置

未设置环境变量时，使用对应 profile 配置文件中的默认值。生产环境请显式设置密码和密钥。

| 变量 | 作用 |
| --- | --- |
| `V5NOTES_SERVER_PORT` | API 端口，默认 `8080` |
| `V5NOTES_DB_DIALECT` | `mysql` 或 `postgresql` |
| `V5NOTES_DATASOURCE_MYSQL_URL` | MySQL 连接串 |
| `V5NOTES_DATASOURCE_MYSQL_USERNAME` / `PASSWORD` | MySQL 账号 |
| `V5NOTES_DATASOURCE_POSTGRESQL_URL` | PostgreSQL 连接串 |
| `V5NOTES_DATASOURCE_POSTGRESQL_USERNAME` / `PASSWORD` | PostgreSQL 账号 |
| `V5NOTES_REDIS_HOST` / `PORT` / `PASSWORD` | Redis |
| `V5NOTES_JWT_SECRET` | 登录 JWT 密钥 |
| `V5NOTES_API_DECRYPT_PUBLIC_KEY` / `PRIVATE_KEY` | 接口加解密密钥，需与前端成对 |
| `VITE_OFFICIAL_SERVER` | Vault 客户端内置的官方服务器 API 地址 |
| `VITE_CLIENT_ID` | 客户端编号，对应服务端 `sys_client` |
| `VITE_API_PUBLIC_KEY` | 客户端登录加密用的公钥 |

Docker Compose 使用 `v5notes2/docker/.env`，变量名见 [env.example](v5notes2/docker/env.example)。

<details>
<summary>邮件、短信和第三方登录</summary>

| 变量 | 作用 |
| --- | --- |
| `V5NOTES_MAIL_ENABLED` / `DRY_RUN` / `HOST` / `PORT` / `FROM` / `USER` / `PASSWORD` | SMTP 邮件与验证码注册 |
| `V5NOTES_SMS_ALIBABA_*` | 阿里云短信 |
| `V5NOTES_SMS_TENCENT_*` | 腾讯云短信 |
| `V5NOTES_JUSTAUTH_ADDRESS` / `CLIENT_ADDRESS` | 管理端 / 客户端 OAuth 回调基址 |
| `V5NOTES_GITEE_CLIENT_ID` / `CLIENT_SECRET` | Gitee 登录 |
| `V5NOTES_GITHUB_CLIENT_ID` / `CLIENT_SECRET` | GitHub 登录 |

字段加密还可设置 `V5NOTES_MYBATIS_ENCRYPTOR_PASSWORD`、`PUBLIC_KEY`、`PRIVATE_KEY`。

</details>

## 常见问题

**启动后数据库里没有表。**  
确认 API 日志里 Flyway 已执行，且 `V5NOTES_DB_DIALECT` 与真实数据库一致。已有旧库时，Flyway 会按 baseline 跳过已存在版本；如需核对 baseline，请先阅读 [v5notes2/README.md](v5notes2/README.md)。

**管理后台页面能开，接口全部失败。**  
开发环境走 `/dev-api`，生产构建走 `/prod-api`。Nginx 需要把这个前缀反向代理到 API，并在 `proxy_pass` 末尾加 `/` 去掉前缀。

**客户端无法登录或连接自部署服务器。**  
依次核对：`{API地址}/client/ping` 可访问（不要把管理后台端口 `8988` 填成 API 端口 `8080`）、账号的用户类型是 `cli_user`、`clientid` 与服务端一致、登录公钥与服务端 `api-decrypt` 成对。

**分享链接或发布站点打开 404。**  
确认已部署 `v5notes-publish` 静态站点，且 Nginx 已配置 SPA 路由回退至 `index.html` 与 `/public/v1/` 反向代理，同时在管理后台开启了分享/发布开关。

**同步提示超出配额。**  
登录管理后台，在「Vault 管理 → 配额管理」中调高该用户的云端库数量、总容量或单文件大小上限。

**改了 Docker 里的数据库密码，API 仍然连不上。**  
MySQL 数据目录初始化后，只改 `MYSQL_ROOT_PASSWORD` 不会改变已有实例密码。让 `.env` 中的 root 密码与数据源密码保持一致，或在空数据目录上重新初始化。

## 上线前检查

- 修改初始管理员 `admin` 的密码，并为数据库、Redis 设置独立强密码。
- 设置 `V5NOTES_JWT_SECRET`，更换一对 API 加解密密钥，并同步更新前端与客户端。
- 不要把 `docker/.env`、生产配置和私钥提交进仓库。
- 对公网只开放管理后台、API 与公开阅读站（并启用 HTTPS）；MySQL 的 `3306` 和 Redis 的 `6379` 留在内网。
- 定期备份数据库数据目录和 `uploadfile`；若启用对象存储直传与 CDN，请按文档核对桶 CORS 与加速域名配置。

## 文档中心

完整手册位于 [`v5notes-docs`](v5notes-docs/README.md)：

- **用户手册**：[V5Notes Vault 使用手册](v5notes-docs/guide/vault-client.md) · [V5Notes Cloud 使用手册](v5notes-docs/guide/cloud-client.md) · [管理后台使用手册](v5notes-docs/guide/admin.md)
- **部署手册**：[服务端部署手册](v5notes-docs/deploy/server.md) · [客户端安装与接入指南](v5notes-docs/deploy/client.md)
- **开发手册**：[二次开发手册](v5notes-docs/dev/secondary-dev.md) · [Vault 插件与主题开发手册](v5notes-docs/dev/vault-plugin.md)
- **版本记录**：[v3.0.0 发布说明](docs/releases/v3.0.0.md)

## 后期功能规划

思维导图插件（`v5-mindmap`）与内置 AI 助手 / MCP 服务已在 `v3.0.0` 正式落地。后续计划演进的方向包括（欢迎点 [Star](https://github.com/zyw/v5notes) 并在 [Issues](https://github.com/zyw/v5notes/issues) 中投票或提出需求）：

1. **端到端加密同步与加密备份** — 在客户端侧完成正文与附件加密后再上传云端，提升私有知识库的安全边界。设计参考见 [docs/vault-encryption-backup-e2e-design.md](docs/vault-encryption-backup-e2e-design.md)。
2. **跨库 AI 知识问答与语义检索** — 在现有 AI 助手与 MCP 基础上，拓展跨笔记检索增强（RAG）与知识图谱辅助整理。
3. **移动端阅读与速记** — 面向手机与平板的轻量同步、阅读与灵感记录体验。

## 仓库

- GitHub：https://github.com/zyw/v5notes
- Gitee：https://gitee.com/zyw/v5notes

仓库根目录以 [Apache License 2.0](LICENSE) 发布。后端与管理后台的组件许可见各自目录中的 `LICENSE`（MIT）。
