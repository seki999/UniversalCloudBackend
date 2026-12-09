import { DEFAULT_APP_PERMISSIONS, type ApplicationRecord, type AppGroupRecord, type UniversalRecord } from "@ucb/shared-types";
import type { AppRuntimeDeps } from "./middleware/security.js";
import { LocalMemoryAuthAdapter } from "./auth/firebase-auth-adapter.js";

export interface LocalSeedCredentials {
  adminUserId: string;
  adminEmail: string;
  adminVerifiedEmail: string;
  adminPassword: string;
  demoUserId: string;
  demoUserEmail: string;
  demoUserVerifiedEmail: string;
  demoUserPassword: string;
}

export const DEFAULT_LOCAL_CREDENTIALS: LocalSeedCredentials = {
  adminUserId: process.env.ADMIN_USER_ID || "admin",
  adminEmail: process.env.ADMIN_EMAIL || "admin@universalcloud.local",
  adminVerifiedEmail: process.env.ADMIN_EMAIL || "admin-otp@hotmail.example",
  adminPassword: process.env.ADMIN_INITIAL_PASSWORD || "AdminPass!2026Secure",
  demoUserId: "learner01",
  demoUserEmail: "learner01@universalcloud.local",
  demoUserVerifiedEmail: "learner01-otp@hotmail.example",
  demoUserPassword: "LearnerPass!2026Secure",
};

/**
 * Seed local development / emulator / demo environment with:
 * - Admin & standard learner accounts
 * - Core system apps (admin-web, auth-web) + 3 isolated Demo apps
 * - Cross-app AppGroups (english-group, cloud-group)
 * - Demo sample data (separated cleanly from production via isDemo=true & demo-* appIds)
 */
export async function seedLocalEnvironment(
  deps: AppRuntimeDeps,
  creds: LocalSeedCredentials = DEFAULT_LOCAL_CREDENTIALS
): Promise<{ adminUid: string; learnerUid: string }> {
  const nowIso = deps.now().toISOString();

  // 1. Ensure Admin User
  let admin = await deps.store.getUserByUserId(creds.adminUserId);
  if (!admin) {
    let uid: string;
    if (deps.authAdapter instanceof LocalMemoryAuthAdapter) {
      uid = "uid_admin_001";
      await deps.authAdapter.seedUserWithUid({
        uid,
        email: creds.adminEmail,
        password: creds.adminPassword,
      });
    } else {
      const created = await deps.authAdapter
        .createUser({
          email: creds.adminEmail,
          password: creds.adminPassword,
          displayName: "Platform Administrator",
        })
        .catch(async () => {
          const verified = await deps.authAdapter.verifyPassword(
            creds.adminEmail,
            creds.adminPassword
          );
          if (!verified.valid || !verified.uid) throw new Error("Failed to seed admin in Auth Emulator");
          return { uid: verified.uid };
        });
      uid = created.uid;
    }

    admin = {
      uid,
      userId: creds.adminUserId,
      email: creds.adminEmail.toLowerCase(),
      verifiedEmail: creds.adminVerifiedEmail.toLowerCase(),
      displayName: "系统管理员 (Admin)",
      role: "ADMIN",
      status: "ACTIVE",
      allowedAppIds: ["*"],
      locale: "zh-CN",
      timezone: "Asia/Tokyo",
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: null,
      passwordChangedAt: null,
    };
    await deps.store.saveUser(admin);
  }

  // 2. Ensure Normal Learner User (non-admin)
  let learner = await deps.store.getUserByUserId(creds.demoUserId);
  if (!learner) {
    let uid: string;
    if (deps.authAdapter instanceof LocalMemoryAuthAdapter) {
      uid = "uid_learner_001";
      await deps.authAdapter.seedUserWithUid({
        uid,
        email: creds.demoUserEmail,
        password: creds.demoUserPassword,
      });
    } else {
      const created = await deps.authAdapter
        .createUser({
          email: creds.demoUserEmail,
          password: creds.demoUserPassword,
          displayName: "Demo Learner",
        })
        .catch(async () => {
          const verified = await deps.authAdapter.verifyPassword(
            creds.demoUserEmail,
            creds.demoUserPassword
          );
          if (!verified.valid || !verified.uid) throw new Error("Failed to seed learner");
          return { uid: verified.uid };
        });
      uid = created.uid;
    }

    learner = {
      uid,
      userId: creds.demoUserId,
      email: creds.demoUserEmail.toLowerCase(),
      verifiedEmail: creds.demoUserVerifiedEmail.toLowerCase(),
      displayName: "普通学习用户",
      role: "USER",
      status: "ACTIVE",
      allowedAppIds: [
        "auth-web",
        "demo-english-learning",
        "demo-cloud-learning",
        "demo-generic-data",
        "demo-cet4-english",
      ],
      locale: "zh-CN",
      timezone: "Asia/Tokyo",
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: null,
      passwordChangedAt: null,
    };
    await deps.store.saveUser(learner);
  }

  // 3. Register core & demo applications
  const defaultOrigins = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:5175",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:5175",
  ];

  const apps: ApplicationRecord[] = [
    {
      appId: "admin-web",
      appName: "UniversalCloudBackend 管理后台",
      description: "统一多应用云后台管理控制台",
      category: "system",
      repositoryUrl: "https://github.com/your-username/UniversalCloudBackend",
      websiteUrl: "http://localhost:5173",
      allowedOrigins: defaultOrigins,
      redirectUris: ["http://localhost:5173/callback", "http://127.0.0.1:5173/callback"],
      status: "ACTIVE",
      icon: "Monitor",
      themeColor: "#1D4ED8",
      schemaVersion: 1,
      groupIds: [],
      featureFlags: { darkMode: true, backupExport: true },
      permissions: [...DEFAULT_APP_PERMISSIONS],
      isDemo: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastAccessAt: null,
    },
    {
      appId: "auth-web",
      appName: "统一登录中心 (SSO Center)",
      description: "基于 PKCE 与两阶段邮箱验证的统一身份认证中心",
      category: "system",
      repositoryUrl: "https://github.com/your-username/UniversalCloudBackend",
      websiteUrl: "http://localhost:5174",
      allowedOrigins: defaultOrigins,
      redirectUris: ["http://localhost:5174/callback", "http://127.0.0.1:5174/callback"],
      status: "ACTIVE",
      icon: "Lock",
      themeColor: "#0F766E",
      schemaVersion: 1,
      groupIds: [],
      featureFlags: { ssoPkce: true, trustedDevices: true },
      permissions: [...DEFAULT_APP_PERMISSIONS],
      isDemo: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastAccessAt: null,
    },
    {
      appId: "demo-english-learning",
      appName: "Demo 1: 英语单词学习 (TOEIC / 词汇)",
      description: "演示英语词汇学习、隐藏/恢复、收藏、掌握与跨应用词义同步",
      category: "english",
      repositoryUrl: "https://github.com/your-username/UniversalCloudBackend",
      websiteUrl: "http://localhost:5175/#/english",
      allowedOrigins: defaultOrigins,
      redirectUris: ["http://localhost:5175/callback", "http://127.0.0.1:5175/callback"],
      status: "ACTIVE",
      icon: "Reading",
      themeColor: "#2563EB",
      schemaVersion: 1,
      groupIds: ["grp-english"],
      featureFlags: { offlineCache: true, crossAppSharing: true },
      permissions: [...DEFAULT_APP_PERMISSIONS],
      isDemo: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastAccessAt: null,
    },
    {
      appId: "demo-cet4-english",
      appName: "Demo 1B: 大学英语四级 (共享演示)",
      description: "与英语单词学习同属 grp-english 应用组，用于验证 GROUP 范围进度共享",
      category: "english",
      repositoryUrl: "https://github.com/your-username/UniversalCloudBackend",
      websiteUrl: "http://localhost:5175/#/english",
      allowedOrigins: defaultOrigins,
      redirectUris: ["http://localhost:5175/callback", "http://127.0.0.1:5175/callback"],
      status: "ACTIVE",
      icon: "Reading",
      themeColor: "#7C3AED",
      schemaVersion: 1,
      groupIds: ["grp-english"],
      featureFlags: { crossAppSharing: true },
      permissions: [...DEFAULT_APP_PERMISSIONS],
      isDemo: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastAccessAt: null,
    },
    {
      appId: "demo-cloud-learning",
      appName: "Demo 2: 云计算与 DevOps 学习",
      description: "AWS、OCI、Kubernetes、Terraform 知识点学习与进度同步演示",
      category: "cloud",
      repositoryUrl: "https://github.com/your-username/UniversalCloudBackend",
      websiteUrl: "http://localhost:5175/#/cloud",
      allowedOrigins: defaultOrigins,
      redirectUris: ["http://localhost:5175/callback", "http://127.0.0.1:5175/callback"],
      status: "ACTIVE",
      icon: "Cloudy",
      themeColor: "#0891B2",
      schemaVersion: 1,
      groupIds: ["grp-cloud"],
      featureFlags: { offlineCache: true, crossAppSharing: true },
      permissions: [...DEFAULT_APP_PERMISSIONS],
      isDemo: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastAccessAt: null,
    },
    {
      appId: "demo-generic-data",
      appName: "Demo 3: 通用文本与 JSON 数据管理",
      description: "支持任意笔记、命令、代码片段、JSON 数据的 CRUD、筛选与导出",
      category: "productivity",
      repositoryUrl: "https://github.com/your-username/UniversalCloudBackend",
      websiteUrl: "http://localhost:5175/#/generic",
      allowedOrigins: defaultOrigins,
      redirectUris: ["http://localhost:5175/callback", "http://127.0.0.1:5175/callback"],
      status: "ACTIVE",
      icon: "Document",
      themeColor: "#059669",
      schemaVersion: 1,
      groupIds: [],
      featureFlags: { jsonEditor: true, csvExport: true },
      permissions: [...DEFAULT_APP_PERMISSIONS],
      isDemo: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastAccessAt: null,
    },
  ];

  for (const app of apps) {
    const existing = await deps.store.getApplication(app.appId);
    if (!existing) {
      await deps.store.saveApplication(app);
    }
  }

  // 4. Register App Groups
  const groups: AppGroupRecord[] = [
    {
      groupId: "grp-english",
      name: "英语学习应用组",
      description: "TOEIC / CET-4 / 词汇学习应用组，支持经确认的 GlobalItemId 共享",
      appIds: ["demo-english-learning", "demo-cet4-english"],
      allowCrossAppProgressSharing: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      groupId: "grp-cloud",
      name: "云计算与运维应用组",
      description: "AWS / OCI / K8s / Terraform 学习应用组",
      appIds: ["demo-cloud-learning"],
      allowCrossAppProgressSharing: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  for (const g of groups) {
    const existing = await deps.store.getAppGroup(g.groupId);
    if (!existing) {
      await deps.store.saveAppGroup(g);
    }
  }

  // 5. Seed demo sample records for Admin (clearly separated in demo-* apps)
  const existingDemoRecs = await deps.store.queryRecords({
    userId: admin.uid,
    appId: "demo-generic-data",
    limit: 5,
  });
  if (existingDemoRecs.items.length === 0) {
    const samples: UniversalRecord[] = [
      {
        recordId: "rec_demo_k8s_cmd",
        appId: "demo-generic-data",
        userId: admin.uid,
        collectionId: "snippets",
        itemId: "cmd:k8s:get-pods",
        globalItemId: "cloud:k8s:workload:deployment",
        itemType: "COMMAND",
        title: "查看集群所有命名空间 Pod 状态",
        content: {
          command: "kubectl get pods -A -o wide",
          env: "production",
          safeReadOnly: true,
        },
        language: "zh-CN",
        category: "kubernetes",
        tags: ["k8s", "cli", "troubleshooting"],
        metadata: { difficulty: "beginner" },
        status: "LEARNING",
        hidden: false,
        favorite: true,
        progress: 60,
        masteryLevel: 3,
        reviewCount: 2,
        correctRate: 100,
        note: "排错第一步常用命令",
        scope: "LOCAL",
        groupId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastReviewedAt: nowIso,
        nextReviewAt: null,
        schemaVersion: 1,
        version: 1,
      },
      {
        recordId: "rec_demo_note_arch",
        appId: "demo-generic-data",
        userId: admin.uid,
        collectionId: "snippets",
        itemId: "note:zero-cost:architecture",
        globalItemId: null,
        itemType: "NOTE",
        title: "零费用云架构核心原则",
        content: "使用 Firebase Spark + Cloudflare Workers Free + GitHub Pages + Apps Script MailApp，强制开启配额熔断保护。",
        language: "zh-CN",
        category: "architecture",
        tags: ["finops", "firebase", "cloudflare"],
        metadata: { targetCostJpy: 0 },
        status: "MASTERED",
        hidden: false,
        favorite: true,
        progress: 100,
        masteryLevel: 5,
        reviewCount: 4,
        correctRate: 100,
        note: "绝不自动升级 Blaze 套餐",
        scope: "LOCAL",
        groupId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastReviewedAt: nowIso,
        nextReviewAt: null,
        schemaVersion: 1,
        version: 1,
      },
    ];
    for (const s of samples) {
      await deps.store.saveRecord(s);
    }
  }

  return { adminUid: admin.uid, learnerUid: learner.uid };
}
