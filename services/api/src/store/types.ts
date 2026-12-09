import type {
  AppGroupRecord,
  ApplicationRecord,
  AppMembershipRecord,
  AuditLogRecord,
  DailyQuotaUsage,
  ItemType,
  LearningStatus,
  LoginChallengeRecord,
  PaginatedResult,
  SessionRecord,
  SharedLearningProgressRecord,
  SsoAuthCodeRecord,
  SystemSettingsRecord,
  TrustedDeviceRecord,
  UniversalRecord,
  UserAppSettingsRecord,
  UserRecord,
} from "@ucb/shared-types";

export interface RecordQueryOptions {
  userId?: string;
  appId?: string;
  collectionId?: string;
  search?: string;
  category?: string;
  tag?: string;
  status?: LearningStatus;
  itemType?: ItemType;
  hidden?: boolean;
  favorite?: boolean;
  updatedAfter?: string;
  limit: number;
  cursor?: string;
}

export interface DataStore {
  // Users
  getUserByUid(uid: string): Promise<UserRecord | null>;
  getUserByUserId(userId: string): Promise<UserRecord | null>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  saveUser(user: UserRecord): Promise<void>;
  listUsers(limit: number, cursor?: string): Promise<PaginatedResult<UserRecord>>;

  // Applications & Groups & Memberships
  getApplication(appId: string): Promise<ApplicationRecord | null>;
  saveApplication(app: ApplicationRecord): Promise<void>;
  deleteApplication(appId: string): Promise<void>;
  listApplications(): Promise<ApplicationRecord[]>;
  getAppGroup(groupId: string): Promise<AppGroupRecord | null>;
  saveAppGroup(group: AppGroupRecord): Promise<void>;
  listAppGroups(): Promise<AppGroupRecord[]>;
  listAppMembershipsForUser(uid: string): Promise<AppMembershipRecord[]>;
  saveAppMembership(membership: AppMembershipRecord): Promise<void>;

  // Trusted Devices
  getDevice(userId: string, deviceId: string): Promise<TrustedDeviceRecord | null>;
  findDeviceByTokenHash(tokenHash: string): Promise<TrustedDeviceRecord | null>;
  saveDevice(device: TrustedDeviceRecord): Promise<void>;
  listDevicesByUser(userId: string): Promise<TrustedDeviceRecord[]>;
  listAllDevices(limit: number, cursor?: string): Promise<PaginatedResult<TrustedDeviceRecord>>;

  // Sessions
  getSession(sessionId: string): Promise<SessionRecord | null>;
  findSessionByRefreshHash(refreshHash: string): Promise<SessionRecord | null>;
  saveSession(session: SessionRecord, expectedRefreshHash?: string): Promise<boolean>;
  listSessionsByUser(userId: string): Promise<SessionRecord[]>;
  listAllSessions(limit: number, cursor?: string): Promise<PaginatedResult<SessionRecord>>;

  // Login Challenges (with atomic verification lock)
  getChallenge(challengeId: string): Promise<LoginChallengeRecord | null>;
  saveChallenge(challenge: LoginChallengeRecord): Promise<void>;
  listPendingChallengesByUser(userId: string): Promise<LoginChallengeRecord[]>;
  runChallengeTransaction<T>(
    challengeId: string,
    fn: (challenge: LoginChallengeRecord | null) => Promise<{ result: T; updated?: LoginChallengeRecord }>
  ): Promise<T>;

  // SSO Authorization Codes (with atomic single-use consumption)
  saveSsoCode(record: SsoAuthCodeRecord): Promise<void>;
  consumeSsoCode(codeHash: string, nowIso: string): Promise<SsoAuthCodeRecord | null>;

  // Universal Records
  getRecord(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): Promise<UniversalRecord | null>;
  findRecordByItemId(
    userId: string,
    appId: string,
    collectionId: string,
    itemId: string
  ): Promise<UniversalRecord | null>;
  saveRecord(record: UniversalRecord): Promise<void>;
  deleteRecord(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): Promise<void>;
  listCollections(userId: string, appId: string): Promise<string[]>;
  queryRecords(options: RecordQueryOptions): Promise<PaginatedResult<UniversalRecord>>;

  // Shared Learning Progress (Cross-app via GlobalItemId)
  getSharedProgress(
    userId: string,
    globalItemId: string
  ): Promise<SharedLearningProgressRecord | null>;
  saveSharedProgress(record: SharedLearningProgressRecord): Promise<void>;
  listSharedProgress(userId: string): Promise<SharedLearningProgressRecord[]>;

  // User App Settings & System Settings
  getUserAppSettings(userId: string, appId: string): Promise<UserAppSettingsRecord | null>;
  saveUserAppSettings(settings: UserAppSettingsRecord): Promise<void>;
  listUserAppSettings(userId?: string, appId?: string): Promise<UserAppSettingsRecord[]>;
  getSystemSettings(): Promise<SystemSettingsRecord | null>;
  saveSystemSettings(settings: SystemSettingsRecord): Promise<void>;

  // Audit Logs
  saveAuditLog(log: AuditLogRecord): Promise<void>;
  queryAuditLogs(options: {
    userId?: string;
    appId?: string;
    eventType?: string;
    severity?: string;
    limit: number;
    cursor?: string;
  }): Promise<PaginatedResult<AuditLogRecord>>;

  // Quota Usage (App-estimated counters)
  getDailyQuotaUsage(dateUtc: string): Promise<DailyQuotaUsage | null>;
  saveDailyQuotaUsage(usage: DailyQuotaUsage): Promise<void>;

  // Free Cleanup (expired challenges, sessions, old logs)
  cleanupExpired(params: {
    nowIso: string;
    logCutoffIso: string;
  }): Promise<{ deletedChallenges: number; expiredSessions: number; deletedLogs: number }>;
}
