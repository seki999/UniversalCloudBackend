import { z } from "zod";
import { GLOBAL_ITEM_ID_PATTERN } from "@ucb/shared-types";

export const appIdSchema = z
  .string()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-_]{1,63}$/, "appId must be lowercase alphanumeric, hyphen, or underscore");

export const collectionIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9-_]{0,63}$/);

export const recordIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9-_:]{0,127}$/);

export const globalItemIdSchema = z
  .string()
  .min(5)
  .max(180)
  .regex(GLOBAL_ITEM_ID_PATTERN, "Invalid GlobalItemId format (e.g. en:word:volcano:noun:volcano)");

export const itemTypeSchema = z.enum([
  "WORD",
  "SENTENCE",
  "GRAMMAR",
  "ARTICLE",
  "LESSON",
  "KNOWLEDGE",
  "QUESTION",
  "COMMAND",
  "CODE",
  "LAB",
  "NOTE",
  "BOOKMARK",
  "SETTING",
  "CUSTOM",
]);

export const learningStatusSchema = z.enum(["NEW", "LEARNING", "REVIEW", "MASTERED"]);

export const sharingScopeSchema = z.enum(["LOCAL", "GROUP", "GLOBAL"]);

export const appStatusSchema = z.enum(["ACTIVE", "DISABLED", "MAINTENANCE", "ARCHIVED"]);

export const appPermissionSchema = z.enum([
  "records:read",
  "records:write",
  "records:delete",
  "progress:read",
  "progress:write",
  "settings:read",
  "settings:write",
  "shared:read",
  "shared:write",
  "export:read",
]);

export const localeSchema = z.enum(["zh-CN", "ja-JP", "en-US"]);

// Strict URL validator blocking javascript:, data:, etc.
export const safeHttpUrlSchema = z
  .string()
  .url()
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }, "Must be an http:// or https:// URL");

export const originSchema = z.string().refine((val) => {
  try {
    const parsed = new URL(val);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.origin === val
    );
  } catch {
    return false;
  }
}, "Must be a valid origin without path (e.g. https://user.github.io)");

// --- Auth Schemas ---
export const loginRequestSchema = z.object({
  identifier: z.string().trim().min(2).max(160), // userId or email
  password: z.string().min(6).max(256),
  appId: appIdSchema.default("admin-web"),
  deviceName: z.string().trim().min(1).max(100).optional(),
});

export const sendOtpRequestSchema = z.object({
  challengeId: z.string().min(8).max(128),
  // Note: recipient email is NEVER accepted from client!
});

export const verifyOtpRequestSchema = z.object({
  challengeId: z.string().min(8).max(128),
  code: z.string().trim().regex(/^\d{6}$/, "Verification code must be 6 digits"),
  trustDevice: z.boolean().default(false),
  deviceName: z.string().trim().min(1).max(100).optional(),
});

export const refreshSessionSchema = z.object({
  refreshToken: z.string().min(16).max(512).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(6).max(256),
  newPassword: z
    .string()
    .min(10, "Password must be at least 10 characters")
    .max(256),
  revokeAllDevices: z.boolean().default(true),
});

export const requestPasswordResetSchema = z.object({
  identifier: z.string().trim().min(2).max(160),
});

export const ssoAuthorizeSchema = z.object({
  appId: appIdSchema,
  redirectUri: safeHttpUrlSchema,
  state: z.string().min(8).max(256),
  codeChallenge: z.string().min(43).max(128),
  codeChallengeMethod: z.literal("S256"),
});

export const ssoTokenExchangeSchema = z.object({
  code: z.string().min(16).max(256),
  codeVerifier: z.string().min(43).max(128),
  appId: appIdSchema,
  redirectUri: safeHttpUrlSchema,
});

// --- Device Schemas ---
export const updateDeviceSchema = z.object({
  deviceName: z.string().trim().min(1).max(100),
});

// --- Application Schemas ---
export const createAppSchema = z.object({
  appId: appIdSchema,
  appName: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(""),
  category: z.string().trim().min(1).max(60).default("general"),
  repositoryUrl: z.union([safeHttpUrlSchema, z.literal("")]).default(""),
  websiteUrl: z.union([safeHttpUrlSchema, z.literal("")]).default(""),
  allowedOrigins: z.array(originSchema).max(50).default([]),
  redirectUris: z.array(safeHttpUrlSchema).max(50).default([]),
  status: appStatusSchema.default("ACTIVE"),
  icon: z.string().trim().max(80).default("Grid"),
  themeColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#2563EB"),
  schemaVersion: z.number().int().min(1).default(1),
  groupIds: z.array(z.string().min(1).max(64)).max(20).default([]),
  featureFlags: z.record(z.string(), z.boolean()).default({}),
  permissions: z.array(appPermissionSchema).optional(),
  isDemo: z.boolean().optional(),
});

export const updateAppSchema = createAppSchema.partial().omit({ appId: true });

// --- User Admin Schemas ---
export const createUserSchema = z.object({
  userId: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email(),
  verifiedEmail: z.string().trim().email(),
  password: z.string().min(10).max(256),
  displayName: z.string().trim().min(1).max(100),
  role: z.enum(["ADMIN", "USER"]).default("USER"),
  allowedAppIds: z.array(z.string().min(1).max(64)).default([]),
  locale: localeSchema.default("zh-CN"),
  timezone: z.string().min(2).max(64).default("Asia/Tokyo"),
});

export const updateUserSchema = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  verifiedEmail: z.string().trim().email().optional(),
  role: z.enum(["ADMIN", "USER"]).optional(),
  status: z.enum(["ACTIVE", "DISABLED", "LOCKED"]).optional(),
  allowedAppIds: z.array(z.string().min(1).max(64)).optional(),
  locale: localeSchema.optional(),
  timezone: z.string().min(2).max(64).optional(),
});

// --- Universal Record Schemas ---
// Enforce max JSON payload size well below Firestore 1MiB single-document limit
const MAX_CONTENT_BYTES = 256 * 1024;

export const createRecordSchema = z.object({
  recordId: recordIdSchema.optional(),
  itemId: z.string().trim().min(1).max(180),
  globalItemId: globalItemIdSchema.nullable().optional(),
  itemType: itemTypeSchema.default("CUSTOM"),
  title: z.string().trim().min(1).max(300),
  content: z
    .union([z.string(), z.record(z.string(), z.unknown())])
    .default("")
    .refine(
      (val) => new TextEncoder().encode(typeof val === "string" ? val : JSON.stringify(val)).length <= MAX_CONTENT_BYTES,
      "Content exceeds 256KB per-document safety limit; split large data across documents"
    ),
  language: z.string().trim().max(24).default("zh-CN"),
  category: z.string().trim().max(100).default("general"),
  tags: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
  status: learningStatusSchema.default("NEW"),
  hidden: z.boolean().default(false),
  favorite: z.boolean().default(false),
  progress: z.number().min(0).max(100).default(0),
  masteryLevel: z.number().int().min(0).max(5).default(0),
  reviewCount: z.number().int().min(0).default(0),
  correctRate: z.number().min(0).max(100).nullable().default(null),
  note: z.string().max(10000).default(""),
  scope: sharingScopeSchema.default("LOCAL"),
  groupId: z.string().max(64).nullable().optional(),
  schemaVersion: z.number().int().min(1).default(1),
});

export const updateRecordSchema = createRecordSchema
  .partial()
  .omit({ recordId: true })
  .extend({
    expectedVersion: z.number().int().min(1).optional(), // Optimistic lock
  });

// --- Learning State Schemas ---
export const learningActionSchema = z.object({
  itemId: z.string().trim().min(1).max(180),
  globalItemId: globalItemIdSchema.nullable().optional(),
  itemType: itemTypeSchema.default("KNOWLEDGE"),
  collectionId: collectionIdSchema.default("learning"),
  title: z.string().trim().max(300).optional(),
  category: z.string().trim().max(100).optional(),
  tags: z.array(z.string().trim().max(64)).max(50).optional(),
  status: learningStatusSchema.optional(),
  hidden: z.boolean().optional(),
  favorite: z.boolean().optional(),
  progress: z.number().min(0).max(100).optional(),
  masteryLevel: z.number().int().min(0).max(5).optional(),
  reviewCountDelta: z.number().int().min(0).max(100).optional(),
  correctRate: z.number().min(0).max(100).nullable().optional(),
  note: z.string().max(10000).optional(),
  scope: sharingScopeSchema.default("LOCAL"),
  groupId: z.string().max(64).nullable().optional(),
  confirmedMapping: z.boolean().optional(),
  expectedVersion: z.number().int().min(1).optional(),
});

export const batchLearningActionSchema = z.object({
  operations: z.array(learningActionSchema).min(1).max(100),
});

// --- Pagination & Query ---
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(256).optional(),
  search: z.string().trim().max(200).optional(),
  category: z.string().trim().max(100).optional(),
  tag: z.string().trim().max(64).optional(),
  status: learningStatusSchema.optional(),
  itemType: itemTypeSchema.optional(),
  hidden: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  favorite: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  updatedAfter: z.string().datetime().optional(),
});

// --- Backup & Import ---
export const exportRequestSchema = z.object({
  format: z.enum(["json", "csv"]).default("json"),
  scope: z.enum(["FULL", "APP", "USER", "LEARNING", "HIDDEN"]).default("FULL"),
  appId: appIdSchema.optional(),
  userId: z.string().min(1).max(128).optional(),
});

export const importRequestSchema = z.object({
  dryRun: z.boolean().default(true),
  conflictStrategy: z.enum(["SKIP", "OVERWRITE", "KEEP_NEWER"]).default("SKIP"),
  payload: z.object({
    backupVersion: z.literal("1.0.0"),
    schemaVersion: z.number().int().min(1),
    exportedAt: z.string(),
    scope: z.enum(["FULL", "APP", "USER", "LEARNING", "HIDDEN"]),
    checksumSha256: z.string().min(32).max(128).optional(),
    data: z.object({
      applications: z.array(z.record(z.string(), z.unknown())).optional(),
      appGroups: z.array(z.record(z.string(), z.unknown())).optional(),
      records: z.array(z.record(z.string(), z.unknown())).optional(),
      sharedLearningProgress: z.array(z.record(z.string(), z.unknown())).optional(),
      userSettings: z.array(z.record(z.string(), z.unknown())).optional(),
    }),
  }),
});

export const updateSystemSettingsSchema = z.object({
  defaultLocale: localeSchema.optional(),
  defaultTimezone: z.string().min(2).max(64).optional(),
  allowPublicRegistration: z.boolean().optional(),
  otpTtlSeconds: z.number().int().min(60).max(900).optional(),
  otpMaxAttempts: z.number().int().min(3).max(10).optional(),
  otpResendCooldownSeconds: z.number().int().min(30).max(300).optional(),
  trustedDeviceTtlDays: z.number().int().min(1).max(30).optional(), // Max 30 days enforced!
  sessionTtlHours: z.number().int().min(1).max(720).optional(),
  auditLogRetentionDays: z.number().int().min(7).max(365).optional(),
  quotaLimits: z
    .object({
      maxDailyReads: z.number().int().min(100).max(50000),
      maxDailyWrites: z.number().int().min(100).max(20000),
      maxDailyEmails: z.number().int().min(10).max(500),
      maxDailyApiRequests: z.number().int().min(100).max(100000),
    })
    .optional(),
});

// Helper: Validate redirect URI strictly against exact allowlist (prevents open redirect)
export function isRedirectUriAllowed(redirectUri: string, allowlist: string[]): boolean {
  try {
    const parsed = new URL(redirectUri);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    return allowlist.some((allowed) => {
      try {
        const a = new URL(allowed);
        return (
          a.protocol === parsed.protocol &&
          a.host === parsed.host &&
          a.pathname === parsed.pathname
        );
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}
