# UniversalCloudBackend 接入指南

当前版本为 `@ucb/sdk@1.0.0`。正式 API、登录中心、管理后台和 SDK 发布地址待上线后填写。源码工作区可用 `pnpm --filter @ucb/sdk build` 构建 SDK，浏览器输出位于 `packages/sdk/dist/universal-backend-sdk.global.js`。

## 注册应用和授权

管理员在应用管理中创建独立的 `appId`，登记网站的 HTTPS Origin 与真实登录回调 URL，按最小权限配置成员及业务数据操作。多个仓库共用同一个 GitHub Pages Origin 时须分别配置 `appId` 和完整回调路径。应用先使用 `LOCAL` 作为学习数据范围，跨应用共享需要额外授权。

## Vue 和原生 HTML

Vue 从 `@ucb/sdk` 导入 `UniversalBackendSDK`，用配置中的 `appId`、`apiBaseUrl`、`authCenterUrl` 创建单实例并调用 `initialize()`。原生 HTML 引入固定版本的 SDK 文件后，用 `new window.UniversalBackendSDK(config)` 创建实例。页面可订阅 `onAuthStateChanged`，在 `onSessionRevoked` 中清除视图并返回登录。

统一登录调用 `startSsoLogin(redirectUri)`，回调页将返回的 `code`、`state` 及原始回调地址传给 `completeSsoCallback`，随后从地址栏移除授权参数。直接登录调用 `login({ identifier, password })`，收到 `OTP_REQUIRED` 后调用 `sendVerificationCode(challengeId)` 和 `verifyEmailCode({ challengeId, code, trustDevice })`。退出调用 `logout()`。

| 用途 | SDK 调用 |
| --- | --- |
| 隐藏和恢复 | `hideItem({ itemId })`、`restoreItem({ itemId })` |
| 掌握、进度和笔记 | `markMastered({ itemId })`、`saveLearningProgress({ itemId, progress, note })` |
| 保存文本或 JSON | `createRecord(collectionId, payload)`，字段参照 OpenAPI 与通用记录类型 |
| 跨设备同步 | 同一账号及同一 `appId` 登录后重新读取云端记录，可调用 `sync()` 处理本地队列，再调用查询接口更新页面 |

英语网站可使用稳定标识 `english:word:volcano` 保存隐藏、收藏和掌握状态。云计算网站可使用 `cloud:aws:network:direct-connect` 或 `cloud:k8s:workload:deployment` 保存技术笔记和实验进度。接入示例见 `examples/english-learning/integration.ts`、`examples/cloud-learning/integration.ts`、`examples/vue/ExampleWidget.vue` 和 `examples/vanilla-html/index.html`。
