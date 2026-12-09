# UniversalBackendSDK 中文接入教程

`UniversalBackendSDK` 是 UniversalCloudBackend 提供的通用前端 SDK，兼容 **Vue 3、React、Angular、原生 JavaScript、TypeScript、单文件 HTML 与 Vite 项目**。所有正式接入请固定使用明确版本号（例如 GitHub Release 发布的 `sdk-v1.0.0`）。

## 1. 引入方式

### 方式 A：单文件 HTML / GitHub Pages 静态网站（零构建工具）

从 GitHub Release 下载固定版本 `universal-backend-sdk.global.js` 放入站点 `assets/` 目录：

```html
<script src="./assets/universal-backend-sdk-v1.0.0.global.js"></script>
<script>
  const backend = new window.UniversalBackendSDK({
    appId: "aws-learning",
    apiBaseUrl: "https://your-worker.your-subdomain.workers.dev",
    locale: "zh-CN"
  });
</script>
```

### 方式 B：Vite / Vue / React / TypeScript 项目

```ts
import { UniversalBackendSDK } from "@ucb/sdk";

export const backend = new UniversalBackendSDK({
  appId: "aws-learning",
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL,
  authCenterUrl: "https://your-username.github.io/UniversalCloudBackend/auth",
  locale: "zh-CN",
});

await backend.initialize();
```

## 2. 两阶段登录流程

```ts
// 第一阶段：密码校验（若当前浏览器在 30 天可信期内将直接返回 AUTHENTICATED）
const stage1 = await backend.login({
  identifier: "admin",
  password: userInputPassword,
});

if (stage1.status === "OTP_REQUIRED" && stage1.challengeId) {
  // 第二阶段 A：向服务端预绑定的 Hotmail 发送 6 位验证码
  await backend.sendVerificationCode(stage1.challengeId);

  // 第二阶段 B：用户输入验证码，并可选择信任本浏览器 30 天
  await backend.verifyEmailCode({
    challengeId: stage1.challengeId,
    code: userInput6DigitCode,
    trustDevice: true,
  });
}
```

## 3. 为已有学习网站添加「隐藏 / 恢复 / 掌握」功能（无侵入接入）

原始词库、课程文本、图片、音频仍保留在您的静态网站中；Firestore 仅保存轻量的学习状态、隐藏标记、收藏、笔记与 GlobalItemId：

```ts
// 页面加载时拉取增量进度（带 IndexedDB 本地缓存，避免重复全量读库）
const { items, sharedItems } = await backend.getLearningProgress({ limit: 100 });
const hiddenSet = new Set([
  ...items.filter((i) => i.hidden).map((i) => i.itemId),
  ...sharedItems.filter((s) => s.hidden).map((s) => s.globalItemId),
]);

// 渲染学习列表时过滤隐藏项（注意：公开 GitHub Pages 隐藏仅用于个人学习过滤，非访问控制）
const visibleList = staticCatalog.filter((item) => !hiddenSet.has(item.globalItemId));

// 隐藏（完全可恢复，不删除原始静态词库）
await backend.hideItem({
  itemId: "cloud:aws:network:direct-connect",
  itemType: "KNOWLEDGE",
  title: "AWS Direct Connect",
  scope: "LOCAL", // 可选 LOCAL | GROUP | GLOBAL
});

// 恢复显示
await backend.restoreItem({
  itemId: "cloud:aws:network:direct-connect",
});

// 标记已掌握（独立于 hidden 与 favorite）
await backend.markMastered({
  itemId: "cloud:k8s:workload:deployment",
  itemType: "KNOWLEDGE",
});

// 收藏（独立于 status 与 hidden）
await backend.setFavorite({
  itemId: "en:word:volcano:noun:volcano",
  itemType: "WORD",
  favorite: true,
});
```

## 4. 监听 Session 撤销与离线同步

```ts
// 当管理员在后台强制退出本设备时，SDK 会自动清空本地敏感缓存并触发此回调
backend.onSessionRevoked((reason) => {
  alert(`当前会话已失效：${reason}，请重新验证登录`);
  window.location.href = "/login";
});

// 网络恢复时 SDK 自动刷新离线队列并拉取增量更新，也可手动触发：
await backend.sync();
```
