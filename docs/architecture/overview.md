# 系统总体架构与 Firestore 数据库设计

## 1. 总体架构

```text
[GitHub Pages 静态业务网站]       [独立管理后台 admin-web]       [统一登录中心 auth-web]
 (英语 / AWS / K8s / 笔记 / Demo)          (Vue 3 + EP)                (PKCE SSO + 2FA)
               \                              |                              /
                \----------> [ UniversalBackendSDK (ESM / IIFE) ] <---------/
                                              |
                                 HTTPS + Bearer/HttpOnly Cookie + CSRF
                                              v
                  [ UniversalCloudBackend API (Cloudflare Workers Free / Hono) ]
                    ├── 身份认证与密码验证 ──> Firebase Authentication REST API
                    ├── 两阶段邮箱验证码   ──> EmailProvider ──> Google Apps Script (HMAC 签名) ──> Hotmail
                    ├── 30天可信设备/Session ──> 服务端验证 + 单设备强制撤销
                    ├── 多应用 RBAC 与数据隔离
                    ├── 免费额度安全熔断 (QuotaGuard)
                    └── 数据库访问 (RS256 Service Account OAuth2)
                                              |
                                              v
                     [ Google Cloud Firestore (Spark 免费版 · asia-northeast1 东京) ]
                       * firestore.rules 默认拒绝全部客户端直连 (allow read, write: if false)
```

## 2. Cloudflare Workers 与 Firebase 兼容性验证说明

Cloudflare Workers Free 使用 V8 Isolate（无完整 Node.js gRPC 原生扩展），因此传统 `firebase-admin` SDK 的 gRPC 客户端容易在 Workers 环境中失效。本项目在 `@ucb/auth-core` 与 `services/api/src/store/firestore-rest-store.ts` 中实现了**纯 Web Crypto API + 标准 Fetch** 的官方 REST 接入方案：

1. 使用 `crypto.subtle`（RSASSA-PKCS1-v1_5 + SHA-256）签发 Google OAuth 2.0 Service Account JWT Assertion；
2. 向 `https://oauth2.googleapis.com/token` 换取短期 Access Token 并缓存在内存中；
3. 直接调用 Google Cloud Firestore REST API v1 及 Firebase Identity Toolkit REST API；
4. 在本地开发与测试时，自动识别 `FIRESTORE_EMULATOR_HOST` 与 `FIREBASE_AUTH_EMULATOR_HOST` 无缝连接 Firebase Emulator Suite。

## 3. Firestore Collection 结构与索引

| 路径 | 用途 | 读写权限 |
|---|---|---|
| `users/{uid}` | 用户档案、非邮箱 `userId` 映射、预绑定 `verifiedEmail`、角色与允许应用列表 | 仅可信服务端 |
| `users/{uid}/appData/{appId}/collections/{collectionId}/records/{recordId}` | 用户在各应用下的通用文本/JSON 及学习记录 | 仅可信服务端 |
| `users/{uid}/learningProgress/{globalItemId}` | 经确认的跨应用共享学习进度（`LOCAL`/`GROUP`/`GLOBAL`） | 仅可信服务端 |
| `users/{uid}/devices/{deviceId}` | 浏览器实例级可信设备（仅存 HMAC 摘要与 30 天截止时间） | 仅可信服务端 |
| `users/{uid}/sessions/{sessionId}` | 独立于 Firebase 的服务端 Session 状态与撤销记录 | 仅可信服务端 |
| `applications/{appId}` | 已注册应用元数据、Origin 白名单、SSO Redirect URI 白名单与状态 | 仅可信服务端 |
| `appGroups/{groupId}` | 应用分组与跨应用进度共享授权 | 仅可信服务端 |
| `loginChallenges/{challengeId}` | 两阶段登录 OTP Challenge（仅存 HMAC 摘要，5 分钟过期） | 仅可信服务端 |
| `ssoCodes/{codeHash}` | 一次性 PKCE 授权码（60 秒过期，单次消费） | 仅可信服务端 |
| `auditLogs/{logId}` | 脱敏安全与操作审计日志 | 仅可信服务端 |
| `systemSettings/global` | 全局安全策略、默认时区 `Asia/Tokyo` 与免费配额熔断上限 | 仅可信服务端 |
| `quotaUsage/{dateUtc}` | 每日应用侧配额估算记录 | 仅可信服务端 |

## 4. 免费清理机制

为避免开启可能产生计费依赖的 Firestore TTL 策略，系统提供免费的 `POST /api/v1/admin/maintenance/cleanup` 接口（管理员可在后台「系统设置」一键触发，或通过 Cloudflare Workers 免费 Cron Trigger 每日定时调用），清理已过期验证码、标记过期 Session 并按保留天数裁剪旧审计日志。
