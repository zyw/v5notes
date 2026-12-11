# V5Notes

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md)

[![Release](https://img.shields.io/badge/Release-v3.0.0-2F6F4E)](docs/releases/v3.0.0.en.md)
[![Java](https://img.shields.io/badge/Java-21-4479A1?logo=openjdk&logoColor=white)](v5notes2/)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-4.1-6DB33F?logo=springboot&logoColor=white)](v5notes2/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vuedotjs&logoColor=white)](v5notes-admin2/)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](v5notes-clients/v5notes-vault-client/)
[![License](https://img.shields.io/badge/License-Apache%202.0%20%2F%20MIT-blue)](LICENSE)

Keep your knowledge local, with the cloud on your terms.

V5Notes is a Markdown knowledge management system centered on a **local-first flagship desktop client (V5Notes Vault)** alongside a **lightweight cloud-only desktop client (V5Notes Cloud)**, supporting both **official cloud** and **self-hosted** deployments. Any local folder works as a vault with plain `.md` files, backed by multi-vault management, SQLite FTS5 cross-vault search, mind maps, Mermaid diagrams, a built-in AI assistant and MCP server, incremental cloud sync, single-note sharing, full-vault site publishing, and a global plugin and theme ecosystem.

This document covers the core components: [`v5notes-vault-client`](v5notes-clients/v5notes-vault-client/), [`v5notes-client2`](v5notes-clients/v5notes-client2/), [`v5notes-publish`](v5notes-clients/v5notes-publish/), [`v5notes-admin2`](v5notes-admin2/), and [`v5notes2`](v5notes2/). Full manuals live in [`v5notes-docs`](v5notes-docs/README.md), and the latest changes are in the [v3.0.0 Release Notes](docs/releases/v3.0.0.en.md).

## Contents

- [What it solves](#what-it-solves)
- [Architecture and components](#architecture-and-components)
- [Screenshots](#screenshots)
- [What you can do](#what-you-can-do)
- [Stack](#stack)
- [Requirements](#requirements)
- [Run locally](#run-locally)
- [Deploy](#deploy)
- [Extend it](#extend-it)
- [Configuration](#configuration)
- [FAQ](#faq)
- [Before you go public](#before-you-go-public)
- [Documentation](#documentation)
- [Roadmap](#roadmap)

## What it solves

Hosted notes are convenient until you want your data back. Local Markdown is free until multi-vault search, version history, sync across machines, and public sharing get in the way. V5Notes combines plain local files, optional incremental sync, a dedicated public reader, and an admin console into one system you can run completely offline, host yourself, or connect to the official cloud.

| Situation | What V5Notes does |
| --- | --- |
| You want zero vendor lock-in with plain files on disk | **V5Notes Vault** reads and writes standard `.md` files in any local folder, stores media in `attachments/`, isolates metadata in `.v5notes/`, and works with zero network |
| You need multi-device sync without fragile cloud-drive conflicts | Bind any vault on demand to the official cloud or your own server for incremental sync, OSS/S3 presigned direct uploads, and conflict-copy protection |
| You want to write on a work or shared computer without local folders | **V5Notes Cloud** is a lightweight cloud-only desktop client with 30-day trash and revision history |
| You need to share a single note or publish a whole vault | Single-note sharing (expiration and passwords) plus full-vault static sites served by **V5Notes Publish** with folder tree, outline, and full-site search |
| You need diagrams, mind maps, or AI and external agent workflows | Built-in Mermaid, `v5-mindmap` (`.mind` files and embedded Markdown mind maps), multi-provider AI assistant, and per-vault MCP server authorization |
| A page was overwritten, or a team needs accounts and publishing review | Preview and restore note revisions with line-level diffs; manage users, quotas, replicas, publishing approvals, content safety, and extensions in the admin console |

## Architecture and components

```mermaid
flowchart LR
  Vault["V5Notes Vault<br/>Local-first flagship client"] -->|"/vault/v1"| API["v5notes2<br/>Java API"]
  Cloud["V5Notes Cloud<br/>Lightweight cloud client"] -->|"/client/notes"| API
  Publish["V5Notes Publish<br/>Public reader"] -->|"/public/v1"| API
  Admin["V5Notes Admin<br/>Admin console"] -->|"/notes · /system · /basics"| API
  API --> DB[("MySQL 8.4 / PostgreSQL")]
  API --> Redis[("Redis 7.4")]
  API --> Storage["Local files / OSS / S3"]
```

| Component | Directory | Role | Built with |
| --- | --- | --- | --- |
| **V5Notes Vault** | [`v5notes-clients/v5notes-vault-client`](v5notes-clients/v5notes-vault-client/) | Flagship desktop client: local-first vaults, multi-vault rail, SQLite FTS5 search, AI/MCP, incremental sync, sharing & publishing, plugins & themes | Vue 3.5, TypeScript, Tauri 2, Rust, `@v5md/*` 0.1.1 |
| **V5Notes Cloud** | [`v5notes-clients/v5notes-client2`](v5notes-clients/v5notes-client2/) | Lightweight cloud-only desktop client: no local vault setup, direct cloud notes, 30-day trash, and revisions | Vue 3.5, TypeScript, Tauri 2, `@v5md/*` 0.1.1 |
| **V5Notes Publish** | [`v5notes-clients/v5notes-publish`](v5notes-clients/v5notes-publish/) | Public reader app: zero-UI-framework reader for single-note shares (`/s/{token}`) and vault sites (`/p/{slug}/...`) | TypeScript, Vite 6, `simple-mind-map` |
| **V5Notes Admin** | [`v5notes-admin2`](v5notes-admin2/) | Admin console: RBAC, audit logs, Vault spaces/replicas/quotas/attachments/extensions, publishing governance, and Cloud notes | Vue 3.5, TypeScript, Element Plus 2.14, Vite 8 |
| **V5Notes Server** | [`v5notes2`](v5notes2/) | Backend API: authentication, Vault sync & publishing, Cloud notes, file storage, and admin APIs | Java 21, Spring Boot 4.1.2, MyBatis-Plus, Sa-Token, Flyway |

The repository also includes the documentation center [`v5notes-docs`](v5notes-docs/), official website [`v5notes-website`](v5notes-website/), extension API and scaffolding tools [`v5notes-clients/packages`](v5notes-clients/packages/), and the built-in mind-map plugin [`v5notes-clients/plugins/v5-mindmap`](v5notes-clients/plugins/v5-mindmap/).

> **Dual-client boundary**: The same account can sign in to both Vault and Cloud, while their data stays separate by default—Cloud notes live in the server-side folder tree, and Vault knowledge bases live in local folders with optional cloud sync. Vault includes full-vault zip export and Cloud ↔ Vault migration guidance. Do not place a Vault folder with official Sync enabled inside a third-party cloud-drive sync folder, as overlapping sync engines can cause duplicate conflicts.

## Screenshots

These screenshots come from the running apps: the local-first flagship client (V5Notes Vault), the public reader (V5Notes Publish), the lightweight cloud client (V5Notes Cloud), and the admin console (V5Notes Admin).

### V5Notes Vault (Local-first flagship client)

| Main workspace (light) | Main workspace (dark) |
|:---:|:---:|
| ![main1](images/vault-client/main1.png) | ![main2](images/vault-client/main2.png) |

| Vault Hub (light) | Vault Hub (dark) |
|:---:|:---:|
| ![all-libs1](images/vault-client/all-libs1.png) | ![all-libs2](images/vault-client/all-libs2.png) |

| Cross-vault global search (light) | Cross-vault global search (dark) |
|:---:|:---:|
| ![global-search1](images/vault-client/global-search1.png) | ![global-search2](images/vault-client/global-search2.png) |

| Vault settings (light) | Vault settings (dark) |
|:---:|:---:|
| ![lib-setting1](images/vault-client/lib-setting1.png) | ![lib-setting2](images/vault-client/lib-setting2.png) |

| Global settings (light) | Global settings (dark) |
|:---:|:---:|
| ![global-setting1](images/vault-client/global-setting1.png) | ![global-setting2](images/vault-client/global-setting2.png) |

### V5Notes Publish (Public reader)

| Published vault site (light · Paper theme) | Published vault site (dark · Docs theme) |
|:---:|:---:|
| ![publish-site1](images/vault-client/publish-site1.png) | ![publish-site](images/vault-client/publish-site.png) |

| Single-note share (light · Ink Paper theme) | Single-note share (dark · Paper theme) |
|:---:|:---:|
| ![note-fx](images/vault-client/note-fx.png) | ![note-fx2](images/vault-client/note-fx2.png) |

### V5Notes Cloud (Lightweight cloud client)

| Sign-in (light) | Sign-in (dark) |
|:---:|:---:|
| ![登录-浅](images/client/登录-浅.png) | ![登录-深](images/client/登录-深.png) |

| Workspace | Dark theme |
|:---:|:---:|
| ![home-img](images/client/home-img.png) | ![home-dark](images/client/home-dark.png) |

| Edit mode | Preview mode |
|:---:|:---:|
| ![编辑模式](images/client/编辑模式.png) | ![预览模式](images/client/预览模式.png) |

| Source mode | Find |
|:---:|:---:|
| ![源码模式](images/client/源码模式.png) | ![查找](images/client/查找.png) |

| Outline | Command palette |
|:---:|:---:|
| ![大纲操作](images/client/大纲操作.png) | ![命令面板](images/client/命令面板.png) |

| Trash | History |
|:---:|:---:|
| ![回收站](images/client/回收站.png) | ![历史版本](images/client/历史版本.png) |

| Settings |
|:---:|
| ![设置](images/client/设置.png) |

### V5Notes Admin (Admin console)

| Sign-in (light) | Sign-in (dark) |
|:---:|:---:|
| ![login-light](images/admin/login-light.png) | ![login-dark](images/admin/login-dark.png) |

| Dashboard (light) | Dashboard (dark) |
|:---:|:---:|
| ![home-light](images/admin/home-light.png) | ![home-dark](images/admin/home-dark.png) |

| Notes | Members |
|:---:|:---:|
| ![notes-light](images/admin/notes-light.png) | ![user-light](images/admin/user-light.png) |

| Note history |
|:---:|
| ![his-light](images/admin/his-light.png) |

## What you can do

**Local-first knowledge base (V5Notes Vault)**

- **Plain files on disk, zero lock-in**: Open any local folder as a vault. Notes stay standard `.md` files, media is stored in `attachments/`, and metadata plus local trash live in `.v5notes/`.
- **Multi-vault rail & Vault Hub**: Pin or hide vaults, pick seasonal vault colors and custom badges, scan directories to recover vaults, stay resident in the system tray, customize shortcuts, and export full-vault zip backups.
- **SQLite FTS5 cross-vault search**: Filter syntax (`vault:`, `ext:`, `in:title`, `is:trash`, `>` commands), live preview on the right, and direct jumps to commands and settings.
- **Version history & diffs**: Persistent revision snapshots with preview/restore by revision number, line-level diffs, and a “changes only” view.
- **Editor, diagrams & mind maps**: Powered by `@v5md/*` 0.1.1 (WYSIWYG, preview, source mode, and audio/video media library), plus built-in Mermaid and `v5-mindmap` (`.mind` files and embedded Markdown mind maps).
- **Built-in AI assistant & MCP server**: Multi-provider import, streamed thinking display, selection rewrite/expand/insert, chat attachments, and Markdown/mind-map/Mermaid generation; built-in MCP server with per-vault access grants for external agents.
- **Plugin & theme ecosystem**: Global `PluginHost` and `ThemeHost` with two-tier settings (vault/global), Safe Mode, custom document kinds, local zip import/install, clean uninstall, and built-in themes.

**Incremental cloud sync, sharing & site publishing**

- **Official Cloud or Self-Hosted**: Switch between the official server and your own server in Global Settings → Account. Pull cloud vaults on new devices with one click; deleting a cloud vault unbinds locally while preserving local files.
- **Batched sync & OSS/S3 direct upload**: `note-vault-sync` handles batched uploads, paginated sync, conflict-copy protection, and replica tracking, with presigned OSS/S3 direct uploads, ETag verification, and CDN delivery.
- **Single-note sharing & vault sites**: Single-note shares with expiration, passwords, and snapshot updates; full-vault sites with private / unlisted / public visibility, custom domain DNS verification, release rollback, 14-day traffic stats, and audio/video plus mind-map rendering.

**Cloud client (V5Notes Cloud) & admin console (V5Notes Admin)**

- **V5Notes Cloud**: Write immediately without local vault folders, with a unified folder/note tree, edit/preview/source modes, focus mode, outline, find-in-note, 30-day cloud trash, and revision restore.
- **V5Notes Admin**: Users, departments, posts, roles, menus, dictionaries, notices, and sign-in/operation audit logs, plus **Vault Management** (spaces, replicas, quotas, cross-vault attachments, extension catalog) and **Publishing Governance** (review workflow, sensitive words, abuse reports, publishing bans).
- **Auth & localization**: Access tokens plus 30-day rotating refresh tokens, email verification sign-up, and OAuth login. Desktop clients store session tokens in the OS keychain and never store passwords. Simplified Chinese, Traditional Chinese, and English are supported end to end.

## Stack

| Layer | Choice |
| --- | --- |
| API | Java 21, Spring Boot 4.1.2, MyBatis-Plus 3.5, Sa-Token 1.46, Flyway, Redisson, Hutool, AWS SDK S3 |
| Admin | Vue 3.5, TypeScript, Vite 8, Element Plus 2.14, Pinia, UnoCSS, vue-i18n |
| Desktop (Vault / Cloud) | Vue 3.5, TypeScript, Vite 6, Tauri 2, Rust, `@v5md/*` 0.1.1, SQLite FTS5 (Vault) |
| Public Reader (`v5notes-publish`) | TypeScript, Vite 6, `simple-mind-map` (zero UI framework) |
| Data & Storage | MySQL 8.4 or PostgreSQL, Redis 7.4, local disk or S3-compatible object storage |
| Shipping | Docker Compose, executable jar, Nginx, GitHub Actions (macOS / Windows / Linux) |

The API is a Maven multi-module build under `groupId` `xin.v5ai`:

| Module | Responsibility |
| --- | --- |
| `note-admin` | Boot entry `xin.v5ai.V5Notes2Application`, sign-in, captcha, tokens, email sign-up, OAuth |
| `note-modules/note-vault-sync` | Vault incremental sync, replicas & quotas, sharing, site publishing, review governance, extension catalog (`/vault/v1/**`, `/public/v1/**`) |
| `note-modules/note-notes` | Cloud folder tree, notes, search, trash, revisions (`/client/notes/**`, `/notes/**`) |
| `note-modules/note-system` | Users, roles, menus, dictionaries, departments, clients |
| `note-modules/note-basics` | Local file and S3/OSS presigned direct upload services |
| `note-common` / `note-extend` / `note-api` | Security, cache, data access, encryption, and shared infrastructure |

Flyway migrates the schema automatically on API startup from `v5notes2/note-admin/src/main/resources/db/migration` (currently up to `V45`), with separate MySQL and PostgreSQL dialects.

## Requirements

| Tool | Version |
| --- | --- |
| JDK | 21 |
| Maven | 3.9 or newer |
| Node.js | 22.12+, 24, or 26 |
| pnpm | 10 or newer (for Admin, Public Reader, and Website) |
| npm | For Vault and Cloud desktop clients |
| Rust | Stable (required for packaging and `tauri dev`) |
| Database | MySQL 8.4 or PostgreSQL 15+ |
| Redis | 7.4 |

## Run locally

Start MySQL and Redis, then check `v5notes2/note-admin/src/main/resources/application-dev.yml` (the development database defaults to `v5notes2-dev`).

```bash
# 1. API, port 8080. The first boot runs Flyway migrations automatically.
cd v5notes2
mvn -DskipTests package
java -jar note-admin/target/v5notes2.jar --spring.profiles.active=dev
```

```bash
# 2. Admin console. Port 80 by default; /dev-api proxies to http://localhost:8080.
# If port 80 needs elevated privileges, change VITE_APP_PORT in .env.development.
cd v5notes-admin2
pnpm install
pnpm dev
```

```bash
# 3. V5Notes Vault (flagship client). Vite dev server runs on port 1421.
cd v5notes-clients/v5notes-vault-client
npm install
npm run tauri dev    # Full desktop shell (needed for local vaults and OS keychain)
npm test
```

```bash
# 4. V5Notes Cloud (cloud-only client). Vite dev server runs on port 1420.
cd v5notes-clients/v5notes-client2
npm install
npm run dev          # UI only
npm run tauri dev    # With desktop shell
npm test
```

```bash
# 5. V5Notes Publish (public reader, optional). Port 5177, /public/v1 proxies to 8080.
cd v5notes-clients/v5notes-publish
pnpm install
pnpm dev
```

SpringDoc API docs are enabled by default.

## Deploy

Flyway creates and upgrades all tables on API startup. When Flyway is enabled, do not also apply `v5notes2/script/sql` to the same database. See the [Server Deployment Guide](v5notes-docs/deploy/server.md) and [Client Installation Guide](v5notes-docs/deploy/client.md) for full details.

### 1. Docker Compose

The fastest way to bring up the full stack or run a single-host production setup. Compose starts MySQL 8.4, Redis 7.4, the API, and the admin console. Images copy prebuilt artifacts and do not compile inside containers.

```bash
cd v5notes2
mvn -DskipTests package

cd ../v5notes-admin2
pnpm install
pnpm build

cd ../v5notes2/docker
cp env.example .env    # change passwords before exposing the host
docker compose up -d --build
```

| Service | Default |
| --- | --- |
| Admin console | http://localhost:8988 |
| API | http://localhost:8080 |
| MySQL | `localhost:3306`, database `v5notes2` |
| Redis | `localhost:6379` |

Back up these three directories:

| Data | Path |
| --- | --- |
| Database | `v5notes2/docker/mysql/data` |
| Redis persistence | `v5notes2/docker/redis/data` |
| Uploads & synced files | `v5notes2/docker/uploadfile` |

The MySQL image initializes the root password only when the data directory is empty. After the first boot, changing `MYSQL_ROOT_PASSWORD` alone does not rotate the existing password—keep it aligned with the datasource password in `.env`, or reinitialize from an empty directory.

### 2. Jar and Nginx

Use this when MySQL and Redis already exist or when placing the admin console behind an existing HTTPS domain.

1. Package the API and start it with the `prod` profile:

```bash
cd v5notes2
mvn -DskipTests package

export V5NOTES_DB_DIALECT=mysql
export V5NOTES_DATASOURCE_MYSQL_URL='jdbc:mysql://127.0.0.1:3306/v5notes2?useUnicode=true&characterEncoding=utf8&serverTimezone=Asia/Shanghai&useSSL=false&allowPublicKeyRetrieval=true&nullCatalogMeansCurrent=true'
export V5NOTES_DATASOURCE_MYSQL_USERNAME=v5notes
export V5NOTES_DATASOURCE_MYSQL_PASSWORD='replace-me'
export V5NOTES_REDIS_HOST=127.0.0.1
export V5NOTES_REDIS_PASSWORD='replace-me'
export V5NOTES_JWT_SECRET='replace-with-a-long-random-string'

java -jar note-admin/target/v5notes2.jar --spring.profiles.active=prod
```

Under systemd, place those variables in `/etc/v5notes2.env`:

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

2. Build the admin console and serve `dist/` with Nginx (production calls the API via `/prod-api`):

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

The trailing slash on `proxy_pass` strips `/prod-api` so the API receives paths such as `/auth/login`.

### 3. PostgreSQL

One switch selects both the SQL dialect and the Flyway directory. Create an empty database named `v5notes2`, then start the API:

```bash
export V5NOTES_DB_DIALECT=postgresql
export V5NOTES_DATASOURCE_POSTGRESQL_URL='jdbc:postgresql://127.0.0.1:5432/v5notes2'
export V5NOTES_DATASOURCE_POSTGRESQL_USERNAME=v5notes
export V5NOTES_DATASOURCE_POSTGRESQL_PASSWORD='replace-me'
```

Docker Compose ships with MySQL. For an external PostgreSQL server, point the API dialect and URL at that server and do not import MySQL scripts into PostgreSQL.

### 4. Public reader (`v5notes-publish`)

To enable single-note sharing and full-vault publishing in V5Notes Vault, build and host `v5notes-publish`:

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

Then enable sharing/publishing toggles and set the share domain in the admin console.

### 5. Desktop installers

Download prebuilt installers for macOS (Apple Silicon / Intel), Windows x64, and Linux (x64 / ARM64) from [GitHub Releases](https://github.com/zyw/v5notes/releases), or build locally with a Rust toolchain:

```bash
# Build V5Notes Vault
cd v5notes-clients/v5notes-vault-client
npm install
npm run tauri build

# Build V5Notes Cloud
cd v5notes-clients/v5notes-client2
npm install
npm run tauri build
```

Installers appear under each app's `src-tauri/target/release/bundle/`. In-app updates read `vault-latest.json` (Vault) and `latest.json` (Cloud) from GitHub Releases. If your server's client id, sign-in RSA public key, or official server URL differs from the repository defaults, set these before building:

```bash
export VITE_OFFICIAL_SERVER='official server API URL'
export VITE_CLIENT_ID='the client id stored in sys_client'
export VITE_API_PUBLIC_KEY='the public key paired with the server api-decrypt key'
```

### First launch

1. **Try Vault offline**: Open V5Notes Vault and click **New Vault** or **Open Folder**—no account or network required.
2. **Connect to a self-hosted server**:
   - Open the admin console (Docker default [http://localhost:8988](http://localhost:8988)). The seeded administrator is `admin` / `admin123` (captcha required). Change the password immediately.
   - Create a user with type **Client User** (`cli_user`).
   - In **V5Notes Vault**, go to **Global Settings → Account**, switch to **Custom Server**, enter your API URL (e.g., `http://192.168.1.10:8080`), sign in, and enable sync under any vault's **Vault Settings → Sync**.
   - In **V5Notes Cloud**, enter the API URL and sign in with that `cli_user` account.

## Extend it

Each directory moves independently:

| Goal | Start here |
| --- | --- |
| Vault sync, replicas, quotas, sharing & publishing APIs | `v5notes2/note-modules/note-vault-sync` |
| Cloud notes, folders, trash, or revisions | `v5notes2/note-modules/note-notes` |
| Sign-in, captcha, access/refresh tokens, OAuth | `xin.v5ai.web` inside `v5notes2/note-admin` |
| Users, roles, menus, dictionaries | `v5notes2/note-modules/note-system` |
| Local files and OSS/S3 presigned uploads | `v5notes2/note-modules/note-basics` |
| Admin pages and APIs | `v5notes-admin2/src/views` and `src/api` |
| Vault client UI and extension host | `v5notes-clients/v5notes-vault-client/src` and `src-tauri` |
| Cloud client UI | `v5notes-clients/v5notes-client2/src` |
| Public reader pages and themes | `v5notes-clients/v5notes-publish/src` |
| Schema migrations | `v5notes2/note-admin/src/main/resources/db/migration` |

**Building Vault plugins and themes**

V5Notes Vault ships a global plugin and theme runtime with workspace scaffolding tools:

- Plugin API types: [`v5notes-clients/packages/vault-plugin-api`](v5notes-clients/packages/vault-plugin-api/)
- Plugin scaffold: [`v5notes-clients/packages/create-vault-plugin`](v5notes-clients/packages/create-vault-plugin/)
- Theme scaffold: [`v5notes-clients/packages/create-vault-theme`](v5notes-clients/packages/create-vault-theme/)
- Official example plugin (Mind Map): [`v5notes-clients/plugins/v5-mindmap`](v5notes-clients/plugins/v5-mindmap/)

See the [Secondary Development Guide](v5notes-docs/dev/secondary-dev.md), [Vault Plugin & Theme Development Guide](v5notes-docs/dev/vault-plugin.md), and module READMEs: [v5notes2/README.md](v5notes2/README.md), [v5notes-admin2/README.md](v5notes-admin2/README.md), [v5notes-vault-client/README.md](v5notes-clients/v5notes-vault-client/README.md), [v5notes-client2/README.md](v5notes-clients/v5notes-client2/README.md), and [v5notes-publish/README.md](v5notes-clients/v5notes-publish/README.md).

## Configuration

Unset variables fall back to the active profile file. Set passwords and secrets explicitly in production.

| Variable | Purpose |
| --- | --- |
| `V5NOTES_SERVER_PORT` | API port, default `8080` |
| `V5NOTES_DB_DIALECT` | `mysql` or `postgresql` |
| `V5NOTES_DATASOURCE_MYSQL_URL` | MySQL JDBC URL |
| `V5NOTES_DATASOURCE_MYSQL_USERNAME` / `PASSWORD` | MySQL account |
| `V5NOTES_DATASOURCE_POSTGRESQL_URL` | PostgreSQL JDBC URL |
| `V5NOTES_DATASOURCE_POSTGRESQL_USERNAME` / `PASSWORD` | PostgreSQL account |
| `V5NOTES_REDIS_HOST` / `PORT` / `PASSWORD` | Redis |
| `V5NOTES_JWT_SECRET` | JWT signing secret |
| `V5NOTES_API_DECRYPT_PUBLIC_KEY` / `PRIVATE_KEY` | API encryption key pair, matched by front ends |
| `VITE_OFFICIAL_SERVER` | Official server API URL baked into the Vault client |
| `VITE_CLIENT_ID` | Client id matching `sys_client` on the server |
| `VITE_API_PUBLIC_KEY` | Public key the client uses to encrypt sign-in |

Docker Compose reads `v5notes2/docker/.env` (see [env.example](v5notes2/docker/env.example)).

<details>
<summary>Mail, SMS, and third-party sign-in</summary>

| Variable | Purpose |
| --- | --- |
| `V5NOTES_MAIL_ENABLED` / `DRY_RUN` / `HOST` / `PORT` / `FROM` / `USER` / `PASSWORD` | SMTP mail & verification sign-up |
| `V5NOTES_SMS_ALIBABA_*` | Alibaba Cloud SMS |
| `V5NOTES_SMS_TENCENT_*` | Tencent Cloud SMS |
| `V5NOTES_JUSTAUTH_ADDRESS` / `CLIENT_ADDRESS` | Admin / client OAuth callback base URLs |
| `V5NOTES_GITEE_CLIENT_ID` / `CLIENT_SECRET` | Gitee sign-in |
| `V5NOTES_GITHUB_CLIENT_ID` / `CLIENT_SECRET` | GitHub sign-in |

Field encryption can also use `V5NOTES_MYBATIS_ENCRYPTOR_PASSWORD`, `PUBLIC_KEY`, and `PRIVATE_KEY`.

</details>

## FAQ

**The API is up, and the database has no tables.**  
Check that Flyway ran in the API log and that `V5NOTES_DB_DIALECT` matches your database. Existing databases are baselined automatically; see [v5notes2/README.md](v5notes2/README.md) if you are upgrading a legacy schema.

**The admin UI loads, and every request fails.**  
Development uses `/dev-api`; production builds use `/prod-api`. Nginx must proxy that prefix to the API and strip it with a trailing slash on `proxy_pass`.

**The desktop app cannot sign in or reach my self-hosted server.**  
Verify that `{API_URL}/client/ping` is reachable (do not enter admin port `8988` instead of API port `8080`), the user type is `cli_user`, `clientid` matches the server, and the sign-in public key matches `api-decrypt`.

**Share links or published sites return 404.**  
Make sure `v5notes-publish` is deployed with SPA fallback to `index.html`, `/public/v1/` is proxied to the API, and sharing/publishing toggles are enabled in the admin console.

**Sync reports a quota limit.**  
Open the admin console and raise the user's cloud vault count, total storage, or single-file size limit under **Vault Management → Quotas**.

**The database password in Docker changed, and the API still cannot connect.**  
Once MySQL initializes its data directory, changing `MYSQL_ROOT_PASSWORD` alone does not rotate the live password. Keep the root and datasource passwords aligned in `.env`, or reinitialize from an empty data directory.

## Before you go public

- Change the seeded `admin` password and give MySQL and Redis their own strong passwords.
- Set `V5NOTES_JWT_SECRET`, generate a new API encryption key pair, and rebuild the admin console and desktop clients to match.
- Keep `docker/.env`, production configs, and private keys out of the repository.
- Expose only the admin console, API, and public reader (over HTTPS). Keep MySQL `3306` and Redis `6379` on the private network.
- Back up the database directory and `uploadfile`. If using OSS/S3 direct uploads and CDN, verify bucket CORS and CDN domain settings.

## Documentation

Full guides are in [`v5notes-docs`](v5notes-docs/README.md):

- **User Guides**: [V5Notes Vault](v5notes-docs/guide/vault-client.md) · [V5Notes Cloud](v5notes-docs/guide/cloud-client.md) · [Admin Console](v5notes-docs/guide/admin.md)
- **Deployment**: [Server Deployment](v5notes-docs/deploy/server.md) · [Client Installation](v5notes-docs/deploy/client.md)
- **Development**: [Secondary Development](v5notes-docs/dev/secondary-dev.md) · [Vault Plugins & Themes](v5notes-docs/dev/vault-plugin.md)
- **Releases**: [v3.0.0 Release Notes](docs/releases/v3.0.0.en.md)

## Roadmap

Mind maps (`v5-mindmap`) and the built-in AI assistant / MCP server shipped in `v3.0.0`. Upcoming directions include (please [Star](https://github.com/zyw/v5notes) the repo and vote or comment in [Issues](https://github.com/zyw/v5notes/issues) to help prioritize):

1. **End-to-end encrypted sync & backup** — Encrypt note bodies and attachments on the client before uploading to the cloud. Design reference: [docs/vault-encryption-backup-e2e-design.md](docs/vault-encryption-backup-e2e-design.md).
2. **Cross-vault AI Q&A & semantic search** — Expand the built-in AI assistant and MCP foundation with cross-note retrieval (RAG) and knowledge organization.
3. **Mobile companion apps** — Lightweight mobile sync, reading, and quick capture for phones and tablets.

## Repository

- GitHub: https://github.com/zyw/v5notes
- Gitee: https://gitee.com/zyw/v5notes

The repository root is released under the [Apache License 2.0](LICENSE). The API and the admin console carry their own `LICENSE` files (MIT).
