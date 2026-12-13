# Vault 对象存储直传与 CDN 部署手册

> 开启对象存储直传与 CDN 分发后，Vault 客户端同步大附件将直接上传/下载对象存储（不再占用后端 Tomcat 带宽），公开阅读站点与单篇分享的静态资源也将从数据库迁移至对象存储并通过 CDN 边缘缓存分发。

---

## 1. 架构与存储桶分流设计

服务端通过 `vault.storage.*` 配置项，将资源按安全级别隔离到三个存储域：

| 配置项 | 环境变量 | 桶权限 | 用途说明 |
| --- | --- | --- | --- |
| `sync-bucket` | `VAULT_STORAGE_SYNC_BUCKET` | **私有** | Sync 同步附件（Key：`vault/{vaultId}/{sha256前2位}/{sha256}`），仅支持鉴权后短时预签名下载 |
| `publish-private-bucket` | `VAULT_STORAGE_PUBLISH_PRIVATE_BUCKET` | **私有** | `unlisted`、带密码保护或有过期时间的分享/站点资源，鉴权后 302 跳转短时预签名 GET URL |
| `publish-public-bucket` | `VAULT_STORAGE_PUBLISH_PUBLIC_BUCKET` | **公开读 / CDN 回源** | 完全公开（`public` 且无密码、无过期）的发布资源（Key：`publish/{ownerType}/{ownerId}/{hash前2位}/{hash}.{ext}`） |
| `publish-cdn-domain` | `VAULT_STORAGE_PUBLISH_CDN_DOMAIN` | — | 绑定到 `publish-public-bucket` 的 CDN 域名（如 `https://cdn.example.com`），为空时回退后端路由 |

> **为什么建议拆分为 3 个桶**：当分享或站点在「完全公开」与「私密 / 密码 / 过期」之间切换时，若 `publish-public-bucket` 与 `publish-private-bucket` 不同，后端会自动执行跨桶迁移并删除原桶对象，实现物理级权限隔离。

---

## 2. 前置条件：配置 `VAULT_ASSET` 后端存储

`vault.storage.*` 中的三个桶在运行时共用管理后台「文件配置」中 **`VAULT_ASSET`** 对应的 S3 协议客户端（同一组 Endpoint、Region、AccessKey 与 SecretKey）：

1. 登录 **V5Notes 管理后台 → 系统管理 → 文件配置**。
2. 新增或编辑配置键为 **`VAULT_ASSET`** 的存储配置（不能使用本地磁盘存储，需选择 S3 / MinIO / 阿里云 OSS / 腾讯云 COS 等对象存储）。
3. 确保该账号的 AK/SK 同时拥有三个桶的 `GetObject`、`PutObject`、`DeleteObject`、`HeadObject` 与跨桶 `CopyObject` 权限，且三个桶位于**同一区域（Region）**。

---

## 3. 自建 MinIO + CDN 搭建指南（推荐私有化方案）

自建 MinIO 既可以配合 **Nginx 缓存反代** 在自有服务器上搭建零额外费用的单机/边缘 CDN，也可以在 Nginx 前再套一层 **Cloudflare / 云厂商 CDN** 实现全球加速。

### 3.1 创建三个隔离桶并设置权限

假设你已部署好 MinIO（API 端口默认 `9000`，Console 端口默认 `9001`），使用 MinIO 客户端 `mc` 创建三个桶：

```bash
# 1. 添加 MinIO 别名
mc alias set v5minio http://127.0.0.1:9000 <MINIO_ROOT_USER> <MINIO_ROOT_PASSWORD>

# 2. 创建三个隔离桶
mc mb v5minio/v5notes-sync-private
mc mb v5minio/v5notes-pub-private
mc mb v5minio/v5notes-pub-public

# 3. 权限设置：前两个保持 private，公开桶仅允许按对象路径下载（禁止匿名列目录与写入）
mc anonymous set none v5minio/v5notes-sync-private
mc anonymous set none v5minio/v5notes-pub-private
mc anonymous set download v5minio/v5notes-pub-public
```

> 若公开桶仅通过下文的 Nginx 反向代理暴露，建议在 Nginx 中限制仅代理 `/publish/` 路径，防止外部枚举桶根目录。

### 3.2 配置 MinIO CORS（跨域）与生命周期

Tauri 桌面端走 Rust 侧 `reqwest` 直传可绕过浏览器 CORS，但 **Web 端、公开阅读站或浏览器调试模式** 下直传和读取必须配置 CORS，且 **必须暴露 `ETag` 响应头**（后端 `commit` 接口会校验客户端回传的 `ETag`）：

在 MinIO 启动环境变量或 `docker-compose.yml` 中配置允许跨域的来源域名：

```bash
MINIO_API_CORS_ALLOW_ORIGIN="https://notes.example.com,https://admin.example.com,https://pub.example.com"
```

如果使用独立 S3 网关或 Nginx 转发 MinIO API，请确保响应头中包含：

- `Access-Control-Allow-Methods: GET, PUT, HEAD`
- `Access-Control-Allow-Headers: *`
- `Access-Control-Expose-Headers: ETag`

后端每天凌晨 3 点会通过定时任务自动清理过期未提交的孤儿直传对象；建议同时在桶上配置生命周期规则（例如未完成分片 7 天自动清理）作为兜底。

### 3.3 为 MinIO 搭建 CDN 加速层

以下提供三种常见的自建 MinIO CDN 方案，按需选择其一即可。

#### 方案 A：Nginx 反向代理 + 本地磁盘缓存（纯自建零成本 CDN）

在拥有公网 IP 与独立域名（如 `cdn.example.com`）的服务器上，使用 Nginx 对 `v5notes-pub-public` 做 HTTPS 代理与磁盘缓存：

```nginx
# 1. 在 http {} 块中定义缓存区（10G 磁盘上限，未访问资源 365 天过期）
proxy_cache_path /var/cache/nginx/v5notes_cdn levels=1:2 keys_zone=v5notes_cdn:50m max_size=10g inactive=365d use_temp_path=off;

# 2. HTTP 自动跳转 HTTPS
server {
    listen 80;
    server_name cdn.example.com;
    return 301 https://$host$request_uri;
}

# 3. CDN HTTPS 站点配置
server {
    listen 443 ssl http2;
    server_name cdn.example.com;

    ssl_certificate     /etc/nginx/ssl/cdn.example.com.pem;
    ssl_certificate_key /etc/nginx/ssl/cdn.example.com.key;

    # 仅代理公开资源的 /publish/ 前缀，禁止暴露桶根路径与私有桶
    location ^~ /publish/ {
        proxy_pass http://127.0.0.1:9000/v5notes-pub-public/publish/;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Connection "";

        # 启用 Nginx 本地磁盘缓存
        proxy_cache v5notes_cdn;
        proxy_cache_key "$uri";
        proxy_cache_valid 200 206 365d;
        proxy_cache_valid 404 1m;
        proxy_ignore_headers Set-Cookie Cache-Control Expires;

        # 隐藏 MinIO 内部管理头，附加不可变强缓存与 CORS 头
        proxy_hide_header x-amz-request-id;
        proxy_hide_header x-amz-id-2;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header Access-Control-Allow-Origin "*" always;
        add_header X-Cache-Status $upstream_cache_status always;
    }

    # 拦截其他所有路径
    location / {
        return 404;
    }
}
```

配置完成后创建缓存目录并重载 Nginx：

```bash
mkdir -p /var/cache/nginx/v5notes_cdn
chown -R nginx:nginx /var/cache/nginx
nginx -t && nginx -s reload
```

#### 方案 B：MinIO + Cloudflare / 公有云 CDN（全球边缘加速）

如果你希望获得多地边缘节点加速：

1. 先按 **方案 A** 用 Nginx 将 MinIO 的 `/publish/` 路径安全地暴露为 HTTPS 源站（此时可关闭 Nginx 本地 `proxy_cache`，只做 SSL 卸载与路径隔离）。
2. 在 **Cloudflare** 或 **阿里云/腾讯云 CDN** 控制台添加加速域名 `cdn.example.com`，源站指向该 Nginx 服务器。
3. 开启 **强制 HTTPS**，并配置缓存规则：
   - 缓存路径：`/publish/*`
   - 边缘缓存时间（Edge Cache TTL）：**1 年（31536000 秒）**
   - 查询字符串处理：**忽略所有 URL 参数回源**（提升命中率）
4. （可选）如开启了源站 Nginx 防护，可限制源站仅放行 CDN 厂商的回源 IP 段。

#### 方案 C：FRP 内网穿透 + 内网 Nginx 反代（无公网 IP 场景）

当 MinIO 部署在无公网 IP 的内网服务器时，通常由公网侧（FRP 服务端或公网 Nginx）统一处理域名解析与 HTTPS 证书，内网 Nginx 仅负责接收 FRP 转发过来的纯 HTTP 流量并反代到 MinIO。

> **注意**：内网 Nginx 只需使用 `server_name _;` + 纯 HTTP 端口即可，**切勿在内网 Nginx 中配置 HTTPS 或 301 跳转**，否则会与公网侧形成重定向死循环。

##### 1. 内网 Nginx 配置（不绑域名、纯 HTTP）

在内网机器上新增一个 `server` 块（例如监听 `19000` 端口专门供 FRP 转发）：

```nginx
# 如果公网侧没有 Nginx（只有纯 frps），可在这里开启本地缓存；
# 如果公网侧已有 Nginx 缓存，可以去掉 proxy_cache 相关配置。
proxy_cache_path /var/cache/nginx/v5notes_cdn levels=1:2 keys_zone=v5notes_cdn:50m max_size=10g inactive=365d use_temp_path=off;

server {
    # 监听内网端口供 frpc 转发，不限制域名
    listen 19000 default_server;
    server_name _;

    # 只放行公开资源的 /publish/ 路径，防止外部枚举 MinIO 根目录或访问私有桶
    location ^~ /publish/ {
        proxy_pass http://127.0.0.1:9000/v5notes-pub-public/publish/;
        proxy_http_version 1.1;
        proxy_set_header Host $proxy_host;
        proxy_set_header Connection "";

        # 缓存配置
        proxy_cache v5notes_cdn;
        proxy_cache_key "$uri";
        proxy_cache_valid 200 206 365d;
        proxy_cache_valid 404 1m;
        proxy_ignore_headers Set-Cookie Cache-Control Expires;

        # 隐藏 MinIO 内部头，附加长期缓存与跨域头
        proxy_hide_header x-amz-request-id;
        proxy_hide_header x-amz-id-2;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header Access-Control-Allow-Origin "*" always;
        add_header X-Cache-Status $upstream_cache_status always;
    }

    location / {
        return 404;
    }
}
```

##### 2. FRP 客户端（`frpc.toml`）对接方式

根据公网侧使用 FRP 的方式，二选一即可：

- **方式 1：使用 FRP 的 `http` 类型（公网 `frps` 直接按域名分发）**

  在 `frpc.toml` 中将 `cdn.example.com` 指向内网 Nginx 的 `19000` 端口：

  ```toml
  [[proxies]]
  name = "v5notes-cdn"
  type = "http"
  localIP = "127.0.0.1"
  localPort = 19000
  customDomains = ["cdn.example.com"]
  ```

- **方式 2：使用 `tcp` 端口映射 + 公网 Nginx 反代（推荐）**

  如果公网服务器本身运行了 Nginx（负责 HTTPS 证书），在 `frpc.toml` 中用 `tcp` 将内网 `19000` 映射到公网的一个内部端口（例如 `29000`）：

  ```toml
  [[proxies]]
  name = "v5notes-cdn"
  type = "tcp"
  localIP = "127.0.0.1"
  localPort = 19000
  remotePort = 29000
  ```

  随后在公网 Nginx 上配置 `cdn.example.com` 与 SSL 证书，反代到 `http://127.0.0.1:29000` 即可。

> **带宽优化建议**：采用「方式 2」时，建议将 `proxy_cache` 放到公网 Nginx 这一层，内网 Nginx 只做 `/publish/` 路径隔离。这样图片一旦命中缓存，请求会直接从公网服务器返回，完全不占用 FRP 内网穿透带宽。

##### 3. 后端配置保持不变

无论 FRP 内部如何转发，只要最终公网访问入口为 `https://cdn.example.com/publish/...`，后端 `application-prod.yml` 依然填写公网域名：

```yaml
vault:
  storage:
    publish-public-bucket: v5notes-pub-public
    publish-cdn-domain: https://cdn.example.com
```

---

## 4. 公有云对象存储与 CDN 对照

如果使用公有云对象存储而非自建 MinIO，只需按对应厂商设置 3 个同区桶即可：

| 厂商方案 | 权限（ACL）设置 | CORS 关键项 | CDN 绑定方式 |
| --- | --- | --- | --- |
| **阿里云 OSS + CDN** | 同步/发布私有桶设「私有」；公开桶可设「公共读」或保持「私有」并开启 CDN 私有回源 | 允许 `PUT`/`GET`/`HEAD`，Expose Headers 填 `ETag` | 在 OSS 桶「域名管理」绑定 `cdn.example.com` 并开启 CDN 加速 |
| **腾讯云 COS + CDN** | 同步/发布私有桶设「私有读写」；公开桶设「公有读私有写」或开启 CDN 回源鉴权 | 允许 `PUT`/`GET`/`HEAD`，Expose Headers 填 `ETag` | 在 COS 桶「域名与传输管理」绑定自定义 CDN 加速域名 |
| **Cloudflare R2** | 三个桶均保持私有即可，无需开启 Public Development URL | 允许 `PUT`/`GET`/`HEAD`，Expose Headers 填 `ETag` | 仅对 `publish-public-bucket` 在 **Settings → Custom Domains** 绑定 `cdn.example.com`，自动完成 HTTPS 与缓存 |

---

## 5. 服务端配置（`vault.storage.*`）

在 `v5notes2/note-admin/src/main/resources/application-prod.yml`（或通过环境变量）中开启直传并填入桶名与 CDN 域名：

```yaml
vault:
  storage:
    # 设为 true 开启客户端预签名直传与多桶分流（默认 false 保持后端代理与 DB 兼容）
    direct-upload-enabled: ${VAULT_STORAGE_DIRECT_UPLOAD_ENABLED:true}
    # PUT / GET 预签名有效期（秒），上限 3600
    presign-put-expire-seconds: ${VAULT_STORAGE_PRESIGN_PUT_EXPIRE_SECONDS:900}
    presign-get-expire-seconds: ${VAULT_STORAGE_PRESIGN_GET_EXPIRE_SECONDS:300}
    # 三类桶名称（留空时回退使用 VAULT_ASSET 配置的默认桶）
    sync-bucket: ${VAULT_STORAGE_SYNC_BUCKET:v5notes-sync-private}
    publish-private-bucket: ${VAULT_STORAGE_PUBLISH_PRIVATE_BUCKET:v5notes-pub-private}
    publish-public-bucket: ${VAULT_STORAGE_PUBLISH_PUBLIC_BUCKET:v5notes-pub-public}
    # 公开桶绑定的 CDN 域名（必须带协议头，末尾无需斜杠）
    publish-cdn-domain: ${VAULT_STORAGE_PUBLISH_CDN_DOMAIN:https://cdn.example.com}
    # 孤儿 pending 直传记录清理定时任务（默认每日 03:00，宽限期 1 小时）
    pending-gc-cron: "${VAULT_STORAGE_PENDING_GC_CRON:0 0 3 * * ?}"
    pending-gc-grace-seconds: ${VAULT_STORAGE_PENDING_GC_GRACE_SECONDS:3600}
```

> **提示**：对于已上线的旧环境，存量保存在数据库 `vault_publish_asset.content` 中的公开附件依然可正常流式读取（100% 向后兼容），也可通过管理端维护接口分批迁移至 OSS 桶。

---

## 6. 上线验证与常见排查

### 6.1 验证清单

1. **验证 Sync 直传**：在 Vault 客户端上传一个附件，观察后端日志无大文件流经 Tomcat，MinIO 的 `v5notes-sync-private` 桶中出现 `vault/{vaultId}/...` 对象。
2. **验证公开 CDN 分发**：发布一篇含图片的 `public` 站点或无密码单篇分享，检查阅读页图片地址为 `https://cdn.example.com/publish/...`。连续请求两次该图片 URL，第二次响应头应出现 `X-Cache-Status: HIT`（Nginx 方案）或 `cf-cache-status: HIT`（Cloudflare）。
3. **验证权限隔离与跨桶迁移**：将该站点切换为 `password` 或 `unlisted` 后，观察 `v5notes-pub-public` 中对应对象被自动移除并迁移至 `v5notes-pub-private`，且公开阅读页改为通过短时预签名 URL 访问。

### 6.2 常见问题排查

| 现象 | 常见原因 | 解决方法 |
| --- | --- | --- |
| 上传成功但 `commit` 报 `HASH_MISMATCH` 或 ETag 校验失败 | CORS 未暴露 `ETag` 头，或浏览器端被拦截 | 检查存储桶/Nginx CORS 配置，确保 `Access-Control-Expose-Headers` 包含 `ETag` |
| 公开阅读页图片被浏览器拦截（Mixed Content） | 阅读站为 `https://`，但 `publish-cdn-domain` 配成了 `http://` | 为 CDN 域名配置 SSL 证书，并确保 `publish-cdn-domain` 以 `https://` 开头 |
| 自建 MinIO 直传签名失败或报域名不存在 | `VAULT_ASSET` 未开启 Path-Style 访问 | 在管理后台 `VAULT_ASSET` 配置中确认访问风格与 MinIO 域名方式匹配（本地 IP/单域名通常需启用 Path-Style） |
| 站点从 `public` 切换为 `password` 时报错 | `VAULT_ASSET` 账号缺少跨桶 `CopyObject` 或 `DeleteObject` 权限 | 为 `VAULT_ASSET` 使用的账号/密钥授予三个桶的完整读写与删除权限 |
