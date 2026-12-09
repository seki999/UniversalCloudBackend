import { Hono } from "hono";
import {
  isValidGlobalItemId,
  type ApplicationRecord,
  type SharedLearningProgressRecord,
  type SharingScope,
  type UniversalRecord,
} from "@ucb/shared-types";
import {
  batchLearningActionSchema,
  learningActionSchema,
  paginationQuerySchema,
} from "@ucb/validation";
import type { z } from "zod";
import { AppError, okResponse } from "../errors.js";
import {
  requireAppAccess,
  requireAuth,
  type AppEnv,
  type AppRuntimeDeps,
} from "../middleware/security.js";

type LearningActionInput = z.infer<typeof learningActionSchema>;

function makeRecordIdFromItem(itemId: string): string {
  return `itm_${itemId.replace(/[^a-zA-Z0-9-_:]/g, "_").slice(0, 110)}`;
}

async function isSharedProgressVisibleToApp(params: {
  deps: AppRuntimeDeps;
  shared: SharedLearningProgressRecord;
  targetApp: ApplicationRecord;
}): Promise<boolean> {
  const { deps, shared, targetApp } = params;
  // Never share unless confirmed explicit GlobalItemId mapping!
  if (!shared.confirmedMapping) return false;
  if (shared.scope === "LOCAL") {
    return shared.sourceAppId === targetApp.appId;
  }
  if (shared.scope === "GLOBAL") {
    return targetApp.permissions.includes("shared:read");
  }
  if (shared.scope === "GROUP" && shared.groupId) {
    if (!targetApp.groupIds.includes(shared.groupId)) return false;
    const group = await deps.store.getAppGroup(shared.groupId);
    return !!(
      group &&
      group.allowCrossAppProgressSharing &&
      group.appIds.includes(targetApp.appId) &&
      group.appIds.includes(shared.sourceAppId)
    );
  }
  return false;
}

async function applyLearningUpsert(params: {
  deps: AppRuntimeDeps;
  userId: string;
  app: ApplicationRecord;
  input: LearningActionInput;
  nowIso: string;
}): Promise<{
  record: UniversalRecord;
  sharedProgress: SharedLearningProgressRecord | null;
}> {
  const { deps, userId, app, input, nowIso } = params;
  const collectionId = input.collectionId || "learning";
  const recordId = makeRecordIdFromItem(input.itemId);

  const existing =
    (await deps.store.getRecord(userId, app.appId, collectionId, recordId)) ??
    (await deps.store.findRecordByItemId(userId, app.appId, collectionId, input.itemId));

  if (
    existing &&
    input.expectedVersion !== undefined &&
    input.expectedVersion !== existing.version
  ) {
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      `Optimistic lock conflict for item '${input.itemId}'`,
      { currentVersion: existing.version }
    );
  }

  // Validate scope authorization for cross-app sharing
  const requestedScope: SharingScope = input.scope ?? existing?.scope ?? "LOCAL";
  const resolvedGlobalId =
    input.globalItemId ??
    existing?.globalItemId ??
    (isValidGlobalItemId(input.itemId) ? input.itemId : null);

  if (requestedScope !== "LOCAL") {
    if (!app.permissions.includes("shared:write")) {
      throw new AppError(
        403,
        "FORBIDDEN",
        `Application '${app.appId}' is not authorized for cross-app progress sharing`
      );
    }
    if (!resolvedGlobalId || !isValidGlobalItemId(resolvedGlobalId)) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Cross-app sharing (GROUP/GLOBAL) requires a valid GlobalItemId (never auto-merged by title)"
      );
    }
    if (requestedScope === "GROUP") {
      const gid = input.groupId ?? existing?.groupId ?? app.groupIds[0] ?? null;
      if (!gid || !app.groupIds.includes(gid)) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Application does not belong to the requested sharing AppGroup"
        );
      }
      const group = await deps.store.getAppGroup(gid);
      if (!group || !group.allowCrossAppProgressSharing) {
        throw new AppError(403, "FORBIDDEN", "AppGroup does not permit cross-app sharing");
      }
    }
  }

  const nextStatus = input.status ?? existing?.status ?? "NEW";
  const nextHidden = input.hidden ?? existing?.hidden ?? false;
  const nextFavorite = input.favorite ?? existing?.favorite ?? false;
  const nextProgress =
    input.progress ??
    (nextStatus === "MASTERED" ? 100 : existing?.progress ?? 0);
  const nextMastery =
    input.masteryLevel ??
    (nextStatus === "MASTERED" ? 5 : existing?.masteryLevel ?? 0);
  const nextReviewCount =
    (existing?.reviewCount ?? 0) + (input.reviewCountDelta ?? 0);

  const record: UniversalRecord = {
    recordId: existing?.recordId ?? recordId,
    appId: app.appId,
    userId,
    collectionId,
    itemId: input.itemId,
    globalItemId: resolvedGlobalId,
    itemType: input.itemType ?? existing?.itemType ?? "KNOWLEDGE",
    title: input.title ?? existing?.title ?? input.itemId,
    content: existing?.content ?? "",
    language: existing?.language ?? "zh-CN",
    category: input.category ?? existing?.category ?? "general",
    tags: input.tags ?? existing?.tags ?? [],
    metadata: existing?.metadata ?? {},
    status: nextStatus,
    hidden: nextHidden,
    favorite: nextFavorite,
    progress: nextProgress,
    masteryLevel: nextMastery,
    reviewCount: nextReviewCount,
    correctRate:
      input.correctRate !== undefined ? input.correctRate : existing?.correctRate ?? null,
    note: input.note !== undefined ? input.note : existing?.note ?? "",
    scope: requestedScope,
    groupId:
      requestedScope === "GROUP"
        ? input.groupId ?? existing?.groupId ?? app.groupIds[0] ?? null
        : null,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    lastReviewedAt:
      input.status || input.reviewCountDelta
        ? nowIso
        : existing?.lastReviewedAt ?? null,
    nextReviewAt: existing?.nextReviewAt ?? null,
    schemaVersion: existing?.schemaVersion ?? 1,
    version: (existing?.version ?? 0) + 1,
  };

  deps.quota.consumeWrites(1);
  await deps.store.saveRecord(record);

  let sharedProgress: SharedLearningProgressRecord | null = null;
  if (requestedScope !== "LOCAL" && resolvedGlobalId) {
    const prevShared = await deps.store.getSharedProgress(userId, resolvedGlobalId);
    sharedProgress = {
      globalItemId: resolvedGlobalId,
      userId,
      itemType: record.itemType,
      scope: requestedScope,
      groupId: record.groupId ?? null,
      sourceAppId: app.appId,
      status: record.status,
      hidden: record.hidden,
      favorite: record.favorite,
      progress: record.progress,
      masteryLevel: record.masteryLevel,
      reviewCount: record.reviewCount,
      correctRate: record.correctRate,
      note: record.note,
      confirmedMapping: input.confirmedMapping ?? prevShared?.confirmedMapping ?? true,
      mappingVersion: prevShared?.mappingVersion ?? 1,
      createdAt: prevShared?.createdAt ?? nowIso,
      updatedAt: nowIso,
      lastReviewedAt: record.lastReviewedAt,
      nextReviewAt: record.nextReviewAt,
      version: (prevShared?.version ?? 0) + 1,
    };
    deps.quota.consumeWrites(1);
    await deps.store.saveSharedProgress(sharedProgress);
  }

  return { record, sharedProgress };
}

export function createLearningRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use("*", requireAuth);

  // GET /api/v1/apps/:appId/progress — list learning records + authorized cross-app shared progress
  router.get("/:appId/progress", requireAppAccess("progress:read"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const queryParsed = paginationQuerySchema.safeParse(c.req.query());
    if (!queryParsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid query parameters", queryParsed.error.flatten());
    }

    const includeShared = c.req.query("includeShared") !== "false";

    deps.quota.consumeReads(1);
    const localPage = await deps.store.queryRecords({
      userId: auth.user.uid,
      appId: app.appId,
      ...queryParsed.data,
    });

    // Gather authorized cross-app shared progress (GROUP / GLOBAL only when authorized)
    let sharedItems: SharedLearningProgressRecord[] = [];
    if (includeShared && app.permissions.includes("shared:read")) {
      deps.quota.consumeReads(1);
      const allShared = await deps.store.listSharedProgress(auth.user.uid);
      const visible: SharedLearningProgressRecord[] = [];
      for (const s of allShared) {
        if (s.sourceAppId === app.appId) continue;
        if (queryParsed.data.updatedAfter && s.updatedAt <= queryParsed.data.updatedAfter) {
          continue;
        }
        if (await isSharedProgressVisibleToApp({ deps, shared: s, targetApp: app })) {
          visible.push(s);
        }
      }
      sharedItems = visible;
    }

    return c.json(
      okResponse(
        {
          ...localPage,
          sharedItems,
          syncedAt: nowIso,
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/apps/:appId/progress — upsert learning state
  router.post("/:appId/progress", requireAppAccess("progress:write"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = learningActionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid learning progress payload", parsed.error.flatten());
    }

    const result = await applyLearningUpsert({
      deps,
      userId: auth.user.uid,
      app,
      input: parsed.data,
      nowIso,
    });

    return c.json(okResponse(result, c.get("requestId"), nowIso));
  });

  // GET /api/v1/apps/:appId/hidden — list hidden items for this app (+ authorized shared hidden)
  router.get("/:appId/hidden", requireAppAccess("progress:read"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const queryParsed = paginationQuerySchema.safeParse(c.req.query());
    if (!queryParsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid query parameters", queryParsed.error.flatten());
    }

    deps.quota.consumeReads(1);
    const page = await deps.store.queryRecords({
      userId: auth.user.uid,
      appId: app.appId,
      ...queryParsed.data,
      hidden: true,
    });

    const sharedHidden: SharedLearningProgressRecord[] = [];
    if (app.permissions.includes("shared:read")) {
      const allShared = await deps.store.listSharedProgress(auth.user.uid);
      for (const s of allShared) {
        if (s.hidden && s.sourceAppId !== app.appId) {
          if (await isSharedProgressVisibleToApp({ deps, shared: s, targetApp: app })) {
            sharedHidden.push(s);
          }
        }
      }
    }

    return c.json(
      okResponse({ ...page, sharedHidden }, c.get("requestId"), nowIso)
    );
  });

  // POST /api/v1/apps/:appId/hide — hide an item (strictly reversible, never deletes source material)
  router.post("/:appId/hide", requireAppAccess("progress:write"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = learningActionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid hide payload", parsed.error.flatten());
    }

    const result = await applyLearningUpsert({
      deps,
      userId: auth.user.uid,
      app,
      input: { ...parsed.data, hidden: true },
      nowIso,
    });

    return c.json(okResponse(result, c.get("requestId"), nowIso));
  });

  // POST /api/v1/apps/:appId/restore — restore hidden item
  router.post("/:appId/restore", requireAppAccess("progress:write"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = learningActionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid restore payload", parsed.error.flatten());
    }

    const result = await applyLearningUpsert({
      deps,
      userId: auth.user.uid,
      app,
      input: { ...parsed.data, hidden: false },
      nowIso,
    });

    return c.json(okResponse(result, c.get("requestId"), nowIso));
  });

  // POST /api/v1/apps/:appId/master — mark mastered (or unmastered when mastered=false)
  router.post("/:appId/master", requireAppAccess("progress:write"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const isMastered = raw?.mastered !== false;
    const parsed = learningActionSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid master payload", parsed.error.flatten());
    }

    const result = await applyLearningUpsert({
      deps,
      userId: auth.user.uid,
      app,
      input: {
        ...parsed.data,
        status: isMastered ? "MASTERED" : "LEARNING",
        progress: isMastered ? 100 : Math.min(parsed.data.progress ?? 50, 90),
        masteryLevel: isMastered ? 5 : 2,
        reviewCountDelta: parsed.data.reviewCountDelta ?? 1,
      },
      nowIso,
    });

    return c.json(okResponse(result, c.get("requestId"), nowIso));
  });

  // POST /api/v1/apps/:appId/favorite — toggle favorite independently of status & hidden
  router.post("/:appId/favorite", requireAppAccess("progress:write"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = learningActionSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid favorite payload", parsed.error.flatten());
    }

    const fav = typeof raw?.favorite === "boolean" ? raw.favorite : true;
    const result = await applyLearningUpsert({
      deps,
      userId: auth.user.uid,
      app,
      input: { ...parsed.data, favorite: fav },
      nowIso,
    });

    return c.json(okResponse(result, c.get("requestId"), nowIso));
  });

  // POST /api/v1/apps/:appId/progress/batch — batch hide, restore, or status update
  router.post("/:appId/progress/batch", requireAppAccess("progress:write"), async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const app = c.get("app")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = batchLearningActionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid batch payload", parsed.error.flatten());
    }

    const results: UniversalRecord[] = [];
    for (const op of parsed.data.operations) {
      const { record } = await applyLearningUpsert({
        deps,
        userId: auth.user.uid,
        app,
        input: op,
        nowIso,
      });
      results.push(record);
    }

    return c.json(
      okResponse({ updatedCount: results.length, records: results }, c.get("requestId"), nowIso)
    );
  });

  return router;
}
