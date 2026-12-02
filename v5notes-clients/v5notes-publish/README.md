# V5Notes Publish（公开阅读端）

用于渲染 V5Notes Vault 单篇分享链接（`/s/{token}`）与官方发布站点（`/p/{slug}/...`），对接 `v5notes2` 后端 `/public/v1/**` 接口。

## 本地开发

```bash
pnpm install
pnpm dev
```

默认运行在 `http://127.0.0.1:5177`，并通过 Vite proxy 将 `/public/v1` 代理至 `http://127.0.0.1:8080`。如需直连其他后端域名，可设置 `VITE_API_BASE`。

## 构建与测试

```bash
pnpm test
pnpm build
```

## 生产 Nginx 配置示例

```nginx
server {
    listen 80;
    server_name notes.v5ai.xin;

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
