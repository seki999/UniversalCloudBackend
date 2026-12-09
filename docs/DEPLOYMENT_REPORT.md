# UniversalCloudBackend 审查与部署报告

日期为 2026-12-10（东京）。结论为部分修复和本地验证完成。正式环境尚未部署，完整上线验收待完成。

## 审查与修复

- Firebase Auth 密码响应中的 UID 必须与业务账号的 UID 一致。生产和预发布拒绝 Emulator 地址、内存数据库和显式关闭安全 Cookie。
- Firestore 中的 OTP 挑战更新和 SSO 单次兑换改用文档版本前置条件，冲突时重新读取。OTP 在发送前记录摘要及冷却时间。邮件发送失败时保留冷却，以抑制立即重试导致的重复投递。
- Apps Script 邮件中继保留 HMAC 和收件人白名单，加入锁、持久化请求签名和收件人冷却。真实 Google Apps Script 运行结果尚待验证。
- CI 增加完整 Firestore Emulator 测试和 Playwright，依赖审计失败会使 CI 失败。GitHub Pages 工作流改为手动触发，发布工作流增加前置检查。
- Firestore 客户端规则默认拒绝全部读写。管理站、登录中心和 Demo 已有 SDK/API 调用路径。实际云端持久化、导入导出、跨设备同步及全部业务功能仍需逐项验收。

## 本地测试

| 项目 | 实测结果 |
| --- | --- |
| 运行环境 | Node.js 24.20.0、pnpm 9.15.9、OpenJDK 17、工作区 Firebase CLI 13.35.1。Wrangler、clasp 和 gh 不可用 |
| 类型和构建 | 工作区类型检查及全量构建通过，后续 Firestore 改动重新通过 API 构建和类型检查 |
| ESLint | 基线 0 错误、9 条测试警告 |
| 测试 | 16 通过、3 跳过。包括内存业务集成及模拟 Firestore 条件写入冲突测试 |
| Firestore Emulator 和 Rules | Emulator Hub 超时，直接运行 Java JAR 时本机回环连接被系统拒绝。3 项相关测试未执行 |
| Playwright E2E | WebServer 未通过就绪检查，未获得测试结果。Node 回环探测返回 EACCES |
| Secret Scan | 项目扫描通过，0 项发现。仓库初始没有可扫描的提交历史 |
| Dependency Audit | npm registry DNS 解析失败，未取得审计结果 |

## 正式环境、GitHub 和验收

| 项目 | 状态 |
| --- | --- |
| Firebase Project ID、套餐 | 已通过 Firebase 控制台创建 universal-cloud-backend，确认 Spark 免费套餐。CLI 项目查询受 DNS 限制 |
| Firestore 区域 | 已创建东京 asia-northeast1 默认数据库，生产默认拒绝规则生效。项目规则及索引尚未发布 |
| Firebase Hosting、管理后台、登录中心 | 未部署，尚无 URL |
| Backend API | 未部署，尚无 URL。Workers 真实运行兼容性待验证 |
| Apps Script、Hotmail OTP | 已创建 Apps Script 邮件中继项目，尚未发布脚本或发信。管理员账号及真实邮箱验收待完成 |
| GitHub | https://github.com/seki999/UniversalCloudBackend 已确认，现有公开仓库。工作区 .git 元数据只读 |
| SDK | 源码版本 1.0.0，已构建，尚无正式下载链接 |
| 正式安全及业务场景 | 全部待验收 |

## 上线前仍需处理

- Firebase Hosting 与 Workers 的默认域名分属不同站点。可信设备流程依赖 API 的 HttpOnly Cookie，须采用经过浏览器验证的同站架构或顶层登录流程。前端构建原有配置缺失时会回退到本地 API。
- 已配置 Workers 按来源 IP 的边缘限流，仍需实际部署验证。现有估算额度缺少全局跨请求计数。邮件中继的收件人冷却只覆盖邮件发送。
- 设备和 Session 使用 Firestore 批量条件写，刷新需要匹配旧刷新令牌摘要，并增加了并发撤销回归测试。真实 Firestore 验证及 Spark 额度复核待完成。
- 云端授权需要可访问外网和 OAuth 的环境，管理员 Hotmail 地址需要本人提供。等生产前置条件满足后，逐项记录用户指定的安全和业务验收结果。

Spark 的 Firestore 免费额度包括每日 50,000 次读取、20,000 次写入、20,000 次删除以及 1 GiB 存储。Workers Free 每日为 100,000 请求。普通 Google 账号的邮件额度以 Apps Script 配额页面及实际 MailApp 剩余额度为准。

- https://firebase.google.com/docs/firestore/quotas
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.google.com/apps-script/guides/services/quotas

接入方式见 [INTEGRATION.md](INTEGRATION.md) 和 [WEBSITE_INTEGRATION_PROMPT.md](WEBSITE_INTEGRATION_PROMPT.md)。


