# 安全架构设计与威胁防护说明

## 1. 纵深防御核心原则

1. **禁止绕过二阶段验证**：Firebase Auth 密码校验成功仅代表通过 Stage 1，在完成 Hotmail 邮箱 OTP 验证（或服务端校验通过的 30 天可信设备 HttpOnly Cookie）之前，系统绝不签发有效业务 Session。
2. **Firestore 默认全拒绝**：`firebase/firestore.rules` 对所有业务与安全 Collection 执行 `allow read, write: if false;`。即便攻击者窃取前端 Firebase Web Config 或 Stage 1 Firebase ID Token，也无法直接读写任何一条 Firestore 文档。
3. **不信任任何客户端声明**：角色（`role`）、管理员身份（`isAdmin`）、验证码接收邮箱、设备可信状态、当前时间全部由服务端决定与校验。
4. **应用级隔离与 Origin 非等价原则**：GitHub Pages 同一账号下多个站点共享同一 Origin（`https://<user>.github.io`），因此 Origin 白名单仅用于 CORS 保护，不能替代服务端 `appId` 状态检查与用户应用授权校验。

## 2. 威胁缓解对照表

| 威胁类型 | 本平台防护措施 |
|---|---|
| 验证码暴力破解 / 重放 / 并发复用 | 6 位 CSPRNG 拒绝采样随机数；5 分钟服务端时间过期；最多错 5 次锁定；60 秒重发冷却；每 IP 与每用户限速；`runChallengeTransaction` 原子单次消费；新码签发立即作废旧码。 |
| 验证码与凭证明文泄漏 | 数据库仅存 `HMAC-SHA256(secret, challengeId+uid+deviceId+code)` 摘要；审计日志强制 `redactSensitiveData` 脱敏；绝不在日志或响应中输出验证码。 |
| 邮件中继滥用 | Apps Script 接口强制校验 `HMAC-SHA256` 签名、120 秒时间窗口、服务端 `UCB_ALLOWED_RECIPIENTS` 白名单；客户端无法指定收件人。 |
| 可信设备伪造 | 拒绝使用指纹/IP/UA/localStorage 作为凭证；使用 256-bit CSPRNG 令牌，服务端仅存 HMAC 摘要，Cookie 启用 `HttpOnly` + `Secure` + `SameSite`，强制上限 30 天。 |
| 单设备远程退出失效 | 独立服务端 `sessions` 表，每次 API 请求校验 `status === 'ACTIVE'` 与 `revokedAt === null`；强制退出指定设备时仅撤销该设备 Session 与信任摘要，不滥用 Firebase 用户级 `revokeRefreshTokens(uid)` 影响其他设备。 |
| 开放重定向与 SSO Token 泄漏 | SSO 强制校验注册应用的精确 `redirectUri` 白名单 + `state` 防 CSRF + `PKCE (S256)`；URL Query 仅传递 60 秒一次性 `code` 与 `state`，绝不传递长期 Token、密码或验证码。 |
| 越权与用户枚举 | 非管理员调用 `/api/v1/admin/*` 直接返回 403 并写入 SECURITY 审计日志；登录与忘记密码对不存在用户返回统一提示与均等耗时响应。 |
| 公开站点隐私边界 | 明确区分「GitHub Pages 公开静态站点的隐藏过滤」与「访问控制」：需要保密的原始资料绝不可发布到公开 GitHub 仓库。 |
| 密钥误提交 | `.gitignore` 屏蔽 `.env` 与私钥文件；CI 与 `pnpm scan:secrets` 自动扫描源码与 `dist/` 前端构建产物。 |
