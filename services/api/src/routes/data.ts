import { Hono } from "hono";
import { generateId } from "@ucb/auth-core";
import type { UniversalRecord } from "@ucb/shared-types";
import {
  collectionIdSchema,
  createRecordSchema,
  paginationQuerySchema,
  recordIdSchema,
  updateRecordSchema,
} from "@ucb/validation";
import { AppError, okResponse } from "../errors.js";
import {
  requireAppAccess,
  requireAuth,
  type AppEnv,
} from "../middleware/security.js";

export function createDataRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use("*", requireAuth);

  // GET /api/v1/apps/:appId/collections
  router.get("/:appId/collections", requireAppAccess("records:read"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const appId = c.req.param("appId");
    const nowIso = deps.now().toISOString();

    deps.quota.consumeReads(1);
    const collections = await deps.store.listCollections(auth.user.uid, appId);
    return c.json(okResponse({ collections }, c.get("requestId"), nowIso));
  });

  // GET /api/v1/apps/:appId/collections/:collectionId/records
  router.get(
    "/:appId/collections/:collectionId/records",
    requireAppAccess("records:read"),
    async (c) => {
      const deps = c.get("deps");
      const auth = c.get("auth")!;
      const appId = c.req.param("appId");
      const collectionId = c.req.param("collectionId");
      const nowIso = deps.now().toISOString();

      if (!collectionIdSchema.safeParse(collectionId).success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid collectionId");
      }

      const queryParsed = paginationQuerySchema.safeParse(c.req.query());
      if (!queryParsed.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid query parameters", queryParsed.error.flatten());
      }

      deps.quota.consumeReads(1);
      const page = await deps.store.queryRecords({
        userId: auth.user.uid, // Strict user isolation!
        appId, // Strict app isolation!
        collectionId,
        ...queryParsed.data,
      });

      return c.json(okResponse(page, c.get("requestId"), nowIso));
    }
  );

  // POST /api/v1/apps/:appId/collections/:collectionId/records
  router.post(
    "/:appId/collections/:collectionId/records",
    requireAppAccess("records:write"),
    async (c) => {
      const deps = c.get("deps");
      const auth = c.get("auth")!;
      const appId = c.req.param("appId");
      const collectionId = c.req.param("collectionId");
      const nowIso = deps.now().toISOString();

      if (!collectionIdSchema.safeParse(collectionId).success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid collectionId");
      }

      const body = await c.req.json().catch(() => null);
      const parsed = createRecordSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid record payload", parsed.error.flatten());
      }

      const recordId = parsed.data.recordId || generateId("rec", 12);
      const existing = await deps.store.getRecord(auth.user.uid, appId, collectionId, recordId);
      if (existing) {
        throw new AppError(409, "CONFLICT", `Record '${recordId}' already exists`);
      }

      const record: UniversalRecord = {
        recordId,
        appId,
        userId: auth.user.uid,
        collectionId,
        itemId: parsed.data.itemId,
        globalItemId: parsed.data.globalItemId ?? null,
        itemType: parsed.data.itemType,
        title: parsed.data.title,
        content: parsed.data.content,
        language: parsed.data.language,
        category: parsed.data.category,
        tags: parsed.data.tags,
        metadata: parsed.data.metadata,
        status: parsed.data.status,
        hidden: parsed.data.hidden,
        favorite: parsed.data.favorite,
        progress: parsed.data.progress,
        masteryLevel: parsed.data.masteryLevel,
        reviewCount: parsed.data.reviewCount,
        correctRate: parsed.data.correctRate,
        note: parsed.data.note,
        scope: parsed.data.scope,
        groupId: parsed.data.groupId ?? null,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastReviewedAt: null,
        nextReviewAt: null,
        schemaVersion: parsed.data.schemaVersion,
        version: 1,
      };

      deps.quota.consumeWrites(1);
      await deps.store.saveRecord(record);

      return c.json(okResponse({ record }, c.get("requestId"), nowIso), 201);
    }
  );

  // GET /api/v1/apps/:appId/collections/:collectionId/records/:recordId
  router.get(
    "/:appId/collections/:collectionId/records/:recordId",
    requireAppAccess("records:read"),
    async (c) => {
      const deps = c.get("deps");
      const auth = c.get("auth")!;
      const appId = c.req.param("appId");
      const collectionId = c.req.param("collectionId");
      const recordId = c.req.param("recordId");
      const nowIso = deps.now().toISOString();

      if (!recordIdSchema.safeParse(recordId).success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid recordId");
      }

      deps.quota.consumeReads(1);
      const record = await deps.store.getRecord(auth.user.uid, appId, collectionId, recordId);
      if (!record) {
        throw new AppError(404, "NOT_FOUND", "Record not found");
      }

      return c.json(okResponse({ record }, c.get("requestId"), nowIso));
    }
  );

  // PATCH /api/v1/apps/:appId/collections/:collectionId/records/:recordId
  router.patch(
    "/:appId/collections/:collectionId/records/:recordId",
    requireAppAccess("records:write"),
    async (c) => {
      const deps = c.get("deps");
      const auth = c.get("auth")!;
      const appId = c.req.param("appId");
      const collectionId = c.req.param("collectionId");
      const recordId = c.req.param("recordId");
      const nowIso = deps.now().toISOString();

      const body = await c.req.json().catch(() => null);
      const parsed = updateRecordSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid record update payload", parsed.error.flatten());
      }

      deps.quota.consumeReads(1);
      const existing = await deps.store.getRecord(auth.user.uid, appId, collectionId, recordId);
      if (!existing) {
        throw new AppError(404, "NOT_FOUND", "Record not found");
      }

      // Optimistic locking via version field
      if (
        parsed.data.expectedVersion !== undefined &&
        parsed.data.expectedVersion !== existing.version
      ) {
        throw new AppError(
          409,
          "VERSION_CONFLICT",
          `Version mismatch: expected ${parsed.data.expectedVersion}, current is ${existing.version}`,
          { currentVersion: existing.version, currentRecord: existing }
        );
      }

      const { expectedVersion: _v, ...patch } = parsed.data;
      const updated: UniversalRecord = {
        ...existing,
        ...patch,
        updatedAt: nowIso,
        version: existing.version + 1,
      };

      deps.quota.consumeWrites(1);
      await deps.store.saveRecord(updated);

      return c.json(okResponse({ record: updated }, c.get("requestId"), nowIso));
    }
  );

  // DELETE /api/v1/apps/:appId/collections/:collectionId/records/:recordId
  router.delete(
    "/:appId/collections/:collectionId/records/:recordId",
    requireAppAccess("records:delete"),
    async (c) => {
      const deps = c.get("deps");
      const auth = c.get("auth")!;
      const appId = c.req.param("appId");
      const collectionId = c.req.param("collectionId");
      const recordId = c.req.param("recordId");
      const nowIso = deps.now().toISOString();

      deps.quota.consumeReads(1);
      const existing = await deps.store.getRecord(auth.user.uid, appId, collectionId, recordId);
      if (!existing) {
        throw new AppError(404, "NOT_FOUND", "Record not found");
      }

      deps.quota.consumeWrites(1);
      await deps.store.deleteRecord(auth.user.uid, appId, collectionId, recordId);

      return c.json(okResponse({ recordId, deleted: true }, c.get("requestId"), nowIso));
    }
  );

  // GET /api/v1/apps/:appId/settings — user settings for specific app
  router.get("/:appId/settings", requireAppAccess("settings:read"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const appId = c.req.param("appId");
    const nowIso = deps.now().toISOString();

    deps.quota.consumeReads(1);
    const settings = await deps.store.getUserAppSettings(auth.user.uid, appId);
    return c.json(
      okResponse(
        {
          settings: settings ?? {
            settingId: `${auth.user.uid}__${appId}`,
            userId: auth.user.uid,
            appId,
            preferences: {},
            updatedAt: nowIso,
            version: 0,
          },
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // PUT /api/v1/apps/:appId/settings — save user settings for specific app
  router.put("/:appId/settings", requireAppAccess("settings:write"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const appId = c.req.param("appId");
    const nowIso = deps.now().toISOString();

    const body = (await c.req.json().catch(() => null)) as {
      preferences?: Record<string, unknown>;
    } | null;
    if (!body || typeof body.preferences !== "object" || body.preferences === null) {
      throw new AppError(400, "VALIDATION_ERROR", "preferences object is required");
    }

    const existing = await deps.store.getUserAppSettings(auth.user.uid, appId);
    const next = {
      settingId: `${auth.user.uid}__${appId}`,
      userId: auth.user.uid,
      appId,
      preferences: body.preferences,
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };

    deps.quota.consumeWrites(1);
    await deps.store.saveUserAppSettings(next);

    return c.json(okResponse({ settings: next }, c.get("requestId"), nowIso));
  });

  return router;
}
