# UniversalCloudBackend — 通用云后台服务平台

**UniversalCloudBackend** 是一套从零构建、零月费运行目标（0 日元/月）、高安全标准、面向多 Web 应用的通用云后台服务平台。实现**一个账号、多个应用、两阶段邮箱验证、30 天可信设备、独立 Session 与远程强制退出、统一数据库、跨设备同步、跨应用授权共享**。

## 核心特性

- **多应用统一管理**：支持英语学习（TOEIC/CET-4/词汇/语法）、云计算学习（AWS/OCI/K8s/Docker/Terraform/Linux）、AI/数学、个人笔记与项目管理工具等任意 Web 应用接入。
- **零费用云架构**：Firebase Spark（东京区 `asia-northeast1`）+ Cloudflare Workers Free + GitHub Pages + 受 HMAC 保护的 Google Apps Script `MailApp`；内置免费额度安全熔断，配额不足时安全报错停止而非自动计费。
- **严格两阶段登录安全**：
  - 第一阶段：Firebase Authentication 密码认证（支持非邮箱 User ID 安全映射）。
  - 第二阶段：CSPRNG 6 位数字验证码发送至服务端预绑定 Hotmail 邮箱（5 分钟有效、单次原子消费、最多错 5 次锁定、60 秒重发间隔、仅存 HMAC 摘要、绝不记入日志）。
- **30 天可信设备与单设备远程退出**：服务端签发 256-bit 随机高强度 HttpOnly Cookie 凭证；后台可一键强制指定设备退出，立即撤销该设备 Session 与信任状态且不影响其他设备。
- **默认拒绝的 Firestore Security Rules**：所有受保护 Collection 禁止客户端直接读写，杜绝绕过二阶段验证与服务端 Session 检查。
- **跨应用知识体系（GlobalItemId）**：支持 `LOCAL`（默认）、`GROUP`、`GLOBAL` 三种共享范围，多义词按词义独立管理，禁止仅凭标题自动合并。
- **通用 SDK（`UniversalBackendSDK`）**：输出 ESM / CJS / TypeScript 类型定义 / 浏览器 IIFE 产物，内置 IndexedDB 缓存、离线队列、增量同步、乐观锁、请求去重与退出自动清理缓存。

## 目录结构

```text
UniversalCloudBackend/
├── apps/
│   ├── admin-web/       # Vue 3 + Element Plus 后台管理系统（11 个完整模块，中/日/英，深浅色）
│   ├── auth-web/        # 统一登录中心（两阶段登录 + PKCE SSO）
│   └── demo-web/        # 三大实战演示网站（英语单词、云计算知识、通用 JSON 数据）
├── packages/
│   ├── sdk/             # UniversalBackendSDK (ESM + CJS + IIFE + .d.ts)
│   ├── shared-types/    # 统一领域类型与 GlobalItemId 规范
│   ├── auth-core/       # 纯 Web Crypto 加密/HMAC/JWT/PKCE/Google OAuth2 RS256 断言
│   ├── validation/      # Zod 全接口输入与 Redirect URI 白名单校验
│   └── ui-components/   # 共享 UI 工具（Asia/Tokyo 时区转换、主题切换）
├── services/
│   ├── api/             # Hono 统一 REST API (/api/v1，兼容 Cloudflare Workers 与 Node.js)
│   ├── mail-provider/   # 可插拔邮件接口（Apps Script HMAC / Brevo / Local Mock）
│   └── apps-script/     # Google Apps Script MailApp 受保护中继代码 (Code.gs)
├── firebase/            # firestore.rules (默认全拒绝), firestore.indexes.json, firebase.json
├── examples/            # 原生单文件 HTML / Vue / 英语 / 云计算接入示例
├── scripts/             # bootstrap-admin, seed, backup, restore, security-scan
├── docs/                # 完整中文安装部署手册、SDK 接入文档、安全设计、OpenAPI 3.1
└── tests/               # unit, integration, security (含 Firestore Rules), e2e (Playwright)
```

## 本地快速启动（零费用 / 无需信用卡）

```bash
# 1. 安装依赖
pnpm install

# 2. 构建所有包
pnpm build

# 3. 启动本地后台 API（默认内存/Emulator 模式，自动初始化测试管理员与 3 个 Demo 应用）
pnpm dev:api

# 4. 分别启动前端（新终端）
pnpm dev:admin   # http://127.0.0.1:5173
pnpm dev:auth    # http://127.0.0.1:5174
pnpm dev:demo    # http://127.0.0.1:5175
```

> 本地测试默认管理员：`admin` / `AdminPass!2026Secure`（验证码写入本地 Mock 收件箱，可通过 `GET http://127.0.0.1:8787/api/v1/_dev/mock-inbox` 查看；**生产环境严格禁止 Mock 邮件服务**）。

## 运行自动化测试

```bash
pnpm typecheck          # TypeScript 全仓类型检查
pnpm lint               # ESLint 检查
pnpm test:unit          # 单元测试
pnpm test:integration   # API 集成与安全场景测试（覆盖全部 28 项验收用例）
pnpm scan:secrets       # 源码与前端构建产物密钥泄漏扫描
pnpm test:e2e           # Playwright 端到端浏览器测试
```

## 文档导航

- [完整中文安装与零费用云端部署手册（22 步全流程）](docs/setup/chinese-setup-and-deployment-guide.md)
- [通用 SDK 接入教程（Vue / React / 原生 HTML / 已有网站添加隐藏恢复）](docs/integration/sdk-integration-guide.md)
- [系统总体架构与数据库设计](docs/architecture/overview.md)
- [安全架构设计与威胁防护说明](docs/security/security-design.md)
- [免费额度优化与配额熔断指南](docs/deployment/free-tier-quota-guide.md)
- [OpenAPI 3.1 接口规范](docs/api/openapi.yaml)

## Deployment status

See [deployment report](docs/DEPLOYMENT_REPORT.md), [SDK integration](docs/INTEGRATION.md), and [website integration prompt](docs/WEBSITE_INTEGRATION_PROMPT.md).
