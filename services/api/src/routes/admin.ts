import { Hono } from "hono";
import { sha256Hex } from "@ucb/auth-core";
import type {
  AdminStatistics,
  AppGroupRecord,
  ApplicationRecord,
  BackupEnvelope,
  ImportPreviewResult,
  SharedLearningProgressRecord,
  SystemSettingsRecord,
  UniversalRecord,
  UserAppSettingsRecord,
  UserRecord,
} from "@ucb/shared-types";
import {
  createUserSchema,
  exportRequestSchema,
  importRequestSchema,
  paginationQuerySchema,
  updateSystemSettingsSchema,
  updateUserSchema,
} from "@ucb/validation";
import { AppError, okResponse } from "../errors.js";
import {
  recordAudit,
  requireAdmin,
  requireAuth,
  toPublicDevice,
  toPublicSession,
  toPublicUser,
  type AppEnv,
} from "../middleware/security.js";

function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function recordsToCsv(records: UniversalRecord[]): string {
  const headers = [
    "recordId",
    "appId",
    "userId",
    "collectionId",
    "itemId",
    "globalItemId",
    "itemType",
    "title",
    "category",
    "tags",
    "status",
    "hidden",
    "favorite",
    "progress",
    "masteryLevel",
    "reviewCount",
    "correctRate",
    "scope",
    "note",
    "updatedAt",
  ];
  const rows = records.map((r) =>
    [
      r.recordId,
      r.appId,
      r.userId,
      r.collectionId,
      r.itemId,
      r.globalItemId ?? "",
      r.itemType,
      r.title,
      r.category,
      r.tags.join("|"),
      r.status,
      r.hidden,
      r.favorite,
      r.progress,
      r.masteryLevel,
      r.reviewCount,
      r.correctRate ?? "",
      r.scope,
      r.note,
      r.updatedAt,
    ]
      .map(csvEscape)
      .join(",")
  );
  return [headers.join(","), ...rows].join("\n");
}

export function createAdminRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  // All admin endpoints strictly require MFA-verified session AND server-verified ADMIN role
  router.use("*", requireAuth, requireAdmin);

  // --- Users ---
  router.get("/users", async (c) => {
    const deps = c.get("deps");
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 50)));
    const cursor = c.req.query("cursor");
    deps.quota.consumeReads(1);
    const page = await deps.store.listUsers(limit, cursor);
    return c.json(
      okResponse(
        { ...page, items: page.items.map(toPublicUser) },
        c.get("requestId"),
        deps.now().toISOString()
      )
    );
  });

  router.post("/users", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid user payload", parsed.error.flatten());
    }

    const existingById = await deps.store.getUserByUserId(parsed.data.userId);
    if (existingById) {
      throw new AppError(409, "CONFLICT", `User ID '${parsed.data.userId}' already exists`);
    }
    const existingByEmail = await deps.store.getUserByEmail(parsed.data.email);
    if (existingByEmail) {
      throw new AppError(409, "CONFLICT", `Email '${parsed.data.email}' already exists`);
    }

    // Create auth identity strictly inside Firebase Auth (never store plaintext password!)
    const { uid } = await deps.authAdapter.createUser({
      email: parsed.data.email,
      password: parsed.data.password,
      displayName: parsed.data.displayName,
    });

    const user: UserRecord = {
      uid,
      userId: parsed.data.userId,
      email: parsed.data.email.toLowerCase(),
      verifiedEmail: parsed.data.verifiedEmail.toLowerCase(),
      displayName: parsed.data.displayName,
      role: parsed.data.role,
      status: "ACTIVE",
      allowedAppIds: parsed.data.allowedAppIds,
      locale: parsed.data.locale,
      timezone: parsed.data.timezone,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: null,
      passwordChangedAt: null,
    };

    deps.quota.consumeWrites(1);
    await deps.store.saveUser(user);

    await recordAudit(c, {
      eventType: "USER_CREATED",
      severity: "SECURITY",
      userId: auth.user.uid,
      sessionId: auth.session.sessionId,
      message: `Admin created user '${user.userId}' (role=${user.role})`,
      details: { targetUid: user.uid, role: user.role },
    });

    return c.json(okResponse({ user: toPublicUser(user) }, c.get("requestId"), nowIso), 201);
  });

  router.patch("/users/:uid", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const targetUid = c.req.param("uid");

    const user = await deps.store.getUserByUid(targetUid);
    if (!user) {
      throw new AppError(404, "NOT_FOUND", "User not found");
    }

    const body = await c.req.json().catch(() => null);
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid user update payload", parsed.error.flatten());
    }

    const updated: UserRecord = {
      ...user,
      ...parsed.data,
      verifiedEmail: parsed.data.verifiedEmail
        ? parsed.data.verifiedEmail.toLowerCase()
        : user.verifiedEmail,
      updatedAt: nowIso,
    };

    deps.quota.consumeWrites(1);
    await deps.store.saveUser(updated);

    // If user was disabled/locked, immediately revoke all active sessions
    if (parsed.data.status && parsed.data.status !== "ACTIVE") {
      const sessions = await deps.store.listSessionsByUser(targetUid);
      for (const s of sessions) {
        if (s.status === "ACTIVE") {
          s.status = "REVOKED";
          s.revokedAt = nowIso;
          await deps.store.saveSession(s);
        }
      }
    }

    await recordAudit(c, {
      eventType: "USER_UPDATED",
      severity: "SECURITY",
      userId: auth.user.uid,
      sessionId: auth.session.sessionId,
      message: `Admin updated user '${updated.userId}' (status=${updated.status}, role=${updated.role})`,
      details: { targetUid },
    });

    return c.json(okResponse({ user: toPublicUser(updated) }, c.get("requestId"), nowIso));
  });

  // --- Devices & Sessions ---
  router.get("/devices", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowDate = deps.now();
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 50)));
    const cursor = c.req.query("cursor");
    deps.quota.consumeReads(1);
    const page = await deps.store.listAllDevices(limit, cursor);
    return c.json(
      okResponse(
        {
          ...page,
          items: page.items.map((d) =>
            toPublicDevice(d, nowDate.getTime(), auth.session.deviceId)
          ),
        },
        c.get("requestId"),
        nowDate.toISOString()
      )
    );
  });

  router.post("/devices/:userId/:deviceId/revoke", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const userId = c.req.param("userId");
    const deviceId = c.req.param("deviceId");

    const device = await deps.store.getDevice(userId, deviceId);
    if (!device) {
      throw new AppError(404, "NOT_FOUND", "Device not found");
    }

    device.status = "REVOKED";
    device.tokenHash = null;
    device.trustedUntil = null;
    device.revokedAt = nowIso;
    deps.quota.consumeWrites(1);
    await deps.store.saveDevice(device);

    const sessions = await deps.store.listSessionsByUser(userId);
    let revokedSessions = 0;
    for (const s of sessions) {
      if (s.deviceId === deviceId && s.status === "ACTIVE") {
        s.status = "REVOKED";
        s.revokedAt = nowIso;
        deps.quota.consumeWrites(1);
        await deps.store.saveSession(s);
        revokedSessions++;
      }
    }

    await recordAudit(c, {
      eventType: "DEVICE_REVOKED",
      severity: "SECURITY",
      userId: auth.user.uid,
      deviceId,
      sessionId: auth.session.sessionId,
      message: `Admin force logged out device '${deviceId}' for user '${userId}'`,
      details: { targetUserId: userId, revokedSessions },
    });

    return c.json(
      okResponse({ userId, deviceId, revoked: true, revokedSessions }, c.get("requestId"), nowIso)
    );
  });

  router.get("/sessions", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowDate = deps.now();
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 50)));
    const cursor = c.req.query("cursor");
    deps.quota.consumeReads(1);
    const page = await deps.store.listAllSessions(limit, cursor);
    return c.json(
      okResponse(
        {
          ...page,
          items: page.items.map((s) =>
            toPublicSession(s, nowDate.getTime(), auth.session.sessionId)
          ),
        },
        c.get("requestId"),
        nowDate.toISOString()
      )
    );
  });

  router.post("/sessions/:sessionId/revoke", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const sessionId = c.req.param("sessionId");

    const session = await deps.store.getSession(sessionId);
    if (!session) {
      throw new AppError(404, "NOT_FOUND", "Session not found");
    }

    session.status = "REVOKED";
    session.revokedAt = nowIso;
    deps.quota.consumeWrites(1);
    await deps.store.saveSession(session);

    await recordAudit(c, {
      eventType: "SESSION_REVOKED",
      severity: "SECURITY",
      userId: auth.user.uid,
      deviceId: session.deviceId,
      sessionId,
      message: `Admin revoked session '${sessionId}'`,
    });

    return c.json(okResponse({ sessionId, revoked: true }, c.get("requestId"), nowIso));
  });

  // --- Cross-App Records, Learning & Hidden Content Management ---
  router.get("/records", async (c) => {
    const deps = c.get("deps");
    const parsed = paginationQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid query parameters", parsed.error.flatten());
    }

    deps.quota.consumeReads(1);
    const page = await deps.store.queryRecords({
      ...parsed.data,
      appId: c.req.query("appId") || undefined,
      userId: c.req.query("userId") || undefined,
      collectionId: c.req.query("collectionId") || undefined,
    });

    return c.json(okResponse(page, c.get("requestId"), deps.now().toISOString()));
  });

  // Centralized batch restore of hidden items (single, selected IDs, by app, or by category)
  router.post("/hidden/restore-batch", async (c) => {
    const deps = c.get("deps");
    const nowIso = deps.now().toISOString();
    const body = (await c.req.json().catch(() => ({}))) as {
      appId?: string;
      category?: string;
      userId?: string;
      recordIds?: string[];
    };

    const page = await deps.store.queryRecords({
      appId: body.appId,
      category: body.category,
      userId: body.userId,
      hidden: true,
      limit: 500,
    });

    const idSet = body.recordIds?.length ? new Set(body.recordIds) : null;
    let restoredCount = 0;
    for (const rec of page.items) {
      if (idSet && !idSet.has(rec.recordId)) continue;
      rec.hidden = false;
      rec.updatedAt = nowIso;
      rec.version += 1;
      deps.quota.consumeWrites(1);
      await deps.store.saveRecord(rec);
      restoredCount++;
    }

    return c.json(okResponse({ restoredCount }, c.get("requestId"), nowIso));
  });

  // --- App Groups (for GROUP-scoped cross-app learning progress sharing) ---
  router.get("/app-groups", async (c) => {
    const deps = c.get("deps");
    const groups = await deps.store.listAppGroups();
    return c.json(okResponse({ items: groups }, c.get("requestId"), deps.now().toISOString()));
  });

  router.post("/app-groups", async (c) => {
    const deps = c.get("deps");
    const nowIso = deps.now().toISOString();
    const body = (await c.req.json().catch(() => null)) as Partial<AppGroupRecord> | null;
    if (!body?.groupId || !body?.name || !Array.isArray(body.appIds)) {
      throw new AppError(400, "VALIDATION_ERROR", "groupId, name, and appIds are required");
    }

    const group: AppGroupRecord = {
      groupId: body.groupId,
      name: body.name,
      description: body.description || "",
      appIds: body.appIds,
      allowCrossAppProgressSharing: body.allowCrossAppProgressSharing !== false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    deps.quota.consumeWrites(1);
    await deps.store.saveAppGroup(group);

    // Sync groupIds onto member apps
    for (const appId of group.appIds) {
      const app = await deps.store.getApplication(appId);
      if (app && !app.groupIds.includes(group.groupId)) {
        app.groupIds = [...app.groupIds, group.groupId];
        app.updatedAt = nowIso;
        await deps.store.saveApplication(app);
      }
    }

    return c.json(okResponse({ group }, c.get("requestId"), nowIso), 201);
  });

  // --- Audit & Security Logs ---
  router.get("/audit-logs", async (c) => {
    const deps = c.get("deps");
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 50)));
    const cursor = c.req.query("cursor");
    deps.quota.consumeReads(1);
    const page = await deps.store.queryAuditLogs({
      userId: c.req.query("userId") || undefined,
      appId: c.req.query("appId") || undefined,
      eventType: c.req.query("eventType") || undefined,
      severity: c.req.query("severity") || undefined,
      limit,
      cursor,
    });
    return c.json(okResponse(page, c.get("requestId"), deps.now().toISOString()));
  });

  // --- Dashboard Statistics ---
  router.get("/statistics", async (c) => {
    const deps = c.get("deps");
    const nowDate = deps.now();
    const nowIso = nowDate.toISOString();
    const todayPrefix = nowIso.slice(0, 10);

    deps.quota.consumeReads(4);
    const [apps, usersPage, devicesPage, sessionsPage, recordsPage, logsPage] = await Promise.all([
      deps.store.listApplications(),
      deps.store.listUsers(500),
      deps.store.listAllDevices(500),
      deps.store.listAllSessions(500),
      deps.store.queryRecords({ limit: 5000 }),
      deps.store.queryAuditLogs({ limit: 100 }),
    ]);

    const recentCutoffMs = nowDate.getTime() - 24 * 60 * 60 * 1000;
    const recentlyActiveDevices = devicesPage.items.filter(
      (d) => d.status !== "REVOKED" && Date.parse(d.lastActiveAt) >= recentCutoffMs
    ).length;

    const activeSessions = sessionsPage.items.filter(
      (s) => s.status === "ACTIVE" && s.expiresAt > nowIso
    ).length;

    const todayLoginCount = logsPage.items.filter(
      (l) =>
        l.createdAt.startsWith(todayPrefix) &&
        (l.eventType === "OTP_VERIFIED" || l.eventType === "LOGIN_TRUSTED_DEVICE_SUCCESS")
    ).length;

    const recentSecurityEvents = logsPage.items
      .filter((l) => l.severity === "SECURITY" || l.severity === "WARN" || l.severity === "ERROR")
      .slice(0, 15);

    const appProgressSummary = apps.map((app) => {
      const appRecs = recordsPage.items.filter((r) => r.appId === app.appId);
      return {
        appId: app.appId,
        appName: app.appName,
        total: appRecs.length,
        mastered: appRecs.filter((r) => r.status === "MASTERED").length,
        learning: appRecs.filter((r) => r.status === "LEARNING").length,
        review: appRecs.filter((r) => r.status === "REVIEW").length,
        hidden: appRecs.filter((r) => r.hidden).length,
        lastAccessAt: app.lastAccessAt,
      };
    });

    const stats: AdminStatistics = {
      totalApps: apps.length,
      activeApps: apps.filter((a) => a.status === "ACTIVE").length,
      totalUsers: usersPage.items.length,
      activeUsers: usersPage.items.filter((u) => u.status === "ACTIVE").length,
      recentlyActiveDevices,
      activeSessions,
      totalRecords: recordsPage.items.length,
      masteredCount: recordsPage.items.filter((r) => r.status === "MASTERED").length,
      hiddenCount: recordsPage.items.filter((r) => r.hidden).length,
      favoriteCount: recordsPage.items.filter((r) => r.favorite).length,
      todayLoginCount,
      recentSecurityEvents,
      appProgressSummary,
      quotaUsage: deps.quota.snapshot(),
    };

    return c.json(okResponse(stats, c.get("requestId"), nowIso));
  });

  // --- Backup Export (STRICTLY excludes passwords, OTP secrets, tokens, service account keys!) ---
  router.post("/export", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => ({}));
    const parsed = exportRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid export request", parsed.error.flatten());
    }

    const { format, scope, appId, userId } = parsed.data;
    deps.quota.consumeReads(3);

    const recordsPage = await deps.store.queryRecords({
      appId: scope === "APP" ? appId : appId,
      userId: scope === "USER" ? userId : userId,
      hidden: scope === "HIDDEN" ? true : undefined,
      limit: 10000,
    });

    if (format === "csv") {
      const csv = recordsToCsv(recordsPage.items);
      await recordAudit(c, {
        eventType: "DATA_EXPORTED",
        userId: auth.user.uid,
        appId: appId ?? null,
        sessionId: auth.session.sessionId,
        message: `Exported CSV backup (scope=${scope}, records=${recordsPage.items.length})`,
      });
      return c.json(
        okResponse(
          {
            format: "csv",
            filename: `ucb-export-${scope.toLowerCase()}-${nowIso.slice(0, 10)}.csv`,
            content: csv,
            recordCount: recordsPage.items.length,
          },
          c.get("requestId"),
          nowIso
        )
      );
    }

    const applications =
      scope === "FULL"
        ? await deps.store.listApplications()
        : scope === "APP" && appId
        ? ([await deps.store.getApplication(appId)].filter(Boolean) as ApplicationRecord[])
        : undefined;

    const appGroups = scope === "FULL" ? await deps.store.listAppGroups() : undefined;
    const sharedLearningProgress =
      scope === "FULL" || scope === "LEARNING" || scope === "USER"
        ? await deps.store.listSharedProgress(userId || auth.user.uid)
        : undefined;
    const userSettings =
      scope === "FULL" || scope === "USER" || scope === "APP"
        ? await deps.store.listUserAppSettings(userId, appId)
        : undefined;

    const dataSection: BackupEnvelope["data"] = {
      ...(applications ? { applications } : {}),
      ...(appGroups ? { appGroups } : {}),
      records: recordsPage.items,
      ...(sharedLearningProgress ? { sharedLearningProgress } : {}),
      ...(userSettings ? { userSettings } : {}),
    };

    const checksumSha256 = await sha256Hex(JSON.stringify(dataSection));
    const envelope: BackupEnvelope = {
      backupVersion: "1.0.0",
      schemaVersion: 1,
      exportedAt: nowIso,
      scope,
      ...(appId ? { appId } : {}),
      ...(userId ? { userId } : {}),
      checksumSha256,
      data: dataSection,
    };

    await recordAudit(c, {
      eventType: "DATA_EXPORTED",
      userId: auth.user.uid,
      appId: appId ?? null,
      sessionId: auth.session.sessionId,
      message: `Exported JSON backup (scope=${scope}, records=${recordsPage.items.length})`,
    });

    return c.json(
      okResponse(
        {
          format: "json",
          filename: `ucb-backup-${scope.toLowerCase()}-${nowIso.slice(0, 10)}.json`,
          backup: envelope,
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // --- Validated Backup Import (with Dry-Run Preview, Checksum, Duplicate & Conflict Handling) ---
  router.post("/import", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = importRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid backup import payload", parsed.error.flatten());
    }

    const { dryRun, conflictStrategy, payload } = parsed.data;
    const errors: string[] = [];

    // Verify integrity checksum if present
    if (payload.checksumSha256) {
      const computed = await sha256Hex(JSON.stringify(payload.data));
      if (computed !== payload.checksumSha256) {
        errors.push("Backup SHA-256 checksum mismatch; file may be corrupted or modified");
      }
    }

    const apps = (payload.data.applications ?? []) as unknown as ApplicationRecord[];
    const groups = (payload.data.appGroups ?? []) as unknown as AppGroupRecord[];
    const records = (payload.data.records ?? []) as unknown as UniversalRecord[];
    const shared = (payload.data.sharedLearningProgress ??
      []) as unknown as SharedLearningProgressRecord[];
    const settings = (payload.data.userSettings ?? []) as unknown as UserAppSettingsRecord[];

    let duplicates = 0;
    let conflicts = 0;

    for (const rec of records) {
      if (!rec.recordId || !rec.appId || !rec.userId || !rec.collectionId) {
        errors.push(`Invalid record missing required identifiers: ${JSON.stringify(rec).slice(0, 80)}`);
        continue;
      }
      const existing = await deps.store.getRecord(
        rec.userId,
        rec.appId,
        rec.collectionId,
        rec.recordId
      );
      if (existing) {
        duplicates++;
        if (existing.updatedAt !== rec.updatedAt || existing.version !== rec.version) {
          conflicts++;
        }
      }
    }

    const preview: ImportPreviewResult = {
      valid: errors.length === 0,
      errors,
      summary: {
        applications: apps.length,
        records: records.length,
        sharedLearningProgress: shared.length,
        userSettings: settings.length,
        duplicates,
        conflicts,
      },
    };

    if (dryRun || !preview.valid) {
      return c.json(
        okResponse({ dryRun: true, applied: false, preview }, c.get("requestId"), nowIso),
        preview.valid ? 200 : 400
      );
    }

    // Apply validated import
    let importedApps = 0;
    let importedRecords = 0;
    let skippedRecords = 0;

    for (const app of apps) {
      const existing = await deps.store.getApplication(app.appId);
      if (!existing || conflictStrategy === "OVERWRITE") {
        await deps.store.saveApplication(app);
        importedApps++;
      }
    }
    for (const grp of groups) {
      await deps.store.saveAppGroup(grp);
    }
    for (const rec of records) {
      const existing = await deps.store.getRecord(
        rec.userId,
        rec.appId,
        rec.collectionId,
        rec.recordId
      );
      if (existing) {
        if (conflictStrategy === "SKIP") {
          skippedRecords++;
          continue;
        }
        if (conflictStrategy === "KEEP_NEWER" && existing.updatedAt >= rec.updatedAt) {
          skippedRecords++;
          continue;
        }
      }
      deps.quota.consumeWrites(1);
      await deps.store.saveRecord(rec);
      importedRecords++;
    }
    for (const sh of shared) {
      await deps.store.saveSharedProgress(sh);
    }
    for (const st of settings) {
      await deps.store.saveUserAppSettings(st);
    }

    await recordAudit(c, {
      eventType: "DATA_IMPORTED",
      severity: "SECURITY",
      userId: auth.user.uid,
      sessionId: auth.session.sessionId,
      message: `Imported backup (strategy=${conflictStrategy}, importedRecords=${importedRecords}, skipped=${skippedRecords})`,
      details: { importedApps, importedRecords, skippedRecords },
    });

    return c.json(
      okResponse(
        {
          dryRun: false,
          applied: true,
          preview,
          result: { importedApps, importedRecords, skippedRecords },
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // --- System Settings ---
  router.get("/settings", async (c) => {
    const deps = c.get("deps");
    const nowIso = deps.now().toISOString();
    const stored = await deps.store.getSystemSettings();
    const effective: SystemSettingsRecord = stored ?? {
      settingId: "global",
      defaultLocale: deps.config.defaultLocale,
      defaultTimezone: deps.config.defaultTimezone,
      allowPublicRegistration: false,
      otpTtlSeconds: deps.config.otpTtlSeconds,
      otpMaxAttempts: deps.config.otpMaxAttempts,
      otpResendCooldownSeconds: deps.config.otpResendCooldownSeconds,
      trustedDeviceTtlDays: deps.config.trustedDeviceTtlDays,
      sessionTtlHours: deps.config.sessionTtlHours,
      auditLogRetentionDays: 90,
      emailProviderName: deps.emailProvider.name,
      quotaLimits: deps.config.quotaLimits,
      updatedAt: nowIso,
      updatedBy: "system",
    };

    return c.json(
      okResponse(
        {
          settings: effective,
          emailStatus: {
            provider: deps.emailProvider.name,
            isMock: deps.emailProvider.isMock,
          },
          quotaUsage: deps.quota.snapshot(),
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  router.patch("/settings", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = updateSystemSettingsSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid system settings payload", parsed.error.flatten());
    }

    const current = (await deps.store.getSystemSettings()) ?? {
      settingId: "global" as const,
      defaultLocale: deps.config.defaultLocale,
      defaultTimezone: deps.config.defaultTimezone,
      allowPublicRegistration: false,
      otpTtlSeconds: deps.config.otpTtlSeconds,
      otpMaxAttempts: deps.config.otpMaxAttempts,
      otpResendCooldownSeconds: deps.config.otpResendCooldownSeconds,
      trustedDeviceTtlDays: deps.config.trustedDeviceTtlDays,
      sessionTtlHours: deps.config.sessionTtlHours,
      auditLogRetentionDays: 90,
      emailProviderName: deps.emailProvider.name,
      quotaLimits: deps.config.quotaLimits,
      updatedAt: nowIso,
      updatedBy: auth.user.uid,
    };

    const updated: SystemSettingsRecord = {
      ...current,
      ...parsed.data,
      trustedDeviceTtlDays: Math.min(30, parsed.data.trustedDeviceTtlDays ?? current.trustedDeviceTtlDays),
      updatedAt: nowIso,
      updatedBy: auth.user.uid,
    };

    if (parsed.data.quotaLimits) {
      deps.quota.updateLimits(parsed.data.quotaLimits);
    }

    deps.quota.consumeWrites(1);
    await deps.store.saveSystemSettings(updated);

    await recordAudit(c, {
      eventType: "SETTINGS_UPDATED",
      severity: "SECURITY",
      userId: auth.user.uid,
      sessionId: auth.session.sessionId,
      message: "Updated global system settings",
    });

    return c.json(okResponse({ settings: updated }, c.get("requestId"), nowIso));
  });

  // --- Free Maintenance Cleanup (no paid Firestore TTL required) ---
  router.post("/maintenance/cleanup", async (c) => {
    const deps = c.get("deps");
    const nowDate = deps.now();
    const settings = await deps.store.getSystemSettings();
    const retentionDays = settings?.auditLogRetentionDays ?? 90;
    const logCutoffIso = new Date(
      nowDate.getTime() - retentionDays * 24 * 60 * 60 * 1000
    ).toISOString();

    const summary = await deps.store.cleanupExpired({
      nowIso: nowDate.toISOString(),
      logCutoffIso,
    });

    return c.json(okResponse(summary, c.get("requestId"), nowDate.toISOString()));
  });

  return router;
}
