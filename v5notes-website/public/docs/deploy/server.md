# V5Notes 服务端部署手册

> 首次部署推荐从《[安装手册](install.md)》开始：它按部署对象给出完整的 Docker Compose、第三方登录落地页、公开阅读站与上线检查流程。本手册补充独立进程部署、PostgreSQL 切换与备份细节。

V5Notes 服务端同时支撑 **V5Notes Vault（本地优先同步、分享与整站发布）**、**V5Notes Cloud（纯云端笔记）** 以及 **V5Notes Admin（管理后台）**。所有数据库表均由后端启动时的 **Flyway** 自动创建和升级（内置 MySQL 与 PostgreSQL 双套方言脚本，无需手工导入旧版 SQL）。

## 1. 部署架构与环境要求

- **后端服务（`v5notes2`）**：JDK 21、Maven 3.9+，默认监听 `8080` 端口，统一承接 `/vault/v1/**`、`/client/notes/**`、`/notes/**` 与 `/system/**` 请求。
- **管理后台（`v5notes-admin2`）**：Node.js 22.12+、pnpm 10+，静态构建产物由 Nginx 托管，通过 `/prod-api/` 反向代理到后端。
- **公开阅读站（`v5notes-publish`）**：零框架高性能前端，承载单篇笔记分享与知识库整站发布，通过 `/vault/v1/` 访问公开只读接口。
- **数据层**：MySQL 8.4（或 PostgreSQL 15+）与 Redis 7.4。

## 2. 方式一：Docker Compose 一键部署（推荐）

适合首次体验与单机生产环境。Compose 会一键拉起数据库、缓存、后端 API（`v5notes2-api`）与管理后台（`v5notes2-admin`）。

1. 进入 `v5notes2` 目录执行 Maven 打包构建后端制品；
2. 进入 `v5notes-admin2` 目录执行 `pnpm install` 与 `pnpm build` 构建管理后台静态文件；
3. 进入 `v5notes2/docker` 目录，参考示例文件配置连接凭据后，使用 Docker Compose 启动全部服务。

启动完成后，管理后台默认访问地址为 `http://localhost:8988`，后端 API 默认访问地址为 `http://localhost:8080`。

## 3. 方式二：独立进程与 Nginx 生产部署

适合已有数据库与缓存实例，或需要挂载独立 HTTPS 域名的生产服务器：

1. **运行后端 API**：在服务器配置好数据库方言、数据源与缓存连接后，以生产配置启动后端制品。
2. **托管管理后台**：将 `v5notes-admin2/dist/` 放到 Nginx 站点根目录，为单页应用配置回退至 `index.html`，并将 `/prod-api/` 反向代理至后端 `8080` 端口（代理目标末尾加斜杠以剥离前缀，并按需放宽上传体积限制）。

## 4. 方式三：使用 PostgreSQL 数据库

后端通过数据库方言开关统一切换方言与 Flyway 迁移目录：

1. 在 PostgreSQL 中先创建空库 `v5notes2`；
2. 将方言设为 `postgresql`，并配置对应的 PostgreSQL 数据源连接与账户；
3. 启动后端后，Flyway 会自动执行 PostgreSQL 目录下的全部方言迁移脚本（请勿将 MySQL 脚本导入 PostgreSQL）。

## 5. 部署公开阅读站（v5notes-publish）

如需使用 V5Notes Vault 的 **单篇笔记分享** 与 **知识库整站发布** 功能，请一并部署 `v5notes-publish`（详细步骤与 Nginx 配置见《[安装手册](install.md)》第 5 节）：

1. 进入 `v5notes-clients/v5notes-publish` 执行 `pnpm install` 与 `pnpm build`；
2. 将 `dist/` 托管至独立分享域名；
3. 在 Nginx 中配置单页路由回退至 `index.html`，并将 `/vault/v1/` 转发至后端 `8080` 端口的 `/vault/v1/` 路径。

## 6. 数据备份与上线前检查

- **需要定期备份的数据目录**：`v5notes2/docker/mysql/data`（数据库）、`v5notes2/docker/redis/data`（缓存持久化）与 `v5notes2/docker/uploadfile`（上传与同步附件）。
- **上线前检查**：
  1. 首次登录管理后台后立即修改初始管理员密码；
  2. 为数据库与缓存设置独立强密码，且仅限内网访问；
  3. 生产环境更换默认的签名与接口加解密配置，且不将生产配置文件提交到版本库；
  4. 为管理后台、API 与公开阅读站全面启用 HTTPS。
