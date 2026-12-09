# UniversalCloudBackend 完整中文安装、配置与零费用部署手册

本手册严格遵循**每月 0 日元运行费用**原则，不绑定信用卡、不自动升级 Firebase Blaze 套餐，涵盖从零创建 Firebase 项目到上线生产环境的全部 22 个步骤。

---

## 步骤 1：使用 Google 账号创建 Firebase Project

1. 访问 [Firebase Console](https://console.firebase.google.com/) 并使用您的 Google 账号登录。
2. 点击 **Add project（添加项目）**，输入项目名称（例如 `universal-cloud-backend`）。
3. 可关闭 Google Analytics 以保持精简，点击 **Create project** 完成创建。
4. 记录 **Project ID**（后续填入 `FIREBASE_PROJECT_ID`）。

## 步骤 2：确认选择 Spark 免费套餐（绝不升级 Blaze）

1. 在左侧菜单左下角查看套餐标识，确认显示为 **Spark Plan（免费）**。
2. **不要**点击 Upgrade，**不要**绑定信用卡。
3. 本系统无需 Cloud Functions（Blaze 才支持），所有服务端 API 运行在免费的 **Cloudflare Workers Free** 上。

## 步骤 3 & 4：创建 Firestore 数据库并选择东京区域（asia-northeast1）

1. 在 Firebase Console 左侧点击 **Build → Firestore Database → Create database**。
2. **Location（区域）**：选择 **`asia-northeast1`（Tokyo / 东京）**（确认界面标注支持 Spark 免费套餐）。
3. **Security rules**：先选择 **Start in production mode（生产模式：默认全部拒绝）**，点击 **Create**。

## 步骤 5：配置 Firebase Authentication

1. 左侧点击 **Build → Authentication → Get started**。
2. 在 **Sign-in method** 中启用 **Email/Password（电子邮件/密码）**。
3. 无需启用公开注册页面；本项目默认关闭公开注册，所有账号由管理员或引导脚本创建。
4. 在 **Project Settings → General** 中添加一个 Web App，复制其 `apiKey`（填入服务端 `FIREBASE_WEB_API_KEY`）。

## 步骤 6：配置允许的域名（Authorized domains）

1. 进入 **Authentication → Settings → Authorized domains**。
2. 确认包含 `localhost`，并添加您未来部署的域名：
   - `<your-username>.github.io`
   - `<your-worker>.<your-subdomain>.workers.dev`
   - 如有自定义域名，一并添加。

## 步骤 7：配置并部署 Firestore Security Rules 与索引

1. 本仓库 `firebase/firestore.rules` 默认拒绝所有客户端直接读写（`allow read, write: if false;`），强制所有业务数据经过受保护的后台 API。
2. 本地登录 Firebase CLI 后仅部署规则与索引（不会触发计费）：
   ```bash
   pnpm exec firebase login
   pnpm exec firebase deploy --config firebase/firebase.json --only firestore:rules,firestore:indexes --project YOUR_FIREBASE_PROJECT_ID
   ```

## 步骤 8 & 9 & 10：创建 Google Apps Script、配置 MailApp 与 Hotmail 接收地址

1. 访问 [Google Apps Script](https://script.google.com/)，点击 **新建项目**，命名为 `UCB-MailApp-Relay`。
2. 将本仓库 `services/apps-script/Code.gs` 完整复制粘贴到默认 `Code.gs` 中。
3. 点击左侧 **项目设置（齿轮图标）→ 脚本属性（Script Properties）**，添加以下属性：
   - `UCB_SHARED_SECRET`：使用 `openssl rand -hex 32` 生成的 64 位随机密钥（必须与后端 `APPS_SCRIPT_SHARED_SECRET` 一致）。
   - `UCB_ALLOWED_RECIPIENTS`：填写您预先绑定的真实 **Hotmail 邮箱地址**（例如 `yourname@hotmail.com`，多个邮箱用英文逗号分隔）。只有白名单中的地址允许接收验证码，彻底杜绝邮件中继滥用。
   - `UCB_MIN_QUOTA_RESERVE`：`5`（保留每日配额安全缓冲）。
4. 点击右上角 **部署 → 新建部署**：
   - 类型选择 **Web 应用**；
   - 执行身份：**我（Me）**；
   - 谁可以访问：**任何人（Anyone）**（接口已由服务端 HMAC-SHA256 签名 + 120 秒时间窗口 + 收件人白名单三重保护，无签名请求直接拒绝）。
5. 首次部署时按提示授权 MailApp 权限，复制生成的 **Web 应用 URL**（以 `/exec` 结尾），记为 `APPS_SCRIPT_WEBHOOK_URL`。

## 步骤 11：配置服务端 Secrets（绝不提交到 GitHub）

1. 在 Firebase Console → **Project Settings → Service Accounts** 点击 **Generate new private key** 下载 JSON 文件（**绝不可提交到 Git**）。
2. 提取其中的 `client_email` 与 `private_key`。
3. 生成 4 组独立 64 位随机密钥（`openssl rand -hex 32`）：
   - `OTP_HMAC_SECRET`
   - `SESSION_SIGNING_SECRET`
   - `DEVICE_TOKEN_HMAC_SECRET`
   - `SSO_CODE_HMAC_SECRET`
4. 使用 Cloudflare Wrangler 写入加密 Secret（见步骤 13）。

## 步骤 12：创建第一个管理员账号

在本地配置好 `.env`（可先复制 `.env.example` 为 `.env` 并填入真实 `FIREBASE_PROJECT_ID`、`GOOGLE_SERVICE_ACCOUNT_*`、`ADMIN_EMAIL`（您的 Hotmail）与强密码 `ADMIN_INITIAL_PASSWORD`），运行：

```bash
pnpm bootstrap-admin
```

完成后立即从本地 `.env` 中删除 `ADMIN_INITIAL_PASSWORD`。

## 步骤 13：部署免费后台 API（Cloudflare Workers Free）

1. 注册免费 [Cloudflare](https://dash.cloudflare.com/) 账号（无需信用卡，每天 100,000 次免费请求）。
2. 登录并配置加密 Secrets：
   ```bash
   npx wrangler login
   cd services/api
   npx wrangler secret put FIREBASE_PROJECT_ID
   npx wrangler secret put FIREBASE_WEB_API_KEY
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_EMAIL
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
   npx wrangler secret put OTP_HMAC_SECRET
   npx wrangler secret put SESSION_SIGNING_SECRET
   npx wrangler secret put DEVICE_TOKEN_HMAC_SECRET
   npx wrangler secret put SSO_CODE_HMAC_SECRET
   npx wrangler secret put APPS_SCRIPT_WEBHOOK_URL
   npx wrangler secret put APPS_SCRIPT_SHARED_SECRET
   npx wrangler secret put ALLOWED_CORS_ORIGINS
   ```
3. 部署 Worker：
   ```bash
   npx wrangler deploy --config services/api/wrangler.toml
   ```
4. 访问 `https://<your-worker>.workers.dev/health` 验证返回 `status: "OK"`。

## 步骤 14：部署 GitHub Pages（管理后台 / 登录中心 / Demo / SDK）

1. 在您的 GitHub Repository 中进入 **Settings → Pages**，将 Source 设为 **GitHub Actions**。
2. 在 **Settings → Secrets and variables → Actions → Variables** 中配置公开构建变量：
   - `VITE_API_BASE_URL`：`https://<your-worker>.workers.dev`
   - `VITE_AUTH_WEB_URL`：`https://<your-username>.github.io/UniversalCloudBackend/auth`
   - `VITE_ADMIN_WEB_URL`：`https://<your-username>.github.io/UniversalCloudBackend/admin`
   - `VITE_DEMO_WEB_URL`：`https://<your-username>.github.io/UniversalCloudBackend/demo`
3. 推送到 `main` 分支或手动触发 `.github/workflows/deploy-pages.yml`。
4. 对于 API 与 Firebase Rules 的生产部署，请在 **Settings → Environments** 创建 `production` 环境并开启 **Required reviewers（人工批准）**。

## 步骤 15：注册第一个应用

1. 使用管理员账号通过两阶段 Hotmail 验证码登录管理后台（`/admin/`）。
2. 进入左侧 **应用管理 → 新建**，填写：
   - `appId`（如 `aws-learning`）
   - `allowedOrigins`（如 `https://<your-username>.github.io`）
   - `redirectUris`（如 `https://<your-username>.github.io/aws-learning/callback`）
3. 保存后点击该应用行的 **SDK** 按钮，即可复制自动生成的接入代码。

## 步骤 16 & 17：接入 SDK 并为已有网站添加隐藏/恢复功能

详见 [中文 SDK 接入教程](../integration/sdk-integration-guide.md)，支持单文件 HTML、Vue、React、Angular 与任意 GitHub Pages 静态网站，只需约 20 行代码即可接入两阶段登录、隐藏、恢复、收藏与跨设备同步。

## 步骤 18 & 19：管理可信设备与强制指定设备退出

1. 进入管理后台 **设备管理**，可查看所有浏览器实例的设备名称、浏览器、操作系统、最近 IP、最后活动时间与 30 天可信截止时间。
2. 若怀疑某台设备风险或不再使用，点击对应行的 **强制退出**：
   - 服务端立即撤销该设备对应的全部 Session；
   - 立即清除该设备的 30 天信任令牌摘要；
   - 其他已验证设备不受影响；
   - 被退出的设备下次请求 API 会立即收到 `401 SESSION_REVOKED`，SDK 自动清空本地敏感缓存并跳转登录，重新登录必须经过 Hotmail 邮箱验证码验证。

## 步骤 20：备份与恢复数据库（免费手动方案）

- **Web 后台导出**：进入 **数据备份**，选择 JSON（含 SHA-256 校验和与 Schema 版本）或 CSV 下载到本地保管。业务备份严禁包含密码、OTP 密钥、Token 或服务账号私钥。
- **恢复与预览**：粘贴或导入 JSON 文件，先点击 **1. 导入前预览与校验** 确认重复/冲突数，选择 `SKIP` / `KEEP_NEWER` / `OVERWRITE` 后执行正式恢复。
- **命令行备份/恢复**：支持 `pnpm backup` 与 `pnpm restore backups/ucb-backup-YYYY-MM-DD.json`。

## 步骤 21：检查 Firebase 与 Cloudflare 免费额度

1. **应用内实时估算**：在管理后台 **控制台总览** 查看当日估算的 Firestore 读写、邮件与 API 请求进度条（默认设为免费上限的 80% 自动熔断）。
2. **官方权威配额**（必须定期核对）：
   - Firebase Console → **Usage and billing**（确认始终停留在 Spark 免费计划）
   - Cloudflare Dashboard → **Workers & Pages → Metrics**（每日 100,000 次免费请求）
   - Google Apps Script：免费个人 Gmail 账号 `MailApp` 通常为每日 100 封上限（脚本内自动通过 `MailApp.getRemainingDailyQuota()` 检查）。

## 步骤 22：常见问题排查

| 问题现象 | 排查方向与解决方法 |
|---|---|
| 密码正确但收不到 Hotmail 验证码 | 1) 检查垃圾邮件箱（Junk）；2) 确认 Apps Script 属性 `UCB_ALLOWED_RECIPIENTS` 包含该 Hotmail 地址；3) 检查 `APPS_SCRIPT_SHARED_SECRET` 与 `UCB_SHARED_SECRET` 是否完全一致；4) 查看审计日志确认是否触发 60 秒冷却或每日配额上限。 |
| 跨域 Cookie / 可信设备未生效 | 跨站部署（GitHub Pages 调 Cloudflare Workers）时，服务端必须配置 `COOKIE_SECURE=true` 与 `COOKIE_SAME_SITE=None`，且 `ALLOWED_CORS_ORIGINS` 精确包含前端 Origin（不能使用 `*`）。部分浏览器阻止第三方 Cookie 时，建议使用统一登录中心顶层跳转（PKCE SSO）。 |
| API 返回 `403 APP_DISABLED` | 在后台「应用管理」确认目标应用状态为 `ACTIVE`。 |
| API 返回 `429 QUOTA_EXCEEDED` | 触发零费用安全熔断，请检查后台「系统设置」配额阈值或等待 UTC 零点配额重置。 |
| 本地 Emulator 启动失败 | 确认本机已安装 Java 17+（`java -version`），且 8080 / 9099 端口未被占用。 |
