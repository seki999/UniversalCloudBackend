# UniversalCloudBackend 测试与验收报告

- **验收日期**：2026-12-10（Asia/Tokyo）
- **平台版本**：`1.0.0`
- **验收环境**：本地开发环境（Node.js v24.20.0 / pnpm 9.15.9 / OpenJDK 17 / Firebase Firestore Emulator v1.19.8 / Playwright Chromium）

> **如实声明（禁止伪造云端部署结果）**：由于当前环境尚未提供真实的 Firebase Project ID、Google Service Account 私钥、Cloudflare 账号令牌与管理员真实 Hotmail 地址，本次验收**全部在本地环境与真实 Firebase Firestore Emulator 上完成**，邮件发送使用显式隔离的本地 `MockEmailProvider` 进行自动化验证。**未宣称真实云端邮件已发出或线上 Cloudflare/Firebase 已部署**；真实云端部署需用户按文末清单及 [中文安装与部署手册](setup/chinese-setup-and-deployment-guide.md) 亲自执行。

---

## 1. 构建与静态检查结果

| 检查项 | 命令 | 结果 |
|---|---|---|
| 依赖安装与 Lockfile 锁定 | `pnpm install` (`pnpm-lock.yaml`) | **通过** (11 workspace projects) |
| 全仓 TypeScript / Vue 类型检查 | `pnpm typecheck` (`tsc` + `vue-tsc`) | **通过** (10/10 packages, 0 errors) |
| 全仓 ESLint 检查 | `pnpm lint` | **通过** (0 errors) |
| 全量构建（含 SDK ESM/CJS/IIFE/DTS 与 3 个前端） | `pnpm build` | **通过** (10/10 packages) |
| 源码与前端构建产物密钥泄漏扫描 | `pnpm scan:secrets` | **通过** (0 findings) |

---

## 2. 全部 28 项安全与功能自动化测试结果

| 编号 | 测试场景 | 验证方式 | 结果 |
|---|---|---|---|
| 1 | 正确密码登录进入 Stage 2 OTP 流程 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 2 | 错误密码登录返回统一 401 防枚举错误 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 3 | 未完成二次验证无法访问数据库或管理员接口 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 4 | 邮件验证码正确验证（含网站名/时间/浏览器/OS/5分钟提示/安全警告；不存明文不写日志） | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 5 | 验证码 5 分钟后（+301s）失效 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 6 | 验证码不可重复使用（单次原子消费） | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 7 | 验证码错误达到 5 次后锁定拒绝验证 (`423 OTP_LOCKED`) | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 8 | 已验证浏览器 30 天内凭 HttpOnly Cookie 免除二次验证 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 9 | 可信设备超过 30 天后强制重新邮箱验证 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 10 | 管理员强制指定设备退出 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 11 | 已撤销 Session 立即被 API 拒绝 (`401 SESSION_REVOKED`) | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 12 | 撤销设备 A 不影响其他有效设备 B | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 13 | 不同应用数据默认严格隔离 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 14 | 不同用户数据严格隔离 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 15 | 普通用户无法执行管理员操作（忽略伪造 Header/Role） | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 16 | 隐藏内容后正常学习视图不再显示（且独立于 `MASTERED` / `favorite`） | Integration + Playwright E2E | **PASS** |
| 17 | 已隐藏内容可完整恢复显示 | Integration + Playwright E2E | **PASS** |
| 18 | 两台设备学习状态通过统一后端同步 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 19 | 英语学习网站与云计算学习网站共用同一账号与后台 | Integration + Playwright E2E | **PASS** |
| 20 | 跨应用共享严格遵循 `LOCAL` / `GROUP` / `GLOBAL` 授权范围与 `GlobalItemId` | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 21 | JSON/CSV 导入导出数据完整且排除密码/Token/密钥 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 22 | 网络中断后 SDK 离线队列暂存并在恢复后自动同步 + 退出清空敏感缓存 | `tests/unit/sdk.test.ts` | **PASS** |
| 23 | 免费额度耗尽时安全熔断停止 (`429 QUOTA_EXCEEDED`) | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 24 | 5 并发 OTP 提交仅 1 次成功，无法绕过单次使用控制 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 25 | 禁用应用后受保护请求返回 `403 APP_DISABLED` | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 26 | 前端构建产物与源码不含任何私密凭证 | `tests/security/secret-scan.test.ts` | **PASS** |
| 27 | 未注册 SSO 重定向地址被拒绝 (`400 INVALID_REDIRECT_URI`)；合法 PKCE 流程通过 | `tests/integration/platform-security-and-features.test.ts` | **PASS** |
| 28 | 直接访问 Firestore（匿名与已通过 Stage 1 Firebase Auth）均被 Security Rules 拒绝 | `tests/security/firestore-rules.test.ts` (真实 Firestore Emulator) | **PASS** |

### 额外真实运行验证

- **Firestore REST API v1 实时 Emulator 集成测试**（`tests/integration/firestore-emulator.test.ts`）：**PASS** — 验证 Cloudflare Workers 兼容的纯 Fetch + REST 适配层可真实持久化用户、应用、Session 与学习记录。
- **Playwright Chromium 端到端浏览器测试**（`tests/e2e/platform.spec.ts`）：**PASS (2/2)** — 真实驱动浏览器完成 Demo Web 两阶段登录、`volcano` 掌握/隐藏/恢复、通用 JSON 记录创建，以及 Admin Web 两阶段登录、总览/应用管理/设备管理页面验证。

---

## 3. 真实云端部署前需用户执行的步骤清单

在将系统上线至真实免费云端环境前，请按 [docs/setup/chinese-setup-and-deployment-guide.md](setup/chinese-setup-and-deployment-guide.md) 依次完成：

1. 创建 Firebase Project（**保持 Spark 免费套餐，不绑卡**），并在 **`asia-northeast1`（东京）** 创建 Firestore 数据库；
2. 启用 Firebase Authentication 的 Email/Password，并添加您的 GitHub Pages / Workers 域名到 Authorized domains；
3. 运行 `firebase deploy --only firestore:rules,firestore:indexes` 部署默认全拒绝安全规则与索引；
4. 在 Google Apps Script 部署 `services/apps-script/Code.gs`，配置脚本属性 `UCB_SHARED_SECRET` 与 `UCB_ALLOWED_RECIPIENTS`（您的真实 Hotmail 地址）；
5. 下载 Firebase Service Account JSON（切勿提交 Git），生成 4 组 64 位随机 HMAC/Signing Secrets，通过 `wrangler secret put` 写入 Cloudflare Workers Free；
6. 运行 `pnpm bootstrap-admin` 初始化首个管理员账号，随后删除本地明文初始密码；
7. 部署 Cloudflare Workers API（`npx wrangler deploy --config services/api/wrangler.toml`），配置 GitHub Pages 仓库变量并运行部署流水线。
