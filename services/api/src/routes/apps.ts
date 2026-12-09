import { Hono } from "hono";
import { DEFAULT_APP_PERMISSIONS, type ApplicationRecord } from "@ucb/shared-types";
import { createAppSchema, updateAppSchema } from "@ucb/validation";
import { AppError, okResponse } from "../errors.js";
import {
  recordAudit,
  requireAdmin,
  requireAuth,
  type AppEnv,
} from "../middleware/security.js";

function generateSdkSnippet(app: ApplicationRecord, apiBaseUrl: string): string {
  return `// 1. Install pinned SDK version or load universal-backend-sdk.iife.js
import { UniversalBackendSDK } from "@ucb/sdk";

const backend = new UniversalBackendSDK({
  appId: "${app.appId}",
  apiBaseUrl: "${apiBaseUrl}",
  locale: "zh-CN"
});

await backend.initialize();

// Example: hide an item (reversible)
await backend.hideItem({
  itemId: "example:item:001",
  itemType: "KNOWLEDGE",
  scope: "LOCAL"
});`;
}

export function createAppRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use("*", requireAuth);

  // GET /api/v1/apps — list apps (admins see all; normal users see only authorized active apps)
  router.get("/", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    deps.quota.consumeReads(1);
    const allApps = await deps.store.listApplications();
    const visible =
      auth.user.role === "ADMIN"
        ? allApps
        : allApps.filter(
            (a) =>
              a.status === "ACTIVE" &&
              (auth.user.allowedAppIds.includes("*") ||
                auth.user.allowedAppIds.includes(a.appId))
          );

    // Attach lightweight counts per app for admin views
    const enriched = await Promise.all(
      visible.map(async (app) => {
        const recs = await deps.store.queryRecords({
          appId: app.appId,
          userId: auth.user.role === "ADMIN" ? undefined : auth.user.uid,
          limit: 1000,
        });
        const uniqueUsers = new Set(recs.items.map((r) => r.userId)).size;
        return {
          ...app,
          stats: {
            recordCount: recs.items.length,
            userCount: uniqueUsers,
            masteredCount: recs.items.filter((r) => r.status === "MASTERED").length,
            hiddenCount: recs.items.filter((r) => r.hidden).length,
          },
        };
      })
    );

    return c.json(okResponse({ items: enriched }, c.get("requestId"), nowIso));
  });

  // POST /api/v1/apps — create new application (ADMIN ONLY)
  router.post("/", requireAdmin, async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = createAppSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid application payload", parsed.error.flatten());
    }

    const existing = await deps.store.getApplication(parsed.data.appId);
    if (existing) {
      throw new AppError(409, "CONFLICT", `Application '${parsed.data.appId}' already exists`);
    }

    const app: ApplicationRecord = {
      appId: parsed.data.appId,
      appName: parsed.data.appName,
      description: parsed.data.description,
      category: parsed.data.category,
      repositoryUrl: parsed.data.repositoryUrl,
      websiteUrl: parsed.data.websiteUrl,
      allowedOrigins: parsed.data.allowedOrigins,
      redirectUris: parsed.data.redirectUris,
      status: parsed.data.status,
      icon: parsed.data.icon,
      themeColor: parsed.data.themeColor,
      schemaVersion: parsed.data.schemaVersion,
      groupIds: parsed.data.groupIds,
      featureFlags: parsed.data.featureFlags,
      permissions: parsed.data.permissions ?? [...DEFAULT_APP_PERMISSIONS],
      isDemo: parsed.data.isDemo ?? false,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastAccessAt: null,
    };

    deps.quota.consumeWrites(1);
    await deps.store.saveApplication(app);

    await recordAudit(c, {
      eventType: "APP_CREATED",
      userId: auth.user.uid,
      appId: app.appId,
      sessionId: auth.session.sessionId,
      message: `Created application '${app.appId}'`,
    });

    const apiOrigin = new URL(c.req.url).origin;
    return c.json(
      okResponse(
        {
          app,
          sdkSnippet: generateSdkSnippet(app, apiOrigin),
        },
        c.get("requestId"),
        nowIso
      ),
      201
    );
  });

  // GET /api/v1/apps/:appId — get application details + SDK snippet
  router.get("/:appId", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const appId = c.req.param("appId");

    deps.quota.consumeReads(1);
    const app = await deps.store.getApplication(appId);
    if (!app) {
      throw new AppError(404, "APP_NOT_FOUND", `Application '${appId}' not found`);
    }

    if (
      auth.user.role !== "ADMIN" &&
      !auth.user.allowedAppIds.includes("*") &&
      !auth.user.allowedAppIds.includes(appId)
    ) {
      throw new AppError(403, "FORBIDDEN", "Access to this application is denied");
    }

    const recs = await deps.store.queryRecords({
      appId,
      userId: auth.user.role === "ADMIN" ? undefined : auth.user.uid,
      limit: 1000,
    });
    const apiOrigin = new URL(c.req.url).origin;

    return c.json(
      okResponse(
        {
          app,
          stats: {
            recordCount: recs.items.length,
            userCount: new Set(recs.items.map((r) => r.userId)).size,
            masteredCount: recs.items.filter((r) => r.status === "MASTERED").length,
            hiddenCount: recs.items.filter((r) => r.hidden).length,
          },
          sdkSnippet: generateSdkSnippet(app, apiOrigin),
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // PATCH /api/v1/apps/:appId — update application (ADMIN ONLY)
  router.patch("/:appId", requireAdmin, async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const appId = c.req.param("appId");

    const app = await deps.store.getApplication(appId);
    if (!app) {
      throw new AppError(404, "APP_NOT_FOUND", `Application '${appId}' not found`);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = updateAppSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid application update payload", parsed.error.flatten());
    }

    const updated: ApplicationRecord = {
      ...app,
      ...parsed.data,
      updatedAt: nowIso,
    };

    deps.quota.consumeWrites(1);
    await deps.store.saveApplication(updated);

    await recordAudit(c, {
      eventType: "APP_UPDATED",
      userId: auth.user.uid,
      appId,
      sessionId: auth.session.sessionId,
      message: `Updated application '${appId}' (status=${updated.status})`,
    });

    return c.json(okResponse({ app: updated }, c.get("requestId"), nowIso));
  });

  // DELETE /api/v1/apps/:appId — archive or permanently delete application (ADMIN ONLY)
  router.delete("/:appId", requireAdmin, async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const appId = c.req.param("appId");
    const hardDelete = c.req.query("hard") === "true";

    const app = await deps.store.getApplication(appId);
    if (!app) {
      throw new AppError(404, "APP_NOT_FOUND", `Application '${appId}' not found`);
    }

    deps.quota.consumeWrites(1);
    if (hardDelete) {
      await deps.store.deleteApplication(appId);
    } else {
      app.status = "ARCHIVED";
      app.updatedAt = nowIso;
      await deps.store.saveApplication(app);
    }

    await recordAudit(c, {
      eventType: "APP_DELETED",
      severity: "WARN",
      userId: auth.user.uid,
      appId,
      sessionId: auth.session.sessionId,
      message: hardDelete
        ? `Permanently deleted application '${appId}'`
        : `Archived application '${appId}'`,
    });

    return c.json(
      okResponse({ appId, archived: !hardDelete, deleted: hardDelete }, c.get("requestId"), nowIso)
    );
  });

  return router;
}
