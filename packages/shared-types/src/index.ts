// =============================================================================
// UniversalCloudBackend Shared Domain Types
// All timestamps are ISO-8601 UTC strings (e.g. "2026-12-10T00:00:00.000Z").
// UI layers convert to user timezone (default Asia/Tokyo).
// =============================================================================

export type ISODateString = string;

export type LocaleCode = "zh-CN" | "ja-JP" | "en-US";

export type UserRole = "ADMIN" | "USER";

export type UserStatus = "ACTIVE" | "DISABLED" | "LOCKED";

export type ApplicationStatus = "ACTIVE" | "DISABLED" | "MAINTENANCE" | "ARCHIVED";

export type DeviceStatus = "TRUSTED" | "UNVERIFIED" | "EXPIRED" | "REVOKED";

export type SessionStatus = "ACTIVE" | "EXPIRED" | "REVOKED";

export type AuthLevel = "PASSWORD_ONLY" | "MFA_VERIFIED" | "TRUSTED_DEVICE";

export type ChallengeStatus = "PENDING" | "USED" | "EXPIRED" | "LOCKED" | "SUPERSEDED";

export type ItemType =
  | "WORD"
  | "SENTENCE"
  | "GRAMMAR"
  | "ARTICLE"
  | "LESSON"
  | "KNOWLEDGE"
  | "QUESTION"
  | "COMMAND"
  | "CODE"
  | "LAB"
  | "NOTE"
  | "BOOKMARK"
  | "SETTING"
  | "CUSTOM";

export type LearningStatus = "NEW" | "LEARNING" | "REVIEW" | "MASTERED";

export type SharingScope = "LOCAL" | "GROUP" | "GLOBAL";

export type AppPermission =
  | "records:read"
  | "records:write"
  | "records:delete"
  | "progress:read"
  | "progress:write"
  | "settings:read"
  | "settings:write"
  | "shared:read"
  | "shared:write"
  | "export:read";

export const DEFAULT_APP_PERMISSIONS: AppPermission[] = [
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
];

// --- User ---
export interface UserRecord {
  uid: string;
  userId: string; // Non-email login handle (e.g. "admin")
  email: string; // Firebase Auth email
  verifiedEmail: string; // Pre-bound OTP recipient email (e.g. Hotmail), server-managed only
  displayName: string;
  role: UserRole;
  status: UserStatus;
  allowedAppIds: string[]; // "*" or explicit list of appIds
  locale: LocaleCode;
  timezone: string; // e.g. "Asia/Tokyo"
  createdAt: ISODateString;
  updatedAt: ISODateString;
  lastLoginAt: ISODateString | null;
  passwordChangedAt: ISODateString | null;
}

export interface PublicUser {
  uid: string;
  userId: string;
  email: string;
  maskedVerifiedEmail: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  allowedAppIds: string[];
  locale: LocaleCode;
  timezone: string;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  lastLoginAt: ISODateString | null;
}

// --- Application ---
export interface ApplicationRecord {
  appId: string;
  appName: string;
  description: string;
  category: string;
  repositoryUrl: string;
  websiteUrl: string;
  allowedOrigins: string[];
  redirectUris: string[];
  status: ApplicationStatus;
  icon: string;
  themeColor: string;
  schemaVersion: number;
  groupIds: string[];
  createdAt: ISODateString;
  updatedAt: ISODateString;
  lastAccessAt: ISODateString | null;
  featureFlags: Record<string, boolean>;
  permissions: AppPermission[];
  isDemo?: boolean;
}

export interface AppGroupRecord {
  groupId: string;
  name: string;
  description: string;
  appIds: string[];
  allowCrossAppProgressSharing: boolean;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export interface AppMembershipRecord {
  membershipId: string;
  userId: string; // uid
  appId: string;
  role: "OWNER" | "EDITOR" | "VIEWER";
  permissions: AppPermission[];
  status: "ACTIVE" | "REVOKED";
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

// --- Trusted Device ---
export interface TrustedDeviceRecord {
  deviceId: string;
  userId: string; // uid
  deviceName: string;
  deviceType: "DESKTOP" | "TABLET" | "MOBILE" | "UNKNOWN";
  browser: string;
  operatingSystem: string;
  tokenHash: string | null; // HMAC-SHA256 hash of server-issued 256-bit random token (NEVER plaintext)
  firstLoginAt: ISODateString;
  lastLoginAt: ISODateString;
  lastActiveAt: ISODateString;
  lastIpAddress: string;
  verifiedAt: ISODateString | null;
  trustedUntil: ISODateString | null;
  revokedAt: ISODateString | null;
  status: DeviceStatus;
  lastAppId: string;
}

export interface PublicDevice extends Omit<TrustedDeviceRecord, "tokenHash"> {
  isCurrentDevice?: boolean;
  activityState: "RECENTLY_ACTIVE" | "IDLE" | "OFFLINE" | "REVOKED";
}

// --- Server-Side Session ---
export interface SessionRecord {
  sessionId: string;
  userId: string; // uid
  deviceId: string;
  appId: string;
  accessTokenHash: string;
  refreshTokenHash: string;
  csrfToken: string;
  createdAt: ISODateString;
  lastActiveAt: ISODateString;
  expiresAt: ISODateString;
  revokedAt: ISODateString | null;
  authenticationLevel: AuthLevel;
  status: SessionStatus;
  ipAddress: string;
  userAgent: string;
}

export interface PublicSession {
  sessionId: string;
  userId: string;
  deviceId: string;
  appId: string;
  createdAt: ISODateString;
  lastActiveAt: ISODateString;
  expiresAt: ISODateString;
  revokedAt: ISODateString | null;
  authenticationLevel: AuthLevel;
  status: SessionStatus;
  ipAddress: string;
  isCurrentSession?: boolean;
  activityState: "RECENTLY_ACTIVE" | "IDLE" | "EXPIRED" | "REVOKED";
}

// --- Two-Stage Login Challenge (OTP) ---
export interface LoginChallengeRecord {
  challengeId: string;
  userId: string; // uid
  appId: string;
  deviceId: string;
  otpHash: string | null; // HMAC-SHA256 digest of 6-digit OTP; NEVER plaintext
  otpSentAt: ISODateString | null;
  otpExpiresAt: ISODateString | null;
  resendCount: number;
  attempts: number;
  maxAttempts: number;
  status: ChallengeStatus;
  ipAddress: string;
  userAgent: string;
  browser: string;
  operatingSystem: string;
  createdAt: ISODateString;
  expiresAt: ISODateString;
  usedAt: ISODateString | null;
}

// --- Unified SSO Authorization Code (PKCE) ---
export interface SsoAuthCodeRecord {
  codeHash: string; // HMAC-SHA256 of one-time code
  userId: string; // uid
  sourceSessionId: string;
  deviceId: string;
  appId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  createdAt: ISODateString;
  expiresAt: ISODateString;
  usedAt: ISODateString | null;
}

// --- Universal Data & Learning Record ---
export interface UniversalRecord {
  recordId: string;
  appId: string;
  userId: string; // uid
  collectionId: string;
  itemId: string; // App-local or GlobalItemId
  globalItemId?: string | null;
  itemType: ItemType;
  title: string;
  content: string | Record<string, unknown>;
  language: string;
  category: string;
  tags: string[];
  metadata: Record<string, unknown>;
  status: LearningStatus;
  hidden: boolean;
  favorite: boolean;
  progress: number; // 0..100
  masteryLevel: number; // 0..5
  reviewCount: number;
  correctRate: number | null; // 0..100
  note: string;
  scope: SharingScope;
  groupId?: string | null;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  lastReviewedAt: ISODateString | null;
  nextReviewAt: ISODateString | null;
  schemaVersion: number;
  version: number; // Optimistic lock version
}

// --- Cross-App Shared Learning Progress ---
export interface SharedLearningProgressRecord {
  globalItemId: string;
  userId: string; // uid
  itemType: ItemType;
  scope: SharingScope;
  groupId: string | null;
  sourceAppId: string;
  status: LearningStatus;
  hidden: boolean;
  favorite: boolean;
  progress: number;
  masteryLevel: number;
  reviewCount: number;
  correctRate: number | null;
  note: string;
  confirmedMapping: boolean; // Explicit mapping confirmation (never auto-merge by title)
  mappingVersion: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  lastReviewedAt: ISODateString | null;
  nextReviewAt: ISODateString | null;
  version: number;
}

// --- User / App Settings ---
export interface UserAppSettingsRecord {
  settingId: string;
  userId: string; // uid
  appId: string;
  preferences: Record<string, unknown>;
  updatedAt: ISODateString;
  version: number;
}

// --- System Settings ---
export interface SystemSettingsRecord {
  settingId: "global";
  defaultLocale: LocaleCode;
  defaultTimezone: string;
  allowPublicRegistration: boolean;
  otpTtlSeconds: number;
  otpMaxAttempts: number;
  otpResendCooldownSeconds: number;
  trustedDeviceTtlDays: number;
  sessionTtlHours: number;
  auditLogRetentionDays: number;
  emailProviderName: string;
  quotaLimits: {
    maxDailyReads: number;
    maxDailyWrites: number;
    maxDailyEmails: number;
    maxDailyApiRequests: number;
  };
  updatedAt: ISODateString;
  updatedBy: string;
}

// --- Audit & Login Logs ---
export type AuditEventType =
  | "LOGIN_STAGE1_SUCCESS"
  | "LOGIN_STAGE1_FAILED"
  | "LOGIN_TRUSTED_DEVICE_SUCCESS"
  | "OTP_SENT"
  | "OTP_SEND_BLOCKED"
  | "OTP_VERIFIED"
  | "OTP_FAILED"
  | "OTP_LOCKED"
  | "SESSION_CREATED"
  | "SESSION_REFRESHED"
  | "SESSION_REVOKED"
  | "DEVICE_TRUSTED"
  | "DEVICE_REVOKED"
  | "DEVICE_REVOKE_ALL"
  | "SSO_CODE_ISSUED"
  | "SSO_TOKEN_EXCHANGED"
  | "SSO_REDIRECT_REJECTED"
  | "PASSWORD_CHANGED"
  | "USER_CREATED"
  | "USER_UPDATED"
  | "APP_CREATED"
  | "APP_UPDATED"
  | "APP_DELETED"
  | "APP_ACCESS_DENIED"
  | "DATA_EXPORTED"
  | "DATA_IMPORTED"
  | "SETTINGS_UPDATED"
  | "QUOTA_EXCEEDED"
  | "UNAUTHORIZED_ACCESS";

export interface AuditLogRecord {
  logId: string;
  eventType: AuditEventType;
  severity: "INFO" | "WARN" | "ERROR" | "SECURITY";
  userId: string | null;
  appId: string | null;
  deviceId: string | null;
  sessionId: string | null;
  ipAddress: string;
  userAgent: string;
  requestId: string;
  message: string;
  details: Record<string, unknown>;
  createdAt: ISODateString;
}

// --- Quota Usage (App-Estimated Daily Counters) ---
export interface DailyQuotaUsage {
  dateUtc: string; // YYYY-MM-DD
  estimatedReads: number;
  estimatedWrites: number;
  estimatedEmails: number;
  estimatedApiRequests: number;
  limits: {
    maxDailyReads: number;
    maxDailyWrites: number;
    maxDailyEmails: number;
    maxDailyApiRequests: number;
  };
  note: string; // Explicitly distinguishes estimated app metrics from official GCP billing/quota console
  updatedAt: ISODateString;
}

// --- Backup & Restore ---
export interface BackupEnvelope {
  backupVersion: "1.0.0";
  schemaVersion: number;
  exportedAt: ISODateString;
  scope: "FULL" | "APP" | "USER" | "LEARNING" | "HIDDEN";
  appId?: string;
  userId?: string;
  checksumSha256: string;
  data: {
    applications?: ApplicationRecord[];
    appGroups?: AppGroupRecord[];
    records?: UniversalRecord[];
    sharedLearningProgress?: SharedLearningProgressRecord[];
    userSettings?: UserAppSettingsRecord[];
  };
}

export interface ImportPreviewResult {
  valid: boolean;
  errors: string[];
  summary: {
    applications: number;
    records: number;
    sharedLearningProgress: number;
    userSettings: number;
    duplicates: number;
    conflicts: number;
  };
}

// --- Standard API Response & Errors ---
export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "INVALID_CREDENTIALS"
  | "OTP_REQUIRED"
  | "OTP_INVALID"
  | "OTP_EXPIRED"
  | "OTP_LOCKED"
  | "OTP_COOLDOWN"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "SESSION_REVOKED"
  | "SESSION_EXPIRED"
  | "MFA_REQUIRED"
  | "FORBIDDEN"
  | "APP_DISABLED"
  | "APP_NOT_FOUND"
  | "NOT_FOUND"
  | "CONFLICT"
  | "VERSION_CONFLICT"
  | "INVALID_REDIRECT_URI"
  | "CSRF_FAILED"
  | "QUOTA_EXCEEDED"
  | "EMAIL_DELIVERY_FAILED"
  | "INTERNAL_ERROR";

export interface ApiErrorBody {
  code: ApiErrorCode;
  message: string;
  details?: unknown;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: ApiErrorBody;
  requestId: string;
  timestamp: ISODateString;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
}

// --- Dashboard Statistics ---
export interface AdminStatistics {
  totalApps: number;
  activeApps: number;
  totalUsers: number;
  activeUsers: number;
  recentlyActiveDevices: number;
  activeSessions: number;
  totalRecords: number;
  masteredCount: number;
  hiddenCount: number;
  favoriteCount: number;
  todayLoginCount: number;
  recentSecurityEvents: AuditLogRecord[];
  appProgressSummary: Array<{
    appId: string;
    appName: string;
    total: number;
    mastered: number;
    learning: number;
    review: number;
    hidden: number;
    lastAccessAt: ISODateString | null;
  }>;
  quotaUsage: DailyQuotaUsage;
}

// --- GlobalItemId Helpers ---
export const GLOBAL_ITEM_ID_PATTERN =
  /^[a-z0-9]+:[a-z0-9-]+:[a-z0-9-]+(?::[a-z0-9-]+){0,4}$/;

export function isValidGlobalItemId(id: string): boolean {
  return GLOBAL_ITEM_ID_PATTERN.test(id);
}
