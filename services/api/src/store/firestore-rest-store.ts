import { createGoogleServiceAccountJwt } from "@ucb/auth-core";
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

// =============================================================================
// Cloud Firestore REST API v1 DataStore
// Works natively in Cloudflare Workers Free (pure fetch + Web Crypto RS256 OAuth2)
// AND against the local Firebase Firestore Emulator (FIRESTORE_EMULATOR_HOST).
// =============================================================================

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreDocument {
  name?: string;
  updateTime?: string;
  fields?: Record<string, FirestoreValue>;
}

function toFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === "string") return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((v) => toFirestoreValue(v)) } };
  }
  if (typeof value === "object") {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return val.doubleValue;
  if ("stringValue" in val) return val.stringValue;
  if ("arrayValue" in val) {
    return (val.arrayValue.values ?? []).map((v) => fromFirestoreValue(v));
  }
  if ("mapValue" in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function encodeDoc(obj: object): FirestoreDocument {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return { fields };
}

function decodeDoc<T>(doc: FirestoreDocument): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out as T;
}

function encodeDocId(raw: string): string {
  return encodeURIComponent(raw);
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
  }
  const slice = items.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < items.length;
  const last = slice[slice.length - 1];
  return {
    items: slice,
    nextCursor: hasMore && last && getKey ? getKey(last) : null,
    hasMore,
    limit,
  };
}

export interface FirestoreRestConfig {
  projectId: string;
  emulatorHost?: string;
  serviceAccountEmail?: string;
  serviceAccountPrivateKey?: string;
  fetchImpl?: typeof fetch;
}

export class FirestoreRestDataStore implements DataStore {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

  constructor(private readonly cfg: FirestoreRestConfig) {
    this.fetchFn = cfg.fetchImpl ?? ((...args) => fetch(...args));
    if (cfg.emulatorHost) {
      this.baseUrl = `http://${cfg.emulatorHost}/v1/projects/${cfg.projectId}/databases/(default)/documents`;
    } else {
      this.baseUrl = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents`;
    }
  }

  private async getAuthHeader(): Promise<string> {
    if (this.cfg.emulatorHost) {
      // Firebase Firestore Emulator accepts "Bearer owner" to bypass security rules as admin server
      return "Bearer owner";
    }
    if (!this.cfg.serviceAccountEmail || !this.cfg.serviceAccountPrivateKey) {
      throw new Error("Missing Google Service Account credentials for Cloud Firestore REST API");
    }
    const now = Date.now();
    if (this.cachedAccessToken && this.cachedAccessToken.expiresAtMs - 60_000 > now) {
      return `Bearer ${this.cachedAccessToken.token}`;
    }

    const assertion = await createGoogleServiceAccountJwt({
      clientEmail: this.cfg.serviceAccountEmail,
      privateKeyPem: this.cfg.serviceAccountPrivateKey,
      scopes: ["https://www.googleapis.com/auth/datastore"],
    });

    const res = await this.fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!res.ok) {
      throw new Error(`Failed to obtain Google OAuth2 token: HTTP ${res.status}`);
    }
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.cachedAccessToken = {
      token: body.access_token,
      expiresAtMs: now + (body.expires_in || 3600) * 1000,
    };
    return `Bearer ${body.access_token}`;
  }

  private async getDocument(docPath: string): Promise<FirestoreDocument | null> {
    const auth = await this.getAuthHeader();
    const res = await this.fetchFn(`${this.baseUrl}/${docPath}`, {
      headers: { Authorization: auth },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Firestore GET ${docPath} failed: HTTP ${res.status}`);
    }
    return (await res.json()) as FirestoreDocument;
  }

  private async getDoc<T>(docPath: string): Promise<T | null> {
    const doc = await this.getDocument(docPath);
    return doc ? decodeDoc<T>(doc) : null;
  }

  private async updateDocument<T extends object, R>(
    path: string,
    update: (value: T | null) => Promise<{ result: R; updated?: T }>,
  ): Promise<R> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const doc = await this.getDocument(path);
      const { result, updated } = await update(doc ? decodeDoc<T>(doc) : null);
      if (!updated) return result;
      if (!doc?.name || !doc.updateTime) throw new Error("Missing Firestore document name or update time");

      const res = await this.fetchFn(this.baseUrl + ":commit", {
        method: "POST",
        headers: { Authorization: await this.getAuthHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({
          writes: [{
            update: { ...encodeDoc(updated), name: doc.name },
            currentDocument: { updateTime: doc.updateTime },
          }],
        }),
      });
      if (res.ok) return result;
      const failure = (await res.json().catch(() => null)) as { error?: { status?: string } } | null;
      if (failure?.error?.status !== "FAILED_PRECONDITION" && failure?.error?.status !== "ABORTED") {
        throw new Error("Firestore conditional update failed: HTTP " + res.status);
      }
    }
    throw new Error("Firestore document changed repeatedly during conditional update");
  }

  private async commitMirroredRecord<T extends object>(
    primary: string,
    mirror: string,
    merge: (current: T | null) => T | null,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.getDocument(primary);
      const next = merge(current ? decodeDoc<T>(current) : null);
      if (!next) return false;
      if (current && !current.updateTime) throw new Error("Missing Firestore document update time");

      const prefix = this.baseUrl.split("/v1/")[1];
      const update = (path: string) => ({
        ...encodeDoc(next),
        name: prefix + "/" + path.split("/").map(decodeURIComponent).join("/"),
      });
      const response = await this.fetchFn(this.baseUrl + ":commit", {
        method: "POST",
        headers: { Authorization: await this.getAuthHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ writes: [
          {
            update: update(primary),
            currentDocument: current ? { updateTime: current.updateTime } : { exists: false },
          },
          { update: update(mirror) },
        ] }),
      });
      if (response.ok) return true;
      const failure = (await response.json().catch(() => null)) as { error?: { status?: string } } | null;
      if (!["FAILED_PRECONDITION", "ABORTED", "ALREADY_EXISTS"].includes(failure?.error?.status ?? "")) {
        throw new Error("Firestore mirrored write failed: HTTP " + response.status);
      }
    }
    throw new Error("Firestore record changed repeatedly during conditional update");
  }

  private async setDoc(docPath: string, data: object): Promise<void> {
    const auth = await this.getAuthHeader();
    const res = await this.fetchFn(`${this.baseUrl}/${docPath}`, {
      method: "PATCH",
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(encodeDoc(data)),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Firestore PATCH ${docPath} failed: HTTP ${res.status} ${text}`);
    }
  }

  private async deleteDoc(docPath: string): Promise<void> {
    const auth = await this.getAuthHeader();
    const res = await this.fetchFn(`${this.baseUrl}/${docPath}`, {
      method: "DELETE",
      headers: { Authorization: auth },
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Firestore DELETE ${docPath} failed: HTTP ${res.status}`);
    }
  }

  private async listCollection<T>(collectionPath: string, pageSize = 200): Promise<T[]> {
    const auth = await this.getAuthHeader();
    const results: T[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(`${this.baseUrl}/${collectionPath}`);
      url.searchParams.set("pageSize", String(pageSize));
      if (pageToken) url.searchParams.set("pageToken", pageToken);

      const res = await this.fetchFn(url.toString(), {
        headers: { Authorization: auth },
      });
      if (res.status === 404) break;
      if (!res.ok) {
        throw new Error(`Firestore LIST ${collectionPath} failed: HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        documents?: FirestoreDocument[];
        nextPageToken?: string;
      };
      for (const doc of data.documents ?? []) {
        results.push(decodeDoc<T>(doc));
      }
      pageToken = data.nextPageToken;
    } while (pageToken && results.length < 1000);

    return results;
  }

  // --- Users ---
  async getUserByUid(uid: string): Promise<UserRecord | null> {
    return this.getDoc<UserRecord>(`users/${encodeDocId(uid)}`);
  }

  async getUserByUserId(userId: string): Promise<UserRecord | null> {
    const users = await this.listCollection<UserRecord>("users");
    const target = userId.toLowerCase();
    return users.find((u) => u.userId.toLowerCase() === target) ?? null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const users = await this.listCollection<UserRecord>("users");
    const target = email.toLowerCase();
    return users.find((u) => u.email.toLowerCase() === target) ?? null;
  }

  async saveUser(user: UserRecord): Promise<void> {
    await this.setDoc(`users/${encodeDocId(user.uid)}`, user);
  }

  async listUsers(limit: number, cursor?: string): Promise<PaginatedResult<UserRecord>> {
    const users = (await this.listCollection<UserRecord>("users")).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    return paginate(users, limit, cursor, (u) => u.uid);
  }

  // --- Applications ---
  async getApplication(appId: string): Promise<ApplicationRecord | null> {
    return this.getDoc<ApplicationRecord>(`applications/${encodeDocId(appId)}`);
  }

  async saveApplication(app: ApplicationRecord): Promise<void> {
    await this.setDoc(`applications/${encodeDocId(app.appId)}`, app);
  }

  async deleteApplication(appId: string): Promise<void> {
    await this.deleteDoc(`applications/${encodeDocId(appId)}`);
  }

  async listApplications(): Promise<ApplicationRecord[]> {
    const apps = await this.listCollection<ApplicationRecord>("applications");
    return apps.sort((a, b) => a.appId.localeCompare(b.appId));
  }

  async getAppGroup(groupId: string): Promise<AppGroupRecord | null> {
    return this.getDoc<AppGroupRecord>(`appGroups/${encodeDocId(groupId)}`);
  }

  async saveAppGroup(group: AppGroupRecord): Promise<void> {
    await this.setDoc(`appGroups/${encodeDocId(group.groupId)}`, group);
  }

  async listAppGroups(): Promise<AppGroupRecord[]> {
    return this.listCollection<AppGroupRecord>("appGroups");
  }

  async listAppMembershipsForUser(uid: string): Promise<AppMembershipRecord[]> {
    const all = await this.listCollection<AppMembershipRecord>("appMemberships");
    return all.filter((m) => m.userId === uid);
  }

  async saveAppMembership(membership: AppMembershipRecord): Promise<void> {
    await this.setDoc(`appMemberships/${encodeDocId(membership.membershipId)}`, membership);
  }

  // --- Trusted Devices ---
  async getDevice(userId: string, deviceId: string): Promise<TrustedDeviceRecord | null> {
    return this.getDoc<TrustedDeviceRecord>(
      `users/${encodeDocId(userId)}/devices/${encodeDocId(deviceId)}`
    );
  }

  async findDeviceByTokenHash(tokenHash: string): Promise<TrustedDeviceRecord | null> {
    const all = await this.listCollection<TrustedDeviceRecord>("trustedDevices");
    return all.find((d) => d.tokenHash === tokenHash) ?? null;
  }

  async saveDevice(device: TrustedDeviceRecord): Promise<void> {
    await this.commitMirroredRecord<TrustedDeviceRecord>(
      "trustedDevices/" + encodeDocId(device.deviceId),
      "users/" + encodeDocId(device.userId) + "/devices/" + encodeDocId(device.deviceId),
      (current) => current?.revokedAt || current?.status === "REVOKED" ? null : device,
    );
  }

  async listDevicesByUser(userId: string): Promise<TrustedDeviceRecord[]> {
    const list = await this.listCollection<TrustedDeviceRecord>(
      `users/${encodeDocId(userId)}/devices`
    );
    return list.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  }

  async listAllDevices(
    limit: number,
    cursor?: string
  ): Promise<PaginatedResult<TrustedDeviceRecord>> {
    const all = (await this.listCollection<TrustedDeviceRecord>("trustedDevices")).sort((a, b) =>
      b.lastActiveAt.localeCompare(a.lastActiveAt)
    );
    return paginate(all, limit, cursor, (d) => d.deviceId);
  }

  // --- Sessions ---
  async getSession(sessionId: string): Promise<SessionRecord | null> {
    return this.getDoc<SessionRecord>(`sessions/${encodeDocId(sessionId)}`);
  }

  async findSessionByRefreshHash(refreshHash: string): Promise<SessionRecord | null> {
    const all = await this.listCollection<SessionRecord>("sessions");
    return all.find((s) => s.refreshTokenHash === refreshHash) ?? null;
  }

  async saveSession(session: SessionRecord, expectedRefreshHash?: string): Promise<boolean> {
    return this.commitMirroredRecord<SessionRecord>(
      "sessions/" + encodeDocId(session.sessionId),
      "users/" + encodeDocId(session.userId) + "/sessions/" + encodeDocId(session.sessionId),
      (current) => {
        if (current?.status === "REVOKED" || current?.revokedAt) return null;
        if (expectedRefreshHash !== undefined) {
          return current?.status === "ACTIVE" && current.refreshTokenHash === expectedRefreshHash
            ? session : null;
        }
        if (!current) return session;
        if (current.status === "EXPIRED" && session.status === "ACTIVE") return null;
        return {
          ...session,
          accessTokenHash: current.accessTokenHash,
          refreshTokenHash: current.refreshTokenHash,
        };
      },
    );
  }

  async listSessionsByUser(userId: string): Promise<SessionRecord[]> {
    const list = await this.listCollection<SessionRecord>(
      `users/${encodeDocId(userId)}/sessions`
    );
    return list.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  }

  async listAllSessions(limit: number, cursor?: string): Promise<PaginatedResult<SessionRecord>> {
    const all = (await this.listCollection<SessionRecord>("sessions")).sort((a, b) =>
      b.lastActiveAt.localeCompare(a.lastActiveAt)
    );
    return paginate(all, limit, cursor, (s) => s.sessionId);
  }

  // --- Login Challenges ---
  async getChallenge(challengeId: string): Promise<LoginChallengeRecord | null> {
    return this.getDoc<LoginChallengeRecord>(`loginChallenges/${encodeDocId(challengeId)}`);
  }

  async saveChallenge(challenge: LoginChallengeRecord): Promise<void> {
    await this.setDoc(`loginChallenges/${encodeDocId(challenge.challengeId)}`, challenge);
  }

  async listPendingChallengesByUser(userId: string): Promise<LoginChallengeRecord[]> {
    const all = await this.listCollection<LoginChallengeRecord>("loginChallenges");
    return all.filter((c) => c.userId === userId && c.status === "PENDING");
  }

  async runChallengeTransaction<T>(
    challengeId: string,
    fn: (challenge: LoginChallengeRecord | null) => Promise<{
      result: T;
      updated?: LoginChallengeRecord;
    }>
  ): Promise<T> {
    return this.updateDocument<LoginChallengeRecord, T>(
      "loginChallenges/" + encodeDocId(challengeId),
      fn,
    );
  }

  // --- SSO Auth Codes ---
  async saveSsoCode(record: SsoAuthCodeRecord): Promise<void> {
    await this.setDoc(`ssoCodes/${encodeDocId(record.codeHash)}`, record);
  }

  async consumeSsoCode(codeHash: string, nowIso: string): Promise<SsoAuthCodeRecord | null> {
    return this.updateDocument<SsoAuthCodeRecord, SsoAuthCodeRecord | null>(
      "ssoCodes/" + encodeDocId(codeHash),
      async (existing) => {
        if (!existing || existing.usedAt !== null || existing.expiresAt <= nowIso) {
          return { result: null };
        }
        const updated = { ...existing, usedAt: nowIso };
        return { result: updated, updated };
      },
    );
  }

  // --- Universal Records ---
  // Stored both under structured user subcollection path and flat index collection for admin queries
  private userRecordPath(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): string {
    return `users/${encodeDocId(userId)}/appData/${encodeDocId(appId)}/collections/${encodeDocId(
      collectionId
    )}/records/${encodeDocId(recordId)}`;
  }

  private flatRecordId(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): string {
    return encodeDocId(`${userId}__${appId}__${collectionId}__${recordId}`);
  }

  async getRecord(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): Promise<UniversalRecord | null> {
    return this.getDoc<UniversalRecord>(
      this.userRecordPath(userId, appId, collectionId, recordId)
    );
  }

  async findRecordByItemId(
    userId: string,
    appId: string,
    collectionId: string,
    itemId: string
  ): Promise<UniversalRecord | null> {
    const items = await this.listCollection<UniversalRecord>(
      `users/${encodeDocId(userId)}/appData/${encodeDocId(appId)}/collections/${encodeDocId(
        collectionId
      )}/records`
    );
    return items.find((r) => r.itemId === itemId) ?? null;
  }

  async saveRecord(record: UniversalRecord): Promise<void> {
    await Promise.all([
      this.setDoc(
        this.userRecordPath(record.userId, record.appId, record.collectionId, record.recordId),
        record
      ),
      this.setDoc(
        `learningRecords/${this.flatRecordId(
          record.userId,
          record.appId,
          record.collectionId,
          record.recordId
        )}`,
        record
      ),
    ]);
  }

  async deleteRecord(
    userId: string,
    appId: string,
    collectionId: string,
    recordId: string
  ): Promise<void> {
    await Promise.all([
      this.deleteDoc(this.userRecordPath(userId, appId, collectionId, recordId)),
      this.deleteDoc(
        `learningRecords/${this.flatRecordId(userId, appId, collectionId, recordId)}`
      ),
    ]);
  }

  async listCollections(userId: string, appId: string): Promise<string[]> {
    const all = await this.listCollection<UniversalRecord>("learningRecords");
    const set = new Set<string>();
    for (const r of all) {
      if (r.userId === userId && r.appId === appId) set.add(r.collectionId);
    }
    return Array.from(set).sort();
  }

  async queryRecords(options: RecordQueryOptions): Promise<PaginatedResult<UniversalRecord>> {
    let source: UniversalRecord[];
    if (options.userId && options.appId && options.collectionId) {
      source = await this.listCollection<UniversalRecord>(
        `users/${encodeDocId(options.userId)}/appData/${encodeDocId(
          options.appId
        )}/collections/${encodeDocId(options.collectionId)}/records`
      );
    } else {
      source = await this.listCollection<UniversalRecord>("learningRecords");
    }

    const searchLower = options.search?.toLowerCase();
    const filtered = source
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
    return this.getDoc<SharedLearningProgressRecord>(
      `users/${encodeDocId(userId)}/learningProgress/${encodeDocId(globalItemId)}`
    );
  }

  async saveSharedProgress(record: SharedLearningProgressRecord): Promise<void> {
    await this.setDoc(
      `users/${encodeDocId(record.userId)}/learningProgress/${encodeDocId(record.globalItemId)}`,
      record
    );
  }

  async listSharedProgress(userId: string): Promise<SharedLearningProgressRecord[]> {
    const items = await this.listCollection<SharedLearningProgressRecord>(
      `users/${encodeDocId(userId)}/learningProgress`
    );
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  // --- Settings ---
  async getUserAppSettings(userId: string, appId: string): Promise<UserAppSettingsRecord | null> {
    return this.getDoc<UserAppSettingsRecord>(
      `userSettings/${encodeDocId(`${userId}__${appId}`)}`
    );
  }

  async saveUserAppSettings(settings: UserAppSettingsRecord): Promise<void> {
    await this.setDoc(
      `userSettings/${encodeDocId(`${settings.userId}__${settings.appId}`)}`,
      settings
    );
  }

  async listUserAppSettings(userId?: string, appId?: string): Promise<UserAppSettingsRecord[]> {
    const all = await this.listCollection<UserAppSettingsRecord>("userSettings");
    return all.filter((s) => (!userId || s.userId === userId) && (!appId || s.appId === appId));
  }

  async getSystemSettings(): Promise<SystemSettingsRecord | null> {
    return this.getDoc<SystemSettingsRecord>("systemSettings/global");
  }

  async saveSystemSettings(settings: SystemSettingsRecord): Promise<void> {
    await this.setDoc("systemSettings/global", settings);
  }

  // --- Audit Logs ---
  async saveAuditLog(log: AuditLogRecord): Promise<void> {
    await this.setDoc(`auditLogs/${encodeDocId(log.logId)}`, log);
  }

  async queryAuditLogs(options: {
    userId?: string;
    appId?: string;
    eventType?: string;
    severity?: string;
    limit: number;
    cursor?: string;
  }): Promise<PaginatedResult<AuditLogRecord>> {
    const all = await this.listCollection<AuditLogRecord>("auditLogs");
    const filtered = all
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
    return this.getDoc<DailyQuotaUsage>(`quotaUsage/${encodeDocId(dateUtc)}`);
  }

  async saveDailyQuotaUsage(usage: DailyQuotaUsage): Promise<void> {
    await this.setDoc(`quotaUsage/${encodeDocId(usage.dateUtc)}`, usage);
  }

  // --- Free Cleanup ---
  async cleanupExpired(params: {
    nowIso: string;
    logCutoffIso: string;
  }): Promise<{ deletedChallenges: number; expiredSessions: number; deletedLogs: number }> {
    let deletedChallenges = 0;
    const challenges = await this.listCollection<LoginChallengeRecord>("loginChallenges");
    for (const ch of challenges) {
      if (ch.expiresAt <= params.nowIso || ch.status !== "PENDING") {
        await this.deleteDoc(`loginChallenges/${encodeDocId(ch.challengeId)}`);
        deletedChallenges++;
      }
    }

    let expiredSessions = 0;
    const sessions = await this.listCollection<SessionRecord>("sessions");
    for (const ses of sessions) {
      if (ses.status === "ACTIVE" && ses.expiresAt <= params.nowIso) {
        await this.saveSession({ ...ses, status: "EXPIRED" });
        expiredSessions++;
      }
    }

    let deletedLogs = 0;
    const logs = await this.listCollection<AuditLogRecord>("auditLogs");
    for (const log of logs) {
      if (log.createdAt < params.logCutoffIso) {
        await this.deleteDoc(`auditLogs/${encodeDocId(log.logId)}`);
        deletedLogs++;
      }
    }

    return { deletedChallenges, expiredSessions, deletedLogs };
  }
}
