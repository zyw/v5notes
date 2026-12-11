# V5Notes 安装手册

本手册面向负责部署 V5Notes 的运维人员，覆盖四个部署对象：**后端服务（Docker）**、**管理后台**、**第三方登录落地页（v5notes-oauth-landing）** 与 **公开阅读站（v5notes-publish）**，以及上线检查、备份恢复与故障排查。

---

## 1. 部署架构总览

```text
                       ┌────────────────────────────┐
   桌面端 ── /client/**,│  v5notes2 后端 API (:8080) │── MySQL 8.4 / PostgreSQL 15+
   /vault/v1/** ──────→│  （Spring Boot 4.1 / JDK21）│── Redis 7.4
                       └──────────┬─────────────────┘
                                  │ /prod-api/ 反代
                       ┌──────────┴─────────┐
   管理员浏览器 ──────→ │ 管理后台 (:8988)   │  ← v5notes-admin2 静态产物
                       └────────────────────┘
   读者浏览器 ────────→ 公开阅读站（独立域名） ←─ /public/v1/ 反代 ──→ 后端 :8080
   OAuth 回调 ───────→ 第三方登录落地页（独立域名/路径）→ 唤起 v5notes:// / v5notes-vault://
```

| 组件 | 源码目录 | 默认端口 | 必需性 |
| --- | --- | --- | --- |
| 后端 API（`v5notes2`） | `v5notes2` | 8080 | 必需 |
| 管理后台（`v5notes-admin2`） | `v5notes-admin2` | 8988 | 必需 |
| 数据库 | — | 3306 / 5432 | 必需（MySQL 8.4 或 PostgreSQL 15+） |
| 缓存 | — | 6379 | 必需（Redis 7.4） |
| OAuth 落地页（`v5notes-oauth-landing`） | `v5notes-clients/v5notes-oauth-landing` | — | 仅启用第三方登录时必需 |
| 公开阅读站（`v5notes-publish`） | `v5notes-clients/v5notes-publish` | — | 仅使用单篇分享/整站发布时必需 |

**环境要求**：Docker 与 Docker Compose（方式一），或 JDK 21 + Maven 3.9+ / Node.js 22.12+ + pnpm 10+（方式二）；所有数据库表由后端启动时的 **Flyway** 自动创建与升级，**无需手工导入任何 SQL**。

---

## 2. 方式一：Docker Compose 一键部署（推荐）

### 2.1 构建制品

Compose 使用本地构建的镜像，先产出后端 Jar 与管理后台静态文件：

```bash
# 1. 后端 Jar（产物：note-admin/target/v5notes2.jar）
cd v5notes2
mvn -DskipTests package

# 2. 管理后台静态文件（产物：dist/）
cd ../v5notes-admin2
pnpm install && pnpm build
```

### 2.2 配置环境变量

```bash
cd ../v5notes2/docker
cp env.example .env
```

按需修改 `.env`（不修改则使用内置默认值）：

```dotenv
MYSQL_DATABASE=v5notes2
MYSQL_ROOT_PASSWORD="root123#"      # 生产请改强密码
MYSQL_PORT=3306                      # 不需要从宿主机直连数据库时可注释掉

REDIS_PORT=6379
API_PORT=8080                        # 后端 API 对外端口
ADMIN_PORT=8988                      # 管理后台对外端口
JAVA_OPTS=-Xms512m -Xmx512m

# 容器内服务名固定为 mysql、redis，不要改成 localhost
V5NOTES_DB_DIALECT=mysql             # 切换 PostgreSQL 时改为 postgresql 并配置 POSTGRESQL_* 参数
V5NOTES_DATASOURCE_MYSQL_URL=jdbc:mysql://mysql:3306/v5notes2?...
V5NOTES_DATASOURCE_MYSQL_USERNAME=root
V5NOTES_DATASOURCE_MYSQL_PASSWORD="root123#"
V5NOTES_REDIS_HOST=redis
V5NOTES_REDIS_PASSWORD=ruoyi123      # 生产请改强密码

# 生产安全密钥、第三方登录（含 Vault 回调）、邮件通知与 Vault OSS 直传见 env.example
# V5NOTES_JWT_SECRET=...
# V5NOTES_JUSTAUTH_ADDRESS=https://admin.example.com
# V5NOTES_JUSTAUTH_CLIENT_ADDRESS=https://oauth.example.com
# V5NOTES_JUSTAUTH_VAULT_CLIENT_ADDRESS=https://oauth.example.com
```

### 2.3 启动

```bash
cd v5notes2/docker
docker compose up -d --build
```

Compose 一键拉起 4 个容器：

| 容器 | 镜像/构建 | 说明 |
| --- | --- | --- |
| `v5notes2-mysql` | `mysql:8.4.0` | 数据持久化在 `docker/mysql/data`，带健康检查 |
| `v5notes2-redis` | `redis:7.4.1` | AOF 持久化在 `docker/redis/data` |
| `v5notes2-api` | 本地 Dockerfile（`eclipse-temurin:21-jre` + Jar） | 挂载 `docker/uploadfile`（上传附件）与 `docker/logs` |
| `v5notes2-admin` | 本地 Dockerfile（`nginx:alpine` + dist） | 内置 Nginx：`/` 托管 SPA，`/prod-api/` 反代 API |

首次启动时，后端容器自动执行 Flyway 迁移建表（MySQL 与 PostgreSQL 双套方言脚本按 `V5NOTES_DB_DIALECT` 选择）。

### 2.4 验证

1. 管理后台：<http://localhost:8988>，默认账号 `admin / admin123`（需图形验证码），**登录后立即改密**；
2. 后端 API：`curl http://localhost:8080/client/ping`；
3. `docker compose ps` 确认 4 个容器均 `running` 且 API 健康。

### 2.5 桌面端接入

在 Vault / Cloud 客户端登录页填写 `http://<服务器IP>:8080`（或反代后的 HTTPS 地址），使用后台创建的 **客户端用户（`cli_user`）** 登录。

---

## 3. 数据库切换到 PostgreSQL（可选）

Compose 默认使用 MySQL。切换 PostgreSQL：

1. 将 Compose 中的 `mysql` 服务替换为 `postgres:15+`（或在已有 PostgreSQL 实例中创建空库 `v5notes2`）；
2. `.env` 中设置 `V5NOTES_DB_DIALECT=postgresql`，并取消 `V5NOTES_DATASOURCE_POSTGRESQL_URL/USERNAME/PASSWORD` 注释填入 PostgreSQL 连接串与账户；
3. 启动后端后，Flyway 自动执行 `db/migration/postgresql/` 目录下的全部方言脚本（**切勿将 MySQL 脚本导入 PostgreSQL**）。

独立进程部署同理：方言开关 `V5NOTES_DB_DIALECT` 同时决定 Flyway 迁移目录与数据源取哪组连接参数，未被选中的方言不会建池、不会连接。

---

## 4. 第三方登录落地页部署（v5notes-oauth-landing）

### 4.1 作用与原理

V5Notes 的桌面端不做浏览器内换票：第三方 OAuth（Gitee / GitHub，基于 JustAuth）回调先落到一个 **HTTPS 中转落地页**，再由该页通过自定义 scheme 唤起桌面应用：

- **Cloud 客户端**：`https://你的落地页/social-callback?source={provider}&code=…&state=…` → 打开 `v5notes://app/social-callback?...`
- **Vault 客户端**：回调附带 `&app=vault` → 打开 `v5notes-vault://app/social-callback?...`
- **管理后台**：回调基址 `justauth.address`，在后台登录页直接完成，不需要落地页。

落地页是纯静态文件，无需构建：

```text
v5notes-clients/v5notes-oauth-landing/
├── index.html                  # 说明页
├── social-callback/index.html  # 回调落地页（真正唤起桌面的页面）
├── assets/brand-icon.png
└── nginx.conf.example          # 两套 Nginx 示例配置
```

### 4.2 后端回调基址配置

`justauth.address` / `justauth.client-address` / `justauth.vault-client-address` 决定回调 URL 的拼装（按登录请求携带的 `app` 参数或客户端 `clientId` 自动区分，**只改基址，不要用 redirect-uri 区分端**）：

```yaml
justauth:
  address: https://admin.example.com              # 管理端（可不对外）
  client-address: https://oauth.example.com       # Cloud 落地页源，不要末尾斜杠
  vault-client-address: https://oauth.example.com # Vault；可与 client-address 同域，靠 app=vault 区分
  type:
    gitee:
      client-id: ${V5NOTES_GITEE_CLIENT_ID}
      client-secret: ${V5NOTES_GITEE_CLIENT_SECRET}
      scopes: [user_info, emails]
    github:
      client-id: ${V5NOTES_GITHUB_CLIENT_ID}
      client-secret: ${V5NOTES_GITHUB_CLIENT_SECRET}
      scopes: [user, user:email]
```

Docker 部署时通过 `.env` 注入同名环境变量即可（`V5NOTES_JUSTAUTH_ADDRESS` 等）。

### 4.3 在 OAuth 平台登记回调

在各平台（Gitee / GitHub）的 OAuth 应用设置中登记回调地址，按实际用到的端分别登记：

| 端 | 回调地址 |
| --- | --- |
| 管理后台 | `https://admin.example.com/social-callback?source=gitee` |
| Cloud 客户端 | `https://oauth.example.com/social-callback?source=gitee` |
| Vault 客户端 | `https://oauth.example.com/social-callback?source=gitee&app=vault` |

> Gitee 等平台常限制单个 OAuth 应用只能登记一个回调地址，此时需为不同端创建独立 OAuth 应用，或在同一落地页域名下用 query 区分登记。

### 4.4 Nginx 托管落地页

把 `v5notes-oauth-landing` 目录静态文件挂到 `client-address` / `vault-client-address` 对应域名（Nginx / CDN / 对象存储均可）。关键点：

- OAuth 回调通常不带尾斜杠，`location = /social-callback` 必须显式落到 `social-callback/index.html`：
  ```nginx
  location = /social-callback {
    try_files /social-callback/index.html =404;
  }
  ```
- 与管理后台同端口反代时（`nginx.conf.example` 示例 B），回调页相对路径引用的 `/assets/brand-icon.png` 需用精确 `location =` 单独放出，避免被代理到管理后台导致破图；
- 建议附加 `X-Content-Type-Options: nosniff` 与 `Referrer-Policy: no-referrer`。

### 4.5 开启功能开关

第三方登录由 `sys_config` 参数控制，默认关闭：

- **客户端第三方登录**：参数 `client.thirdPartyLogin.enable` 设为 `true`（系统管理 → 参数设置）；
- **管理端第三方登录**：参数 `sys.thirdPartyLogin.enable` 设为 `true`。

开启后，对应登录页才会展示第三方登录入口；用户首次授权后自动注册/绑定账号。

### 4.6 本地验证落地页

```bash
cd v5notes-clients/v5notes-oauth-landing
python3 -m http.server 8088
# Cloud：http://127.0.0.1:8088/social-callback/?source=gitee&code=demo&state=demo
# Vault：http://127.0.0.1:8088/social-callback/?source=gitee&code=demo&state=demo&app=vault
```

打开后页面应立即尝试唤起对应桌面应用（需已安装客户端且注册了 deep link scheme）。

---

## 5. 公开阅读站部署（v5notes-publish）

### 5.1 作用

`v5notes-publish` 是零框架静态前端，承载两类公开页面（对接后端 `/public/v1/**` 只读接口）：

- **单篇分享**：`/s/{token}`，支持密码解锁；
- **整站发布**：`/p/{slug}/...`，支持目录树、全站搜索、导图预览与主题切换。

未部署阅读站时，客户端分享/发布功能生成的链接无法访问。

### 5.2 构建与托管

```bash
cd v5notes-clients/v5notes-publish
pnpm install && pnpm build
# 产物：dist/
```

将 `dist/` 托管至独立分享域名（建议与管理后台、API 分开），Nginx 参考配置：

```nginx
server {
    listen 443 ssl http2;
    server_name notes.example.com;

    root /var/www/v5notes-publish/dist;
    index index.html;

    location /public/v1/ {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    # 单页路由回退（/s/... 与 /p/... 均由此渲染）
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

> 说明：Vite 开发态代理指向 `/public/v1`；部分旧文档沿用 `/vault/v1/` 路径描述，生产以 `/public/v1/` 为准。直连其他后端域名时可在构建前设置 `VITE_API_BASE`。

### 5.3 让客户端链接指向你的阅读站

客户端分享/发布链接的域名来自构建期配置。自部署且自建阅读站时，修改 `v5notes-clients/v5notes-vault-client/.env.production` 后重新构建客户端：

```dotenv
VITE_SHARE_BASE_URL=https://notes.example.com
```

同时核对同文件中的 `VITE_CLIENT_ID`（与服务端 `sys_client` 一致）与 `VITE_API_PUBLIC_KEY`（与后端接口加解密私钥成对）。

---

## 6. 方式二：独立进程与 Nginx 生产部署

适合已有数据库与缓存实例，或需要独立 HTTPS 域名的场景：

1. **运行后端 API**：`mvn -DskipTests package` 后以 `prod` profile 启动 `note-admin/target/v5notes2.jar`，通过环境变量注入数据源、Redis、方言与加解密配置（命名见 `application-prod.yml` 中各 `${V5NOTES_*}` 占位符）；
2. **托管管理后台**：将 `v5notes-admin2/dist/` 放到 Nginx 站点根目录，SPA 回退至 `index.html`，`/prod-api/` 反代至后端 8080（`proxy_pass http://backend/;` 末尾加斜杠以剥离前缀），并放宽 `client_max_body_size`（附件上传最大 25MB）；
3. **托管落地页与阅读站**：分别按第 4.4、5.2 节挂载。

---

## 7. 上线前检查清单

- [ ] 修改默认管理员密码（`admin / admin123`）；
- [ ] 数据库与 Redis 设置独立强密码，端口仅限内网访问（Compose 中可注释掉 `MYSQL_PORT`/`REDIS_PORT` 映射）；
- [ ] 更换默认接口加解密密钥对：后端 `api-decrypt.publicKey/privateKey` 与各前端 `VITE_API_PUBLIC_KEY` / `VITE_APP_RSA_PUBLIC_KEY` 必须成对更换（使用默认密钥等于明文暴露）；
- [ ] 更换 `VITE_CLIENT_ID` 对应的 `sys_client` 接入配置与 Token 有效期；
- [ ] 管理后台、API 与阅读站全部启用 HTTPS；
- [ ] 启用第三方登录时，确认回调基址为 HTTPS 且与 OAuth 平台登记一致；
- [ ] 配置邮件（`V5NOTES_MAIL_*`）以便发布审核通知与找回密码可用。

---

## 8. 备份与恢复

**需要定期备份**（Compose 默认路径）：

| 数据 | 路径 | 建议频率 |
| --- | --- | --- |
| MySQL 数据 | `v5notes2/docker/mysql/data` | 每日（或使用 `mysqldump` / `xtrabackup`） |
| Redis 持久化 | `v5notes2/docker/redis/data` | 每日 |
| 上传与同步附件 | `v5notes2/docker/uploadfile` | 每日 |

**恢复**：停止容器 → 还原数据目录 → 启动容器；数据库结构由 Flyway 按 Jar 内迁移脚本自动对齐，回滚版本时请先确认迁移脚本兼容性。

**客户端侧备份**：Vault 用户的本地库即普通文件夹，直接备份库目录即可（或使用客户端「备份与迁移 → 导出整库 Zip」）。

---

## 9. 升级

1. 拉取新版源码后重新构建：`mvn -DskipTests package`、`pnpm build`；
2. `docker compose up -d --build` 滚动重建容器；
3. 后端启动时 Flyway 自动执行增量迁移；升级前请先完成第 8 节备份；
4. 客户端升级由内置更新器检查 `latest.json`，自部署时将新安装包发布到你自己的 Releases 源即可。

---

## 10. 故障排查

| 现象 | 排查步骤 |
| --- | --- |
| 容器启动后 API 反复重启 | `docker compose logs v5notes2-api`：多为数据库/Redis 连接失败；确认 `.env` 中主机名为服务名 `mysql` / `redis` 而非 `localhost` |
| 管理后台登录验证码不显示或 401 | 确认访问的是 `8988`（管理后台）而非 `8080`；后台通过 `/prod-api/` 反代 API，跨域直连 8080 不可用 |
| 客户端连不上服务器 | `curl http://<API>/client/ping` 验证连通；确认端口放行、HTTPS 证书链有效；确认未把 8988 误填为 API 地址 |
| 登录提示认证失败 | 确认账号用户类型为「客户端用户（`cli_user`）」；客户端与服务端加解密配置成对 |
| 第三方登录跳转后无响应 | 落地页域名与 `justauth.client-address` 一致且为 HTTPS；`/social-callback`（无尾斜杠）能落到回调页；桌面应用已安装并注册 scheme；对应 `*.thirdPartyLogin.enable` 参数已开启 |
| 分享/发布链接 404 | 阅读站已部署且 `/public/v1/` 已反代至后端；客户端 `VITE_SHARE_BASE_URL` 指向阅读站域名；公开站点可见性未设为「私有」且审核已通过 |
| 同步提示超出配额 | 后台 **Vault 管理 → 配额管理** 调高该用户的库数量/总容量/单文件上限 |
| 同步出现冲突副本 | 属预期保护行为：多端并发修改同一文件时生成冲突副本，手动合并后删除冗余副本即可 |
