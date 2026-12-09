import type {
  AppGroupRecord,
  ApplicationRecord,
  AppMembershipRecord,
  AuditLogRecord,
  DailyQuotaUsage,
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
import type { DataStore, RecordQueryOptions } from "./types.js";

function clone<T>(value: T): T {
  return structuredClone(value);
}

function paginate<T>(
  items: T[],
  limit: number,
  cursor?: string,
  getKey?: (item: T) => string
): PaginatedResult<T> {
  let startIndex = 0;
  if (cursor && getKey) {
    const idx = items.findIndex((i) => getKey(i) === cursor);
    if (idx >= 0) startIndex = idx + 1;
  } else if (cursor) {
    const offset = Number.parseInt(cursor, 10);
    if (Number.isFinite(offset) && offset >= 0) startIndex = offset;
  }

  const slice = items.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < items.length;
  const lastItem = slice[slice.length - 1];
  const nextCursor =
    hasMore && lastItem ? (getKey ? getKey(lastItem) : String(startIndex + limit)) : null;

  return {
    items: slice.map((item) => clone(item)),
    nextCursor,
    hasMore,
    limit,
  };
}

export class MemoryDataStore implements DataStore {
  private readonly users = new Map<string, UserRecord>();
  private readonly applications = new Map<string, ApplicationRecord>();
  private readonly appGroups = new Map<string, AppGroupRecord>();
  private readonly memberships = new Map<string, AppMembershipRecord>();
  private readonly devices = new Map<string, TrustedDeviceRecord>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly challenges = new Map<string, LoginChallengeRecord>();
  private readonly challengeLocks = new Map<string, Promise<unknown>>();
  private readonly ssoCodes = new Map<string, SsoAuthCodeRecord>();
  private readonly records = new Map<string, UniversalRecord>();
  private readonly sharedProgress = new Map<string, SharedLearningProgressRecord>();
  private readonly userSettings = new Map<string, UserAppSettingsRecord>();
  private systemSettings: SystemSettingsRecord | null = null;
  private readonly auditLogs: AuditLogRecord[] = [];
  private readonly quotaUsage = new Map<string, DailyQuotaUsage>();

  private recordKey(userId: string, appId: string, collectionId: string, recordId: string): string {
    return `${userId}::${appId}::${collectionId}::${recordId}`;
  }

  private sharedKey(userId: string, globalItemId: string): string {
    return `${userId}::${globalItemId}`;
  }

  private deviceKey(userId: string, deviceId: string): string {
    return `${userId}::${deviceId}`;
  }

  private settingsKey(userId: string, appId: string): string {
    return `${userId}::${appId}`;
  }

  // --- Users ---
  async getUserByUid(uid: string): Promise<UserRecord | null> {
    const found = this.users.get(uid);
    return found ? clone(found) : null;
  }

  async getUserByUserId(userId: string): Promise<UserRecord | null> {
    const target = userId.toLowerCase();
    for (const u of this.users.values()) {
      if (u.userId.toLowerCase() === target) return clone(u);
    }
    return null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const target = email.toLowerCase();
    for (const u of this.users.values()) {
      if (u.email.toLowerCase() === target) return clone(u);
    }
    return null;
  }

  async saveUser(user: UserRecord): Promise<void> {
    this.users.set(user.uid, clone(user));
  }

  async listUsers(limit: number, cursor?: string): Promise<PaginatedResult<UserRecord>> {
    const sorted = Array.from(this.users.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    return paginate(sorted, limit, cursor, (u) => u.uid);
  }

  // --- Applications ---
  async getApplication(appId: string): Promise<ApplicationRecord | null> {
    const found = this.applications.get(appId);
    return found ? clone(found) : null;
  }

  async saveApplication(app: ApplicationRecord): Promise<void> {
    this.applications.set(app.appId, clone(app));
  }

  async deleteApplication(appId: string): Promise<void> {
    this.applications.delete(appId);
  }

  async listApplications(): Promise<ApplicationRecord[]> {
    return Array.from(this.applications.values())
      .sort((a, b) => a.appId.localeCompare(b.appId))
      .map((a) => clone(a));
  }

  async getAppGroup(groupId: string): Promise<AppGroupRecord | null> {
    const found = this.appGroups.get(groupId);
    return found ? clone(found) : null;
  }

  async saveAppGroup(group: AppGroupRecord): Promise<void> {
    this.appGroups.set(group.groupId, clone(group));
  }

  async listAppGroups(): Promise<AppGroupRecord[]> {
    return Array.from(this.appGroups.values()).map((g) => clone(g));
  }

  async listAppMembershipsForUser(uid: string): Promise<AppMembershipRecord[]> {
    return Array.from(this.memberships.values())
      .filter((m) => m.userId === uid)
      .map((m) => clone(m));
  }

  async saveAppMembership(membership: AppMembershipRecord): Promise<void> {
    this.memberships.set(membership.membershipId, clone(membership));
  }

  // --- Trusted Devices ---
  async getDevice(userId: string, deviceId: string): Promise<TrustedDeviceRecord | null> {
    const found = this.devices.get(this.deviceKey(userId, deviceId));
    return found ? clone(found) : null;
  }

  async findDeviceByTokenHash(tokenHash: string): Promise<TrustedDeviceRecord | null> {
    for (const d of this.devices.values()) {
      if (d.tokenHash && d.tokenHash === tokenHash) {
        return clone(d);
      }
    }
    return null;
  }

  async saveDevice(device: TrustedDeviceRecord): Promise<void> {
    const key = this.deviceKey(device.userId, device.deviceId);
    const current = this.devices.get(key);
    if (current?.status === "REVOKED" || current?.revokedAt) return;
    this.devices.set(key, clone(device));
  }

  async listDevicesByUser(userId: string): Promise<TrustedDeviceRecord[]> {
    return Array.from(this.devices.values())
      .filter((d) => d.userId === userId)
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      .map((d) => clone(d));
  }

  async listAllDevices(
    limit: number,
    cursor?: string
  ): Promise<PaginatedResult<TrustedDeviceRecord>> {
    const sorted = Array.from(this.devices.values()).sort((a, b) =>
      b.lastActiveAt.localeCompare(a.lastActiveAt)
    );
    return paginate(sorted, limit, cursor, (d) => `${d.userId}::${d.deviceId}`);
  }

  // --- Sessions ---
  async getSession(sessionId: string): Promise<SessionRecord | null> {
    const found = this.sessions.get(sessionId);
    return found ? clone(found) : null;
  }

  async findSessionByRefreshHash(refreshHash: string): Promise<SessionRecord | null> {
    for (const s of this.sessions.values()) {
      if (s.refreshTokenHash === refreshHash) return clone(s);
    }
    return null;
  }

  async saveSession(session: SessionRecord, expectedRefreshHash?: string): Promise<boolean> {
    const current = this.sessions.get(session.sessionId);
    if (current?.status === "REVOKED" || current?.revokedAt) return false;
    if (current?.status === "EXPIRED" && session.status === "ACTIVE") return false;
    if (expectedRefreshHash !== undefined && current?.refreshTokenHash !== expectedRefreshHash) return false;
    const saved = current && expectedRefreshHash === undefined
      ? { ...session, accessTokenHash: current.accessTokenHash, refreshTokenHash: current.refreshTokenHash }
      : session;
    this.sessions.set(session.sessionId, clone(saved));
    return true;
  }

  async listSessionsByUser(userId: string): Promise<SessionRecord[]> {
    return Array.from(this.sessions.values())
      .filter((s) => s.userId === userId)
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      .map((s) => clone(s));
  }

  async listAllSessions(limit: number, cursor?: string): Promise<PaginatedResult<SessionRecord>> {
    const sorted = Array.from(this.sessions.values()).sort((a, b) =>
      b.lastActiveAt.localeCompare(a.lastActiveAt)
    );
    return paginate(sorted, limit, cursor, (s) => s.sessionId);
  }

  // --- Login Challenges (serialized atomic lock per challengeId) ---
  async getChallenge(challengeId: string): Promise<LoginChallengeRecord | null> {
    const found = this.challenges.get(challengeId);
    return found ? clone(found) : null;
  }

  async saveChallenge(challenge: LoginChallengeRecord): Promise<void> {
    this.challenges.set(challenge.challengeId, clone(challenge));
  }

  async listPendingChallengesByUser(userId: string): Promise<LoginChallengeRecord[]> {
    return Array.from(this.challenges.values())
      .filter((c) => c.userId === userId && c.status === "PENDING")
      .map((c) => clone(c));
  }

  async runChallengeTransaction<T>(
    challengeId: string,
    fn: (challenge: LoginChallengeRecord | null) => Promise<{
      result: T;
      updated?: LoginChallengeRecord;
    }>
  ): Promise<T> {
    const previous = this.challengeLocks.get(challengeId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.challengeLocks.set(challengeId, chained);

    await previous;
    try {
      const existing = this.challenges.get(challengeId);
      const { result, updated } = await fn(existing ? clone(existing) : null);
      if (updated) {
        this.challenges.set(challengeId, clone(updated));
      }
      return result;
    } finally {
      release();
      if (this.challengeLocks.get(challengeId) === chained) {
        this.challengeLocks.delete(challengeId);
      }
    }
  }

  // --- SSO Auth Codes (atomic single-use) ---
  async saveSsoCode(record: SsoAuthCodeRecord): Promise<void> {
    this.ssoCodes.set(record.codeHash, clone(record));
  }

  async consumeSsoCode(codeHash: string, nowIso: string): Promise<SsoAuthCodeRecord | null> {
    const existing = this.ssoCodes.get(codeHash);
    if (!existing) return null;
    if (existing.usedAt !== null) return null;
    if (existing.expiresAt <= nowIso) return null;
    existing.usedAt = nowIso;
    this.ssoCodes.set(codeHash, existing);
    return clone(existing);
  }

  // --- Universal Records ---
  async getRecord(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): Promise<UniversalRecord | null> {
    const found = this.records.get(this.recordKey(userId, appId, collectionId, recordId));
    return found ? clone(found) : null;
  }

  async findRecordByItemId(
    userId: string,
    appId: string,
    collectionId: string,
    itemId: string
  ): Promise<UniversalRecord | null> {
    for (const r of this.records.values()) {
      if (
        r.userId === userId &&
        r.appId === appId &&
        r.collectionId === collectionId &&
        r.itemId === itemId
      ) {
        return clone(r);
      }
    }
    return null;
  }

  async saveRecord(record: UniversalRecord): Promise<void> {
    this.records.set(
      this.recordKey(record.userId, record.appId, record.collectionId, record.recordId),
      clone(record)
    );
  }

  async deleteRecord(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): Promise<void> {
    this.records.delete(this.recordKey(userId, appId, collectionId, recordId));
  }

  async listCollections(userId: string, appId: string): Promise<string[]> {
    const set = new Set<string>();
    for (const r of this.records.values()) {
      if (r.userId === userId && r.appId === appId) {
        set.add(r.collectionId);
      }
    }
    return Array.from(set).sort();
  }

  async queryRecords(options: RecordQueryOptions): Promise<PaginatedResult<UniversalRecord>> {
    const searchLower = options.search?.toLowerCase();
    const filtered = Array.from(this.records.values())
      .filter((r) => {
        if (options.userId && r.userId !== options.userId) return false;
        if (options.appId && r.appId !== options.appId) return false;
        if (options.collectionId && r.collectionId !== options.collectionId) return false;
        if (options.category && r.category !== options.category) return false;
        if (options.tag && !r.tags.includes(options.tag)) return false;
        if (options.status && r.status !== options.status) return false;
        if (options.itemType && r.itemType !== options.itemType) return false;
        if (options.hidden !== undefined && r.hidden !== options.hidden) return false;
        if (options.favorite !== undefined && r.favorite !== options.favorite) return false;
        if (options.updatedAfter && r.updatedAt <= options.updatedAfter) return false;
        if (searchLower) {
          const contentText =
            typeof r.content === "string" ? r.content : JSON.stringify(r.content);
          const haystack = `${r.title} ${r.itemId} ${r.note} ${r.tags.join(" ")} ${contentText}`.toLowerCase();
          if (!haystack.includes(searchLower)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmp = b.updatedAt.localeCompare(a.updatedAt);
        return cmp !== 0 ? cmp : a.recordId.localeCompare(b.recordId);
      });

    return paginate(
      filtered,
      options.limit,
      options.cursor,
      (r) => `${r.userId}::${r.appId}::${r.collectionId}::${r.recordId}`
    );
  }

  // --- Shared Learning Progress ---
  async getSharedProgress(
    userId: string,
    globalItemId: string
  ): Promise<SharedLearningProgressRecord | null> {
    const found = this.sharedProgress.get(this.sharedKey(userId, globalItemId));
    return found ? clone(found) : null;
  }

  async saveSharedProgress(record: SharedLearningProgressRecord): Promise<void> {
    this.sharedProgress.set(this.sharedKey(record.userId, record.globalItemId), clone(record));
  }

  async listSharedProgress(userId: string): Promise<SharedLearningProgressRecord[]> {
    return Array.from(this.sharedProgress.values())
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((p) => clone(p));
  }

  // --- Settings ---
  async getUserAppSettings(userId: string, appId: string): Promise<UserAppSettingsRecord | null> {
    const found = this.userSettings.get(this.settingsKey(userId, appId));
    return found ? clone(found) : null;
  }

  async saveUserAppSettings(settings: UserAppSettingsRecord): Promise<void> {
    this.userSettings.set(this.settingsKey(settings.userId, settings.appId), clone(settings));
  }

  async listUserAppSettings(userId?: string, appId?: string): Promise<UserAppSettingsRecord[]> {
    return Array.from(this.userSettings.values())
      .filter((s) => (!userId || s.userId === userId) && (!appId || s.appId === appId))
      .map((s) => clone(s));
  }

  async getSystemSettings(): Promise<SystemSettingsRecord | null> {
    return this.systemSettings ? clone(this.systemSettings) : null;
  }

  async saveSystemSettings(settings: SystemSettingsRecord): Promise<void> {
    this.systemSettings = clone(settings);
  }

  // --- Audit Logs ---
  async saveAuditLog(log: AuditLogRecord): Promise<void> {
    this.auditLogs.push(clone(log));
  }

  async queryAuditLogs(options: {
    userId?: string;
    appId?: string;
    eventType?: string;
    severity?: string;
    limit: number;
    cursor?: string;
  }): Promise<PaginatedResult<AuditLogRecord>> {
    const filtered = this.auditLogs
      .filter((l) => {
        if (options.userId && l.userId !== options.userId) return false;
        if (options.appId && l.appId !== options.appId) return false;
        if (options.eventType && l.eventType !== options.eventType) return false;
        if (options.severity && l.severity !== options.severity) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return paginate(filtered, options.limit, options.cursor, (l) => l.logId);
  }

  // --- Quota Usage ---
  async getDailyQuotaUsage(dateUtc: string): Promise<DailyQuotaUsage | null> {
    const found = this.quotaUsage.get(dateUtc);
    return found ? clone(found) : null;
  }

  async saveDailyQuotaUsage(usage: DailyQuotaUsage): Promise<void> {
    this.quotaUsage.set(usage.dateUtc, clone(usage));
  }

  // --- Free Cleanup ---
  async cleanupExpired(params: {
    nowIso: string;
    logCutoffIso: string;
  }): Promise<{ deletedChallenges: number; expiredSessions: number; deletedLogs: number }> {
    let deletedChallenges = 0;
    for (const [id, ch] of this.challenges.entries()) {
      if (ch.expiresAt <= params.nowIso || ch.status !== "PENDING") {
        this.challenges.delete(id);
        deletedChallenges++;
      }
    }

    let expiredSessions = 0;
    for (const [id, ses] of this.sessions.entries()) {
      if (ses.status === "ACTIVE" && ses.expiresAt <= params.nowIso) {
        ses.status = "EXPIRED";
        this.sessions.set(id, ses);
        expiredSessions++;
      }
    }

    let deletedLogs = 0;
    for (let i = this.auditLogs.length - 1; i >= 0; i--) {
      if (this.auditLogs[i]!.createdAt < params.logCutoffIso) {
        this.auditLogs.splice(i, 1);
        deletedLogs++;
      }
    }

    return { deletedChallenges, expiredSessions, deletedLogs };
  }
}
