# 客户端安装与接入指南

本指南介绍如何安装并配置 **V5Notes Vault 客户端（主力推荐）** 与 **V5Notes Cloud 客户端（v5notes-client2）**，以及如何在 **官方云服务** 与 **私有自部署服务器** 之间自由切换。

---

## 1. V5Notes Vault 客户端安装与接入

### 1.1 下载安装包（推荐）

从项目 Releases 页面下载对应平台的预编译安装包：

- **macOS**：`.dmg` 安装包（支持 Apple Silicon 与 Intel），拖入 `Applications` 即可使用；
- **Windows**：`.msi` 或 `.exe` 安装向导；
- **Linux**：`.AppImage` 或 `.deb` 软件包。

> 安装完成后，应用内置更新器（`@tauri-apps/plugin-updater`）会自动检查最新发行版 `latest.json` 获取升级提示。

### 1.2 首次启动与纯离线使用

V5Notes Vault 支持**零网络完全离线启动**：

1. 打开应用后，点击 **「新建库」** 选择一个本地空目录，或点击 **「打开文件夹」** 导入你已有的 Markdown 文件夹；
2. 无需注册、无需联网即可立即开始写作、使用跨库全局搜索、渲染 Mermaid / 思维导图、配置本地 AI 与 MCP。

### 1.3 接入官方云服务或私有自部署服务器

当你需要多设备增量同步、单篇分享或整站发布时，进入 **全局设置 → 账户**：

- **接入官方云服务**：选择 **「官方服务器」**，使用账号密码或第三方登录即可开箱即用；
- **接入私有自部署服务器**：
  1. 先在自部署管理后台（默认 `http://localhost:8988`）的 **系统管理 → 用户管理** 中创建账号，并将用户类型设为 **「客户端用户（`cli_user`）」**；
  2. 在 Vault 客户端「全局设置 → 账户」中填写你的服务端 API 地址（例如 `https://api.notes.example.com` 或内网地址 `http://192.168.1.10:8080`），点击 **「使用自定义」**；
  3. 使用客户端账号登录（若服务端已部署 [第三方登录落地页](oauth-landing.md)，也可点击 Gitee / GitHub 快捷登录）；
  4. 进入任意知识库的 **库设置 → 同步**，点击 **「绑定并同步」** 即可开启增量云同步；在新设备上登录同一账号后，在 **「全部库 → 云端库（未拉取）」** 中一键拉取到本地。

---

## 2. 从源码自行构建 Vault 客户端

如果你为私有自部署修改了公开阅读站域名（`v5notes-publish`）、官方默认服务器地址、客户端 ID 或接口 RSA 公钥，可以在本机自行编译专属安装包。

### 2.1 环境要求

- **Node.js 22.12+** + **npm**
- **Rust 稳定版**（`rustup`）与平台对应的 Tauri 2 构建依赖

### 2.2 核对生产环境变量

修改 `v5notes-clients/v5notes-vault-client/.env.production`：

```env
# 默认官方服务器地址
VITE_OFFICIAL_SERVER=https://api.notes.example.com
# 客户端 ID（须与服务端 sys_client 表中配置一致）
VITE_CLIENT_ID=b8e4f02a5c3d7916f2a0b1d9e7c5f3a1
# 登录加密 RSA 公钥（须与后端 api-decrypt.privateKey 成对）
VITE_API_PUBLIC_KEY=你的RSA公钥
# 公开分享与整站发布阅读端域名（对应 v5notes-publish）
VITE_SHARE_BASE_URL=https://notes.example.com
```

### 2.3 执行打包

```bash
cd v5notes-clients/v5notes-vault-client
npm install
npm run tauri build
```

构建产物输出在 `v5notes-clients/v5notes-vault-client/src-tauri/target/release/bundle/`。

---

## 3. V5Notes Cloud 客户端（v5notes-client2）安装与接入

如果你需要在办公电脑或临时公用设备上采用**纯云端无痕写作**模式，可安装 Cloud 客户端：

1. 从 Releases 下载对应平台安装包，或进入 `v5notes-clients/v5notes-client2` 目录执行 `npm install && npm run tauri build` 自行编译；
2. 打开 Cloud 客户端，输入自部署 API 地址与 `cli_user` 客户端账号即可进入工作区。

---

## 4. 常见问题排查

| 现象 | 排查步骤 |
| --- | --- |
| **客户端无法连接自部署服务器** | 1. 浏览器访问 `{API地址}/client/ping` 确认服务连通与防火墙放行；2. 确认没有把管理后台端口（`8988`）误填为 API 端口（`8080`）；3. 若启用了 HTTPS，确认证书链有效 |
| **登录提示账号无权限或认证失败** | 1. 确认在管理后台创建账号时，用户类型选择了 **客户端用户（`cli_user`）**；2. 若服务端更换了接口加解密密钥，客户端需同步更新 `VITE_API_PUBLIC_KEY` 重新构建 |
| **第三方登录无法跳回客户端** | 确认已按 [第三方登录落地页部署](oauth-landing.md) 配置 `v5notes-oauth-landing` 与后端 `justauth.vault-client-address` / `client-address` |
| **同步提示超出配额** | 登录管理后台，在 **Vault 管理 → 配额管理** 中调高该用户的云端库数量、总容量或单文件大小上限 |
| **分享或发布链接打开 404** | 确认已按 [分享发布前端部署](publish.md) 部署 `v5notes-publish`，并正确配置前端路由回退与 `/public/v1/` 反向代理 |
