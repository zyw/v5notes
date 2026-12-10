# v5notes-client2

新桌面客户端，在线读写现有后端 Markdown 笔记。首次运行输入服务器地址、用户名和密码。环境变量见 `.env.development` / `.env.production`：`VITE_CLIENT_ID`（oauth 客户端）、`VITE_API_PUBLIC_KEY`（登录 RSA 公钥）、`VITE_OFFICIAL_SERVER`（官方服务器）。登录 token 仅保存在当前窗口内存，服务器地址保存在本机浏览器存储中。

```sh
npm install
npm run dev
npm test
npm run build
npm run tauri dev
```

首期显式保存：按钮或 Ctrl/Cmd+S；切换笔记及桌面关闭时有保存、放弃、取消三项选择。服务端仍无版本校验，多个客户端并发编辑可能互相覆盖。浏览器标签关闭使用浏览器原生的未保存提示。

在独立 `v5md` 仓库执行 `npm run build` 后，开发时可设置 `V5MD_LOCAL_ROOT=/绝对路径/v5md npm run dev`（或 `npm run build`）验证编辑器的 `/` 菜单、块操作柄和排序。未设置时使用来自 npm 的锁定版本 `@v5md/vue@0.0.8`。升级编辑器能力时需先发布对应的 npm 包版本，不得在此应用的 `v-model` 外层拼接 Markdown 实现块操作。


## 刷新令牌
登录返回的 `refresh_token` 会持久化到本机存储；访问令牌过期（服务端返回 401）时，客户端会自动调用 `/auth/refresh` 续期并重放原请求，失败才提示重新登录。令牌仅保存在本机，不保存密码。

## 双产品关系与边界
- **Cloud 定位**：本客户端为纯云端笔记客户端，继续使用 `/client/notes*` 服务端目录树模型，与本地优先的 `v5notes-vault-client`（`/vault/v1*`）分属两套独立数据空间。
- **账号与额度区分**：同一账号可同时登录 Cloud 与 Vault 客户端，但两边数据默认不自动互通或合并；个人信息与设置中展示的套餐及存储额度仅统计 Cloud 云端目录树笔记，不包含 Vault 同步额度。
- **插件边界**：本客户端首期不引入 `v5notes-vault-client` 的第三方插件宿主。
