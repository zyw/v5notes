# V5Notes

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md)

[![Release](https://img.shields.io/badge/Release-v3.0.0-2F6F4E)](docs/releases/v3.0.0.md)
[![Java](https://img.shields.io/badge/Java-21-4479A1?logo=openjdk&logoColor=white)](v5notes2/)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-4.1-6DB33F?logo=springboot&logoColor=white)](v5notes2/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vuedotjs&logoColor=white)](v5notes-admin2/)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](v5notes-clients/v5notes-vault-client/)
[![License](https://img.shields.io/badge/License-Apache%202.0%20%2F%20MIT-blue)](LICENSE)

知識留在本地，雲端由你掌控。

V5Notes 是一套以**本地優先知識庫（V5Notes Vault）**為核心、兼顧**輕量純雲端寫作（V5Notes Cloud）**的 Markdown 知識管理系統，同時支援**官方雲端服務**與**私有自部署**。本機資料夾就是你的知識庫，正文以標準 `.md` 明文落盤，支援多庫管理、跨庫全文搜尋、思維導圖、Mermaid、AI 助手與 MCP、增量雲端同步、單篇分享、整站公開閱讀以及外掛與主題生態。

本文說明核心元件：[`v5notes-vault-client`](v5notes-clients/v5notes-vault-client/)、[`v5notes-client2`](v5notes-clients/v5notes-client2/)、[`v5notes-publish`](v5notes-clients/v5notes-publish/)、[`v5notes-admin2`](v5notes-admin2/) 與 [`v5notes2`](v5notes2/)。完整使用手冊與開發文件見 [`v5notes-docs`](v5notes-docs/README.md)，最新更新說明見 [v3.0.0 發布說明](docs/releases/v3.0.0.md)。

## 目錄

- [它解決什麼問題](#它解決什麼問題)
- [產品架構與元件](#產品架構與元件)
- [介面截圖](#介面截圖)
- [功能一覽](#功能一覽)
- [技術棧](#技術棧)
- [環境準備](#環境準備)
- [本機執行](#本機執行)
- [部署](#部署)
- [二次開發與擴充](#二次開發與擴充)
- [設定](#設定)
- [常見問題](#常見問題)
- [上線前檢查](#上線前檢查)
- [文件中心](#文件中心)
- [後期功能規劃](#後期功能規劃)

## 它解決什麼問題

雲端筆記很好用，直到你想把資料拿回來；本機 Markdown 很自由，直到多庫檢索、版本回退、多裝置同步和對外分享把事情變亂。V5Notes 把本機明文儲存、可選雲端同步、公開閱讀站與組織管理合成一套既能離線單機使用、也能私有部署或接入官方雲的系統。

| 你遇到的情況 | V5Notes 的做法 |
| --- | --- |
| 擔心平台鎖定，希望正文始終以純檔案留在本機 | **V5Notes Vault** 直接讀寫本機資料夾，正文為 `.md`，附件在 `attachments/`，中繼資料隔離在 `.v5notes/`，零網路即可使用 |
| 需要在多台電腦同步，但不想依賴第三方雲端硬碟 | 按需綁定官方雲端服務或私有伺服器，增量同步正文與附件，支援 OSS/S3 預簽章直傳與衝突副本保護 |
| 臨時或辦公電腦不想維護本機資料夾 | **V5Notes Cloud** 提供純雲端輕量桌面用戶端，即登即寫，保留 30 天回收桶與歷史版本 |
| 想把單篇筆記或整套知識庫發給同事或公開發布 | 內建單篇分享（有效期/密碼）與知識庫整站發布，由 **V5Notes Publish** 提供帶目錄樹、大綱和全站搜尋的閱讀體驗 |
| 需要畫圖、思維導圖或 AI 輔助寫作與外部代理協作 | 內建 Mermaid、`v5-mindmap` 思維導圖（`.mind` 與嵌入式）、多服務商 AI 助手及按庫授權的 MCP 服務 |
| 改亂了內容，或需要給家人和小團隊管帳號與審核發布 | 正文保留可預覽、可按行對比的歷史版本；管理後台集中處理使用者、配額、副本、發布審批、敏感詞與擴充市場 |

## 產品架構與元件

```mermaid
flowchart LR
  Vault["V5Notes Vault<br/>本地優先主力用戶端"] -->|"/vault/v1"| API["v5notes2<br/>Java API"]
  Cloud["V5Notes Cloud<br/>輕量純雲端用戶端"] -->|"/client/notes"| API
  Publish["V5Notes Publish<br/>公開閱讀站"] -->|"/public/v1"| API
  Admin["V5Notes Admin<br/>管理後台"] -->|"/notes · /system · /basics"| API
  API --> DB[("MySQL 8.4 / PostgreSQL")]
  API --> Redis[("Redis 7.4")]
  API --> Storage["本機檔案 / OSS / S3"]
```

| 元件 | 目錄 | 定位與職責 | 技術 |
| --- | --- | --- | --- |
| **V5Notes Vault** | [`v5notes-clients/v5notes-vault-client`](v5notes-clients/v5notes-vault-client/) | 主力桌面用戶端：本地優先知識庫、多庫軌道、SQLite FTS5 搜尋、AI/MCP、增量同步、分享發布、外掛與主題 | Vue 3.5、TypeScript、Tauri 2、Rust、`@v5md/*` 0.1.1 |
| **V5Notes Cloud** | [`v5notes-clients/v5notes-client2`](v5notes-clients/v5notes-client2/) | 輕量純雲端桌面用戶端：免維護本機目錄，直連雲端筆記、30 天回收桶與歷史版本 | Vue 3.5、TypeScript、Tauri 2、`@v5md/*` 0.1.1 |
| **V5Notes Publish** | [`v5notes-clients/v5notes-publish`](v5notes-clients/v5notes-publish/) | 公開閱讀端：零 UI 框架渲染單篇分享（`/s/{token}`）與整站發布（`/p/{slug}/...`） | TypeScript、Vite 6、`simple-mind-map` |
| **V5Notes Admin** | [`v5notes-admin2`](v5notes-admin2/) | 管理後台：組織權限、稽核監控、Vault 空間/副本/配額/附件/擴充市場、發布審核與 Cloud 筆記管理 | Vue 3.5、TypeScript、Element Plus 2.14、Vite 8 |
| **V5Notes Server** | [`v5notes2`](v5notes2/) | 後端服務：認證、Vault 同步與發布、雲端筆記、檔案儲存與管理介面 | Java 21、Spring Boot 4.1.2、MyBatis-Plus、Sa-Token、Flyway |

儲存庫內同時包含文件中心 [`v5notes-docs`](v5notes-docs/)、官方網站 [`v5notes-website`](v5notes-website/)、擴充 API 與鷹架 [`v5notes-clients/packages`](v5notes-clients/packages/) 以及內建思維導圖外掛 [`v5notes-clients/plugins/v5-mindmap`](v5notes-clients/plugins/v5-mindmap/)。

> **雙用戶端邊界**：同一帳號可登入 Vault 與 Cloud，但二者預設各自獨立——Cloud 筆記存在伺服器端目錄樹中，Vault 知識庫存在本機資料夾中並可選雲端同步。Vault 用戶端內建了整庫 Zip 匯出與 Cloud ↔ Vault 遷移指引；切勿把開啟官方同步的 Vault 庫放進第三方雲端硬碟同步目錄中，以免產生雙重衝突。

## 介面截圖

以下截圖來自實際執行的介面，涵蓋本地優先主力用戶端（V5Notes Vault）、公開閱讀端（V5Notes Publish）、輕量雲端用戶端（V5Notes Cloud）與管理後台（V5Notes Admin）。

### V5Notes Vault（本地優先主力用戶端）

| 主工作區（淺色） | 主工作區（深色） |
|:---:|:---:|
| ![main1](images/vault-client/main1.png) | ![main2](images/vault-client/main2.png) |

| 全部庫中樞（淺色） | 全部庫中樞（深色） |
|:---:|:---:|
| ![all-libs1](images/vault-client/all-libs1.png) | ![all-libs2](images/vault-client/all-libs2.png) |

| 跨庫全域搜尋（淺色） | 跨庫全域搜尋（深色） |
|:---:|:---:|
| ![global-search1](images/vault-client/global-search1.png) | ![global-search2](images/vault-client/global-search2.png) |

| 庫設定（淺色） | 庫設定（深色） |
|:---:|:---:|
| ![lib-setting1](images/vault-client/lib-setting1.png) | ![lib-setting2](images/vault-client/lib-setting2.png) |

| 全域設定（淺色） | 全域設定（深色） |
|:---:|:---:|
| ![global-setting1](images/vault-client/global-setting1.png) | ![global-setting2](images/vault-client/global-setting2.png) |

### V5Notes Publish（公開閱讀端）

| 知識庫整站發布（淺色 · 畫紙主題） | 知識庫整站發布（深色 · 文件主題） |
|:---:|:---:|
| ![publish-site1](images/vault-client/publish-site1.png) | ![publish-site](images/vault-client/publish-site.png) |

| 單篇筆記分享（淺色 · 紙墨主題） | 單篇筆記分享（深色 · 畫紙主題） |
|:---:|:---:|
| ![note-fx](images/vault-client/note-fx.png) | ![note-fx2](images/vault-client/note-fx2.png) |

### V5Notes Cloud（輕量純雲端用戶端）

| 登入（淺色） | 登入（深色） |
|:---:|:---:|
| ![登录-浅](images/client/登录-浅.png) | ![登录-深](images/client/登录-深.png) |

| 工作區首頁 | 深色主題 |
|:---:|:---:|
| ![home-img](images/client/home-img.png) | ![home-dark](images/client/home-dark.png) |

| 編輯模式 | 預覽模式 |
|:---:|:---:|
| ![编辑模式](images/client/编辑模式.png) | ![预览模式](images/client/预览模式.png) |

| 原始碼模式 | 尋找 |
|:---:|:---:|
| ![源码模式](images/client/源码模式.png) | ![查找](images/client/查找.png) |

| 大綱 | 命令面板 |
|:---:|:---:|
| ![大纲操作](images/client/大纲操作.png) | ![命令面板](images/client/命令面板.png) |

| 回收桶 | 歷史版本 |
|:---:|:---:|
| ![回收站](images/client/回收站.png) | ![历史版本](images/client/历史版本.png) |

| 設定 |
|:---:|
| ![设置](images/client/设置.png) |

### V5Notes Admin（管理後台）

| 登入（淺色） | 登入（深色） |
|:---:|:---:|
| ![login-light](images/admin/login-light.png) | ![login-dark](images/admin/login-dark.png) |

| 工作台（淺色） | 工作台（深色） |
|:---:|:---:|
| ![home-light](images/admin/home-light.png) | ![home-dark](images/admin/home-dark.png) |

| 筆記管理 | 成員管理 |
|:---:|:---:|
| ![notes-light](images/admin/notes-light.png) | ![user-light](images/admin/user-light.png) |

| 筆記歷史版本 |
|:---:|
| ![his-light](images/admin/his-light.png) |

## 功能一覽

**本地優先知識庫（V5Notes Vault）**

- **明文落盤，零格式鎖定**：打開任意本機資料夾即為知識庫，筆記為標準 `.md`，圖片與影音統一存於 `attachments/`，中繼資料與本機回收桶隔離在 `.v5notes/`。
- **多庫軌道與「全部庫」中樞**：支援多庫置頂/隱藏、節氣庫色與自訂徽標、目錄掃描找回、系統匣常駐、自訂快速鍵與整庫 Zip 備份。
- **SQLite FTS5 跨庫全文檢索**：支援篩選語法（`vault:`、`ext:`、`in:title`、`is:trash`、`>` 命令）、右側即時預覽以及命令/設定項直達。
- **版本歷史與差異對比**：持久化版本快照，支援按修訂號預覽/還原、行級差異對比與「僅看變更」檢視。
- **編輯器、圖表與思維導圖**：統一使用 `@v5md/*` 0.1.1（支援所見即所得、預覽、原始碼模式與影音插入），內建 Mermaid 與 `v5-mindmap` 思維導圖外掛（`.mind` 檔案與 Markdown 嵌入式導圖）。
- **內建 AI 助手與 MCP 服務**：支援多服務商匯入、串流思考過程展示、選區改寫/擴寫/插入、對話附件與 Markdown/導圖/Mermaid 生成；內建 MCP 伺服器端並支援按庫粒度授權外部代理存取。
- **外掛與主題生態**：全域級 `PluginHost` 與 `ThemeHost`，支援雙層設定（庫層/全域層）、安全模式、自訂文件類型、本機 Zip 匯入安裝與一鍵解除安裝，內建「林墨」「晚晴」等主題。

**增量雲端同步、單篇分享與整站發布**

- **官方雲 / 自部署隨心切換**：在「全域設定 → 帳戶」一鍵切換官方伺服器或私有部署伺服器；新裝置可一鍵拉取雲端庫，刪除雲端庫時自動解除綁定並保留本機檔案。
- **批次增量同步與物件儲存直傳**：`note-vault-sync` 支援批次上傳、分頁同步、衝突副本保護與副本管理；附件與公開資源支援 OSS/S3 預簽章直傳、ETag 校驗與 CDN 分發。
- **單篇分享與知識庫站點**：單篇筆記支援有效期、存取密碼與快照更新；知識庫站點支援私有 / 不公開連結 / 公開三態、自訂網域 DNS 驗證、發布快照回滾、近 14 天造訪統計、影音與思維導圖公開預覽。

**輕量純雲端寫作（V5Notes Cloud）與組織管理後台（V5Notes Admin）**

- **V5Notes Cloud**：免維護本機目錄，支援混合目錄樹、編輯/預覽/原始碼三模式、專注模式、大綱、正文尋找、30 天雲端回收桶與歷史版本還原。
- **V5Notes Admin**：提供使用者、部門、崗位、角色、選單、字典、通知與操作/登入稽核；新增 **Vault 管理**（空間、副本、配額、跨庫附件清單、擴充市場管理）與 **發布與內容安全治理**（發布審批流、敏感詞庫、內容檢舉處置與發布封禁）。
- **認證與安全**：支援存取權杖 + 30 天一次性輪換重新整理權杖、信箱驗證碼註冊與第三方 OAuth 登入；桌面端使用作業系統鑰匙圈保存工作階段權杖，不儲存明文密碼；全端支援簡體中文、繁體中文與英文。

## 技術棧

| 層 | 選型 |
| --- | --- |
| 後端 | Java 21、Spring Boot 4.1.2、MyBatis-Plus 3.5、Sa-Token 1.46、Flyway、Redisson、Hutool、AWS SDK S3 |
| 管理後台 | Vue 3.5、TypeScript、Vite 8、Element Plus 2.14、Pinia、UnoCSS、vue-i18n |
| 桌面用戶端（Vault / Cloud） | Vue 3.5、TypeScript、Vite 6、Tauri 2、Rust、`@v5md/*` 0.1.1、SQLite FTS5（Vault） |
| 公開閱讀端（`v5notes-publish`） | TypeScript、Vite 6、`simple-mind-map`（零 UI 框架） |
| 資料與儲存 | MySQL 8.4 或 PostgreSQL，Redis 7.4，本機檔案或相容 S3 的物件儲存 |
| 部署與發版 | Docker Compose、可執行 Jar、Nginx、GitHub Actions（macOS / Windows / Linux） |

後端按 Maven 多模組組織，`groupId` 為 `xin.v5ai`：

| 模組 | 職責 |
| --- | --- |
| `note-admin` | 啟動入口 `xin.v5ai.V5Notes2Application`，登入、驗證碼、權杖、信箱註冊與 OAuth |
| `note-modules/note-vault-sync` | Vault 增量同步、副本與配額、單篇分享、整站發布、審批治理、擴充目錄（`/vault/v1/**`、`/public/v1/**`） |
| `note-modules/note-notes` | Cloud 目錄樹、筆記、搜尋、回收桶、歷史版本（`/client/notes/**`、`/notes/**`） |
| `note-modules/note-system` | 使用者、角色、選單、字典、部門、用戶端 |
| `note-modules/note-basics` | 本機檔案與 S3/OSS 預簽章直傳檔案服務 |
| `note-common` / `note-extend` / `note-api` | 安全、快取、資料存取、加解密等基礎設施 |

資料庫結構在 API 啟動時由 Flyway 自動遷移，指令碼位於 `v5notes2/note-admin/src/main/resources/db/migration`（目前已演進至 `V45`），內建 MySQL 與 PostgreSQL 雙套方言指令碼。

## 環境準備

| 工具 | 版本 |
| --- | --- |
| JDK | 21 |
| Maven | 3.9 或更高 |
| Node.js | 22.12+、24 或 26 |
| pnpm | 10 或更高（用於管理後台、公開閱讀端與官網） |
| npm | 用於 Vault 與 Cloud 桌面用戶端 |
| Rust | 穩定版（僅打包桌面安裝包或執行 `tauri dev` 時需要） |
| 資料庫 | MySQL 8.4 或 PostgreSQL 15+ |
| Redis | 7.4 |

## 本機執行

先準備好 MySQL 和 Redis，再依 `v5notes2/note-admin/src/main/resources/application-dev.yml` 核對連線（開發庫預設名為 `v5notes2-dev`）。

```bash
# 1. 後端，預設連接埠 8080。首次啟動自動執行 Flyway 遷移。
cd v5notes2
mvn -DskipTests package
java -jar note-admin/target/v5notes2.jar --spring.profiles.active=dev
```

```bash
# 2. 管理後台。預設連接埠 80，/dev-api 代理到 http://localhost:8080。
# 80 連接埠需要權限時，修改 .env.development 裡的 VITE_APP_PORT。
cd v5notes-admin2
pnpm install
pnpm dev
```

```bash
# 3. V5Notes Vault（主力用戶端）。Vite 開發連接埠為 1421。
cd v5notes-clients/v5notes-vault-client
npm install
npm run tauri dev    # 完整桌面殼（打開/新建本機庫、鑰匙圈等需桌面殼）
npm test
```

```bash
# 4. V5Notes Cloud（純雲端用戶端）。Vite 開發連接埠為 1420。
cd v5notes-clients/v5notes-client2
npm install
npm run dev          # 只跑頁面
npm run tauri dev    # 帶桌面殼
npm test
```

```bash
# 5. V5Notes Publish（公開閱讀端，可選）。預設連接埠 5177，/public/v1 代理到 8080。
cd v5notes-clients/v5notes-publish
pnpm install
pnpm dev
```

介面文件由 SpringDoc 預設開啟。

## 部署

資料庫表由 API 啟動時的 Flyway 自動建立與升級。使用 Flyway 時，不要再對同一個庫手工執行 `v5notes2/script/sql`。更完整的生產設定見 [伺服器端部署手冊](v5notes-docs/deploy/server.md) 與 [用戶端安裝與接入指南](v5notes-docs/deploy/client.md)。

### 方式一：Docker Compose

適合首次快速部署與單機生產。Compose 會拉起 MySQL 8.4、Redis 7.4、API 和管理後台；映像只複製已建置產物，不在容器內編譯原始碼。

```bash
cd v5notes2
mvn -DskipTests package

cd ../v5notes-admin2
pnpm install
pnpm build

cd ../v5notes2/docker
cp env.example .env    # 對外服務前先改密碼
docker compose up -d --build
```

| 服務 | 預設位址 |
| --- | --- |
| 管理後台 | http://localhost:8988 |
| API | http://localhost:8080 |
| MySQL | `localhost:3306`，庫名 `v5notes2` |
| Redis | `localhost:6379` |

需要備份時，拷走這三個目錄：

| 資料 | 位置 |
| --- | --- |
| 資料庫 | `v5notes2/docker/mysql/data` |
| 快取持久化 | `v5notes2/docker/redis/data` |
| 上傳與同步檔案 | `v5notes2/docker/uploadfile` |

MySQL 官方映像只在資料目錄為空時初始化 root 密碼。已經啟動過再改 `MYSQL_ROOT_PASSWORD`，要同時改 `.env` 裡的資料源密碼，或清空資料目錄後重建。

### 方式二：Jar 與 Nginx

適合已有 MySQL、Redis，或要把管理後台掛載到現有 HTTPS 網域後面的情境。

1. 打包 API，用 `prod` 設定啟動：

```bash
cd v5notes2
mvn -DskipTests package

export V5NOTES_DB_DIALECT=mysql
export V5NOTES_DATASOURCE_MYSQL_URL='jdbc:mysql://127.0.0.1:3306/v5notes2?useUnicode=true&characterEncoding=utf8&serverTimezone=Asia/Shanghai&useSSL=false&allowPublicKeyRetrieval=true&nullCatalogMeansCurrent=true'
export V5NOTES_DATASOURCE_MYSQL_USERNAME=v5notes
export V5NOTES_DATASOURCE_MYSQL_PASSWORD='請替換'
export V5NOTES_REDIS_HOST=127.0.0.1
export V5NOTES_REDIS_PASSWORD='請替換'
export V5NOTES_JWT_SECRET='請替換為一串足夠長的隨機字串'

java -jar note-admin/target/v5notes2.jar --spring.profiles.active=prod
```

用 systemd 託管時，可將環境變數寫入 `/etc/v5notes2.env`：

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

2. 建置管理後台並用 Nginx 託管 `dist/`（生產介面前綴為 `/prod-api`）：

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

`proxy_pass` 末尾的 `/` 會去掉 `/prod-api` 前綴，後端收到的仍是 `/auth/login` 這樣的路徑。

### 方式三：PostgreSQL

API 用同一個開關切換方言與 Flyway 目錄。先建空庫 `v5notes2`，再啟動：

```bash
export V5NOTES_DB_DIALECT=postgresql
export V5NOTES_DATASOURCE_POSTGRESQL_URL='jdbc:postgresql://127.0.0.1:5432/v5notes2'
export V5NOTES_DATASOURCE_POSTGRESQL_USERNAME=v5notes
export V5NOTES_DATASOURCE_POSTGRESQL_PASSWORD='請替換'
```

Docker Compose 預設附帶的是 MySQL。使用外部 PostgreSQL 時，把 API 的方言與連線指向該實例，不要將 MySQL 指令碼匯入 PostgreSQL。

### 方式四：公開閱讀站（`v5notes-publish`）

如需啟用 V5Notes Vault 的單篇分享與知識庫整站發布，建置並託管 `v5notes-publish`：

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

部署完成後，在管理後台開啟發布/分享開關並設定對應的分享網域。

### 方式五：桌面安裝包

可直接從 [GitHub Releases](https://github.com/zyw/v5notes/releases) 下載 macOS（Apple Silicon / Intel）、Windows x64、Linux（x64 / ARM64）預編譯安裝包，或本機安裝 Rust 後自行建置：

```bash
# 建置 V5Notes Vault
cd v5notes-clients/v5notes-vault-client
npm install
npm run tauri build

# 建置 V5Notes Cloud
cd v5notes-clients/v5notes-client2
npm install
npm run tauri build
```

安裝包產生在各自專案的 `src-tauri/target/release/bundle/` 下。應用內自動更新分別讀取 GitHub Releases 上的 `vault-latest.json`（Vault）與 `latest.json`（Cloud）。若伺服器的用戶端編號、登入 RSA 公鑰或官方伺服器位址與儲存庫預設值不同，打包前設定：

```bash
export VITE_OFFICIAL_SERVER='官方伺服器 API 位址'
export VITE_CLIENT_ID='與 sys_client 中一致的用戶端編號'
export VITE_API_PUBLIC_KEY='與伺服器 api-decrypt 成對的公鑰'
```

### 第一次打開

1. **離線體驗 Vault**：直接安裝並打開 V5Notes Vault，點擊「新建庫」或「打開資料夾」，無需帳號和網路即可開始寫作。
2. **接入自部署伺服器端**：
   - 打開管理後台（Docker 預設 [http://localhost:8988](http://localhost:8988)），初始管理員為 `admin` / `admin123`（需驗證碼），進入後立即修改密碼；
   - 新建使用者並將使用者類型設為「用戶端使用者」（`cli_user`）；
   - 在 **V5Notes Vault** 的「全域設定 → 帳戶」中切換為**自訂伺服器**並填入 API 位址（如 `http://192.168.1.10:8080`）登入後，在任意庫的「庫設定 → 同步」開啟雲端同步；
   - 如使用 **V5Notes Cloud**，在登入頁填寫 API 位址並用該 `cli_user` 帳號登入。

## 二次開發與擴充

各個目錄職責清晰，可按需獨立演進：

| 想做的事 | 從這裡開始 |
| --- | --- |
| Vault 同步、副本、配額、分享與整站發布介面 | `v5notes2/note-modules/note-vault-sync` |
| Cloud 筆記、目錄、回收桶或版本介面 | `v5notes2/note-modules/note-notes` |
| 登入、驗證碼、存取權杖、重新整理權杖與 OAuth | `v5notes2/note-admin` 中的 `xin.v5ai.web` |
| 使用者、角色、選單、字典 | `v5notes2/note-modules/note-system` |
| 本機檔案與 OSS/S3 預簽章直傳 | `v5notes2/note-modules/note-basics` |
| 管理後台頁面與介面 | `v5notes-admin2/src/views` 與 `src/api` |
| Vault 主力用戶端與擴充執行環境 | `v5notes-clients/v5notes-vault-client/src` 與 `src-tauri` |
| Cloud 用戶端介面 | `v5notes-clients/v5notes-client2/src` |
| 公開閱讀站頁面與主題 | `v5notes-clients/v5notes-publish/src` |
| 資料庫表結構遷移 | `v5notes2/note-admin/src/main/resources/db/migration` |

**開發 Vault 外掛與主題**

V5Notes Vault 提供全域級外掛與主題宿主，可使用儲存庫內鷹架快速建立專案：

- 外掛 API 型別套件：[`v5notes-clients/packages/vault-plugin-api`](v5notes-clients/packages/vault-plugin-api/)
- 外掛鷹架：[`v5notes-clients/packages/create-vault-plugin`](v5notes-clients/packages/create-vault-plugin/)
- 主題鷹架：[`v5notes-clients/packages/create-vault-theme`](v5notes-clients/packages/create-vault-theme/)
- 官方範例外掛（思維導圖）：[`v5notes-clients/plugins/v5-mindmap`](v5notes-clients/plugins/v5-mindmap/)

詳細架構規範、Flyway 雙庫遷移約定與外掛開發指南見 [二次開發手冊](v5notes-docs/dev/secondary-dev.md) 和 [Vault 外掛與主題開發手冊](v5notes-docs/dev/vault-plugin.md)。各子目錄也有獨立說明：[v5notes2/README.md](v5notes2/README.md)、[v5notes-admin2/README.md](v5notes-admin2/README.md)、[v5notes-vault-client/README.md](v5notes-clients/v5notes-vault-client/README.md)、[v5notes-client2/README.md](v5notes-clients/v5notes-client2/README.md)、[v5notes-publish/README.md](v5notes-clients/v5notes-publish/README.md)。

## 設定

未設定環境變數時，使用對應 profile 設定檔中的預設值。生產環境請明確設定密碼和金鑰。

| 變數 | 作用 |
| --- | --- |
| `V5NOTES_SERVER_PORT` | API 連接埠，預設 `8080` |
| `V5NOTES_DB_DIALECT` | `mysql` 或 `postgresql` |
| `V5NOTES_DATASOURCE_MYSQL_URL` | MySQL 連線字串 |
| `V5NOTES_DATASOURCE_MYSQL_USERNAME` / `PASSWORD` | MySQL 帳號 |
| `V5NOTES_DATASOURCE_POSTGRESQL_URL` | PostgreSQL 連線字串 |
| `V5NOTES_DATASOURCE_POSTGRESQL_USERNAME` / `PASSWORD` | PostgreSQL 帳號 |
| `V5NOTES_REDIS_HOST` / `PORT` / `PASSWORD` | Redis |
| `V5NOTES_JWT_SECRET` | 登入 JWT 金鑰 |
| `V5NOTES_API_DECRYPT_PUBLIC_KEY` / `PRIVATE_KEY` | 介面加解密金鑰，需與前端成對 |
| `VITE_OFFICIAL_SERVER` | Vault 用戶端內建的官方伺服器 API 位址 |
| `VITE_CLIENT_ID` | 用戶端編號，對應伺服器 `sys_client` |
| `VITE_API_PUBLIC_KEY` | 用戶端登入加密用的公鑰 |

Docker Compose 使用 `v5notes2/docker/.env`，變數名見 [env.example](v5notes2/docker/env.example)。

<details>
<summary>郵件、簡訊和第三方登入</summary>

| 變數 | 作用 |
| --- | --- |
| `V5NOTES_MAIL_ENABLED` / `DRY_RUN` / `HOST` / `PORT` / `FROM` / `USER` / `PASSWORD` | SMTP 郵件與驗證碼註冊 |
| `V5NOTES_SMS_ALIBABA_*` | 阿里雲簡訊 |
| `V5NOTES_SMS_TENCENT_*` | 騰訊雲簡訊 |
| `V5NOTES_JUSTAUTH_ADDRESS` / `CLIENT_ADDRESS` | 管理端 / 用戶端 OAuth 回調基址 |
| `V5NOTES_GITEE_CLIENT_ID` / `CLIENT_SECRET` | Gitee 登入 |
| `V5NOTES_GITHUB_CLIENT_ID` / `CLIENT_SECRET` | GitHub 登入 |

欄位加密還可設定 `V5NOTES_MYBATIS_ENCRYPTOR_PASSWORD`、`PUBLIC_KEY`、`PRIVATE_KEY`。

</details>

## 常見問題

**啟動後資料庫裡沒有表。**  
確認 API 日誌裡 Flyway 已執行，且 `V5NOTES_DB_DIALECT` 與真實資料庫一致。已有舊庫時，Flyway 會按 baseline 跳過已存在版本；如需核對 baseline，請先閱讀 [v5notes2/README.md](v5notes2/README.md)。

**管理後台頁面能開，介面全部失敗。**  
開發環境走 `/dev-api`，生產建置走 `/prod-api`。Nginx 需要把這個前綴反向代理到 API，並在 `proxy_pass` 末尾加 `/` 去掉前綴。

**用戶端無法登入或連線自部署伺服器。**  
依次核對：`{API位址}/client/ping` 可存取（不要把管理後台連接埠 `8988` 填成 API 連接埠 `8080`）、帳號的使用者類型是 `cli_user`、`clientid` 與伺服器一致、登入公鑰與伺服器 `api-decrypt` 成對。

**分享連結或發布站點打開 404。**  
確認已部署 `v5notes-publish` 靜態站點，且 Nginx 已設定 SPA 路由回退至 `index.html` 與 `/public/v1/` 反向代理，同時在管理後台開啟了分享/發布開關。

**同步提示超出配額。**  
登入管理後台，在「Vault 管理 → 配額管理」中調高該使用者的雲端庫數量、總容量或單檔案大小上限。

**改了 Docker 裡的資料庫密碼，API 仍然連不上。**  
MySQL 資料目錄初始化後，只改 `MYSQL_ROOT_PASSWORD` 不會改變已有實例密碼。讓 `.env` 中的 root 密碼與資料源密碼保持一致，或在空資料目錄上重新初始化。

## 上線前檢查

- 修改初始管理員 `admin` 的密碼，並為資料庫、Redis 設定獨立強密碼。
- 設定 `V5NOTES_JWT_SECRET`，更換一對 API 加解密金鑰，並同步更新前端與用戶端。
- 不要把 `docker/.env`、生產設定和私鑰提交進儲存庫。
- 對公網只開放管理後台、API 與公開閱讀站（並啟用 HTTPS）；MySQL 的 `3306` 和 Redis 的 `6379` 留在內網。
- 定期備份資料庫資料目錄和 `uploadfile`；若啟用物件儲存直傳與 CDN，請按文件核對桶 CORS 與加速網域設定。

## 文件中心

完整手冊位於 [`v5notes-docs`](v5notes-docs/README.md)：

- **使用者手冊**：[V5Notes Vault 使用手冊](v5notes-docs/guide/vault-client.md) · [V5Notes Cloud 使用手冊](v5notes-docs/guide/cloud-client.md) · [管理後台使用手冊](v5notes-docs/guide/admin.md)
- **部署手冊**：[伺服器端部署手冊](v5notes-docs/deploy/server.md) · [用戶端安裝與接入指南](v5notes-docs/deploy/client.md)
- **開發手冊**：[二次開發手冊](v5notes-docs/dev/secondary-dev.md) · [Vault 外掛與主題開發手冊](v5notes-docs/dev/vault-plugin.md)
- **版本記錄**：[v3.0.0 發布說明](docs/releases/v3.0.0.md)

## 後期功能規劃

思維導圖外掛（`v5-mindmap`）與內建 AI 助手 / MCP 服務已在 `v3.0.0` 正式落地。後續計畫演進的方向包括（歡迎點 [Star](https://github.com/zyw/v5notes) 並在 [Issues](https://github.com/zyw/v5notes/issues) 中投票或提出需求）：

1. **端對端加密同步與加密備份** — 在用戶端側完成正文與附件加密後再上傳雲端，提升私有知識庫的安全邊界。設計參考見 [docs/vault-encryption-backup-e2e-design.md](docs/vault-encryption-backup-e2e-design.md)。
2. **跨庫 AI 知識問答與語意檢索** — 在現有 AI 助手與 MCP 基礎上，拓展跨筆記檢索增強（RAG）與知識圖譜輔助整理。
3. **行動端閱讀與速記** — 面向手機與平板的輕量同步、閱讀與靈感記錄體驗。

## 儲存庫

- GitHub：https://github.com/zyw/v5notes
- Gitee：https://gitee.com/zyw/v5notes

儲存庫根目錄以 [Apache License 2.0](LICENSE) 發布。後端與管理後台的元件授權見各自目錄中的 `LICENSE`（MIT）。
