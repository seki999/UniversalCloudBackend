# 免费额度优化与零费用配额熔断指南

## 1. 目标免费技术栈配额概览（以各厂商当前官方免费条款为准）

| 服务组件 | 免费套餐 | 典型官方免费额度参考 | 本平台保护策略 |
|---|---|---|---|
| **Firebase Firestore (Spark)** | 免费（不绑卡） | 约 50,000 读取/日、20,000 写入/日、20,000 删除/日、1 GiB 存储 | `QuotaGuard` 默认在 80%（40,000 读 / 16,000 写）熔断报错 |
| **Firebase Authentication (Spark)** | 免费 | 电子邮件/密码认证免费额度充足 | 仅用于个人与受控用户，关闭公开注册 |
| **Cloudflare Workers Free** | 免费 | 100,000 请求/日 | 默认在 80,000 请求/日熔断报错 |
| **Google Apps Script MailApp** | 免费 Gmail | 约 100 封邮件/日 | 脚本检查 `MailApp.getRemainingDailyQuota()` + 后端默认 80 封/日熔断 |
| **GitHub Pages / Actions** | 免费（公开仓库） | 静态托管免费 | 承载管理后台、登录中心、Demo 与业务网站 |

> **重要提示**：管理后台中展示的额度消耗为**应用侧实时估算值**，用于触发安全熔断停止请求；官方实际配额统计请始终以 Firebase Console 与 Cloudflare Dashboard 为准。

## 2. 已落地的读/写优化措施

1. **Cursor 分页**：所有列表查询强制 `limit <= 100` 与游标分页，杜绝打开画面即全表扫描。
2. **静态资源留在业务站点**：词库、课程、音视频与图片保存在静态站，Firestore 仅存轻量状态与笔记。
3. **增量同步（`updatedAfter`）+ IndexedDB 本地缓存**：SDK 仅拉取上次同步后的增量记录，离线时优雅降级读取本地缓存并暂存变更队列。
4. **请求合并与去重**：同一时刻并发的相同 GET 请求在 SDK 层自动合并为 1 次网络调用。
5. **活动时间节流写入**：`session.lastActiveAt` 与 `device.lastActiveAt` 最多每 60 秒写回 1 次，`app.lastAccessAt` 最多每 5 分钟写回 1 次，大幅降低 Firestore 写入次数。
6. **有限指数退避重试**：仅对 5xx 瞬时异常最多重试 2 次，对 4xx 与 `429 QUOTA_EXCEEDED` 立即停止，杜绝无限循环请求。
7. **批量更新接口**：`POST /api/v1/apps/:appId/progress/batch` 一次请求支持最多 100 条状态变更。
