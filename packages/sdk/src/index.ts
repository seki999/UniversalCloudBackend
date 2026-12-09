import type {
  ApiErrorCode,
  ApiResponse,
  ApplicationRecord,
  ItemType,
  LearningStatus,
  LocaleCode,
  PaginatedResult,
  PublicDevice,
  PublicSession,
  PublicUser,
  SharedLearningProgressRecord,
  SharingScope,
  UniversalRecord,
  UserAppSettingsRecord,
} from "@ucb/shared-types";
import { IndexedDbCacheStore, type CacheStore } from "./cache.js";

export interface UniversalBackendSDKConfig {
  appId: string;
  apiBaseUrl: string;
  authCenterUrl?: string;
  locale?: LocaleCode;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  cacheStore?: CacheStore;
}

export interface LoginResult {
  status: "AUTHENTICATED" | "OTP_REQUIRED";
  challengeId?: string;
  deviceId?: string;
  maskedEmail?: string;
  otpTtlSeconds?: number;
  resendCooldownSeconds?: number;
  maxAttempts?: number;
  user?: PublicUser;
  session?: PublicSession;
  device?: PublicDevice;
}

export interface SendOtpResult {
  challengeId: string;
  maskedEmail: string;
  expiresAt: string;
  resendAvailableAt: string;
  provider: string;
  isMockDelivery: boolean;
}

export interface AuthStateSnapshot {
  authenticated: boolean;
  user: PublicUser | null;
  session: PublicSession | null;
  device: PublicDevice | null;
}

export interface LearningActionOptions {
  itemId: string;
  globalItemId?: string | null;
  itemType?: ItemType;
  collectionId?: string;
  title?: string;
  category?: string;
  tags?: string[];
  status?: LearningStatus;
  hidden?: boolean;
  favorite?: boolean;
  progress?: number;
  masteryLevel?: number;
  reviewCountDelta?: number;
  correctRate?: number | null;
  note?: string;
  scope?: SharingScope;
  groupId?: string | null;
  confirmedMapping?: boolean;
  expectedVersion?: number;
}

export interface QueryRecordsOptions {
  collectionId: string;
  limit?: number;
  cursor?: string;
  search?: string;
  category?: string;
  tag?: string;
  status?: LearningStatus;
  itemType?: ItemType;
  hidden?: boolean;
  favorite?: boolean;
  updatedAfter?: string;
}

interface PendingOfflineOp {
  id: string;
  method: string;
  path: string;
  body: unknown;
  createdAt: string;
}

export class SdkError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ApiErrorCode | "NETWORK_ERROR" | "OFFLINE_QUEUED",
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "SdkError";
  }
}

function randomBase64Url(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  let bin = "";
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const arr = new Uint8Array(digest);
  let bin = "";
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export class UniversalBackendSDK {
  public readonly appId: string;
  public readonly apiBaseUrl: string;
  public readonly authCenterUrl?: string;
  public readonly locale: LocaleCode;

  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly storage: Storage | null;
  private readonly cache: CacheStore;

  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private csrfToken: string | null = null;
  private currentUser: PublicUser | null = null;
  private currentSession: PublicSession | null = null;
  private currentDevice: PublicDevice | null = null;

  private readonly inflightGets = new Map<string, Promise<unknown>>();
  private readonly authListeners = new Set<(state: AuthStateSnapshot) => void>();
  private readonly revokedListeners = new Set<(reason: string) => void>();
  private readonly networkListeners = new Set<(online: boolean) => void>();
  private lastSyncedAt: string | null = null;
  private initialized = false;
  private online = typeof navigator !== "undefined" ? navigator.onLine : true;

  private get storageKey(): string {
    return `ucb_session_${this.appId}`;
  }

  private get ssoStorageKey(): string {
    return `ucb_sso_pkce_${this.appId}`;
  }

  constructor(config: UniversalBackendSDKConfig) {
    if (!config.appId || !config.apiBaseUrl) {
      throw new Error("UniversalBackendSDK requires appId and apiBaseUrl");
    }
    this.appId = config.appId;
    this.apiBaseUrl = config.apiBaseUrl.replace(/\/+$/, "");
    this.authCenterUrl = config.authCenterUrl?.replace(/\/+$/, "");
    this.locale = config.locale ?? "zh-CN";
    this.maxRetries = Math.min(5, Math.max(0, config.maxRetries ?? 2));
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 300;
    this.fetchFn = config.fetchImpl ?? ((...args) => fetch(...args));
    this.storage =
      config.storage ??
      (typeof window !== "undefined" && typeof window.sessionStorage !== "undefined"
        ? window.sessionStorage
        : null);
    this.cache = config.cacheStore ?? new IndexedDbCacheStore(config.appId);
  }

  public isOnline(): boolean {
    return this.online;
  }

  public onAuthStateChanged(listener: (state: AuthStateSnapshot) => void): () => void {
    this.authListeners.add(listener);
    listener(this.getAuthSnapshot());
    return () => this.authListeners.delete(listener);
  }

  public onSessionRevoked(listener: (reason: string) => void): () => void {
    this.revokedListeners.add(listener);
    return () => this.revokedListeners.delete(listener);
  }

  public onNetworkStateChanged(listener: (online: boolean) => void): () => void {
    this.networkListeners.add(listener);
    return () => this.networkListeners.delete(listener);
  }

  private getAuthSnapshot(): AuthStateSnapshot {
    return {
      authenticated: this.isAuthenticated(),
      user: this.currentUser,
      session: this.currentSession,
      device: this.currentDevice,
    };
  }

  private emitAuthChange(): void {
    const snap = this.getAuthSnapshot();
    for (const listener of this.authListeners) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private async handleSessionRevoked(reason: string): Promise<void> {
    await this.clearAuthAndSensitiveCache();
    for (const listener of this.revokedListeners) {
      try {
        listener(reason);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private persistTokens(): void {
    if (!this.storage) return;
    if (!this.accessToken) {
      this.storage.removeItem(this.storageKey);
      return;
    }
    // Uses sessionStorage (cleared on browser close); HttpOnly cookies handle persistent trust server-side.
    this.storage.setItem(
      this.storageKey,
      JSON.stringify({
        accessToken: this.accessToken,
        refreshToken: this.refreshToken,
        csrfToken: this.csrfToken,
      })
    );
  }

  private loadPersistedTokens(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        accessToken?: string;
        refreshToken?: string;
        csrfToken?: string;
      };
      this.accessToken = parsed.accessToken ?? null;
      this.refreshToken = parsed.refreshToken ?? null;
      this.csrfToken = parsed.csrfToken ?? null;
    } catch {
      this.storage.removeItem(this.storageKey);
    }
  }

  /**
   * Purge tokens, memory state, and sensitive IndexedDB cached records.
   */
  public async clearAuthAndSensitiveCache(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
    this.csrfToken = null;
    this.currentUser = null;
    this.currentSession = null;
    this.currentDevice = null;
    this.lastSyncedAt = null;
    this.persistTokens();
    await this.cache.clear();
    this.emitAuthChange();
  }

  /**
   * Initialize SDK, restore persisted session if valid, and bind browser online/offline sync.
   */
  public async initialize(): Promise<AuthStateSnapshot> {
    if (!this.initialized && typeof window !== "undefined") {
      window.addEventListener("online", () => {
        this.online = true;
        for (const l of this.networkListeners) l(true);
        void this.sync().catch(() => undefined);
      });
      window.addEventListener("offline", () => {
        this.online = false;
        for (const l of this.networkListeners) l(false);
      });
    }
    this.initialized = true;
    this.loadPersistedTokens();

    if (this.accessToken || typeof document !== "undefined") {
      try {
        await this.getCurrentUser(true);
      } catch {
        // Not authenticated yet or session expired
      }
    }
    return this.getAuthSnapshot();
  }

  // --- Core HTTP Layer with Deduplication, Idempotency, Bounded Retries & Session Handling ---
  private async request<T>(
    method: string,
    path: string,
    options: {
      body?: unknown;
      skipAuthRefresh?: boolean;
      idempotencyKey?: string;
      queueWhenOffline?: boolean;
    } = {}
  ): Promise<T> {
    const upperMethod = method.toUpperCase();
    const url = `${this.apiBaseUrl}${path}`;

    // Deduplicate concurrent identical GET requests
    if (upperMethod === "GET") {
      const existing = this.inflightGets.get(url);
      if (existing) {
        return existing as Promise<T>;
      }
    }

    const execute = async (): Promise<T> => {
      let attempt = 0;
      const idempotencyKey =
        options.idempotencyKey ??
        (upperMethod !== "GET" ? `idem_${Date.now()}_${randomBase64Url(8)}` : undefined);

      while (true) {
        const headers: Record<string, string> = {
          "Accept": "application/json",
          "X-UCB-App-Id": this.appId,
        };
        if (options.body !== undefined) {
          headers["Content-Type"] = "application/json";
        }
        if (this.accessToken) {
          headers["Authorization"] = `Bearer ${this.accessToken}`;
        }
        if (this.csrfToken && upperMethod !== "GET") {
          headers["X-UCB-CSRF"] = this.csrfToken;
        }
        if (idempotencyKey) {
          headers["Idempotency-Key"] = idempotencyKey;
        }

        try {
          const response = await this.fetchFn(url, {
            method: upperMethod,
            headers,
            credentials: "include",
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          });

          const json = (await response.json().catch(() => null)) as ApiResponse<T> | null;

          if (response.ok && json?.success) {
            this.online = true;
            return json.data as T;
          }

          const errCode = json?.error?.code ?? "INTERNAL_ERROR";
          const errMessage = json?.error?.message ?? `HTTP ${response.status}`;

          // Automatic session revocation handling
          if (errCode === "SESSION_REVOKED") {
            await this.handleSessionRevoked(errMessage);
            throw new SdkError(response.status, errCode, errMessage, json?.error?.details);
          }

          // Try single refresh on 401 UNAUTHORIZED / SESSION_EXPIRED
          if (
            response.status === 401 &&
            !options.skipAuthRefresh &&
            this.refreshToken &&
            path !== "/api/v1/auth/refresh" &&
            path !== "/api/v1/auth/login"
          ) {
            try {
              await this.refreshSession();
              return this.request<T>(method, path, { ...options, skipAuthRefresh: true });
            } catch {
              await this.handleSessionRevoked("Session expired");
            }
          }

          // Bounded exponential backoff ONLY for transient 5xx errors (never retry 4xx/quota!)
          if (response.status >= 500 && attempt < this.maxRetries) {
            attempt++;
            await new Promise((r) =>
              setTimeout(r, this.retryBaseDelayMs * Math.pow(2, attempt - 1))
            );
            continue;
          }

          throw new SdkError(response.status, errCode, errMessage, json?.error?.details);
        } catch (err) {
          if (err instanceof SdkError) throw err;

          // Network failure
          if (attempt < this.maxRetries) {
            attempt++;
            await new Promise((r) =>
              setTimeout(r, this.retryBaseDelayMs * Math.pow(2, attempt - 1))
            );
            continue;
          }

          this.online = false;
          for (const l of this.networkListeners) l(false);

          if (options.queueWhenOffline && upperMethod !== "GET") {
            await this.enqueueOfflineOp({
              id: idempotencyKey || `op_${Date.now()}`,
              method: upperMethod,
              path,
              body: options.body,
              createdAt: new Date().toISOString(),
            });
            throw new SdkError(
              0,
              "OFFLINE_QUEUED",
              "Network unavailable; update saved to offline queue and will sync upon reconnect"
            );
          }

          throw new SdkError(
            0,
            "NETWORK_ERROR",
            err instanceof Error ? err.message : "Network request failed"
          );
        }
      }
    };

    const promise = (async (): Promise<T> => {
      try {
        return await execute();
      } finally {
        if (upperMethod === "GET") {
          this.inflightGets.delete(url);
        }
      }
    })();
    if (upperMethod === "GET") {
      this.inflightGets.set(url, promise);
    }
    return promise;
  }

  private async enqueueOfflineOp(op: PendingOfflineOp): Promise<void> {
    const queue = (await this.cache.get<PendingOfflineOp[]>("offline_queue")) ?? [];
    queue.push(op);
    await this.cache.set("offline_queue", queue);
  }

  public async getOfflineQueueSize(): Promise<number> {
    const queue = (await this.cache.get<PendingOfflineOp[]>("offline_queue")) ?? [];
    return queue.length;
  }

  // --- Authentication Methods ---
  public async login(params: {
    identifier: string;
    password: string;
    deviceName?: string;
  }): Promise<LoginResult> {
    const data = await this.request<{
      status: "AUTHENTICATED" | "OTP_REQUIRED";
      challengeId?: string;
      deviceId?: string;
      maskedEmail?: string;
      otpTtlSeconds?: number;
      resendCooldownSeconds?: number;
      maxAttempts?: number;
      user?: PublicUser;
      session?: PublicSession;
      device?: PublicDevice;
      accessToken?: string;
      refreshToken?: string;
      csrfToken?: string;
    }>("POST", "/api/v1/auth/login", {
      body: {
        identifier: params.identifier,
        password: params.password,
        appId: this.appId,
        deviceName: params.deviceName,
      },
      skipAuthRefresh: true,
    });

    if (data.status === "AUTHENTICATED" && data.accessToken) {
      this.accessToken = data.accessToken;
      this.refreshToken = data.refreshToken ?? null;
      this.csrfToken = data.csrfToken ?? null;
      this.currentUser = data.user ?? null;
      this.currentSession = data.session ?? null;
      this.currentDevice = data.device ?? null;
      this.persistTokens();
      this.emitAuthChange();
    }

    return data;
  }

  public async sendVerificationCode(challengeId: string): Promise<SendOtpResult> {
    return this.request<SendOtpResult>("POST", "/api/v1/auth/send-otp", {
      body: { challengeId },
      skipAuthRefresh: true,
    });
  }

  public async verifyEmailCode(params: {
    challengeId: string;
    code: string;
    trustDevice?: boolean;
    deviceName?: string;
  }): Promise<AuthStateSnapshot> {
    const data = await this.request<{
      user: PublicUser;
      session: PublicSession;
      device: PublicDevice;
      accessToken: string;
      refreshToken: string;
      csrfToken: string;
    }>("POST", "/api/v1/auth/verify-otp", {
      body: {
        challengeId: params.challengeId,
        code: params.code,
        trustDevice: params.trustDevice ?? false,
        deviceName: params.deviceName,
      },
      skipAuthRefresh: true,
    });

    this.accessToken = data.accessToken;
    this.refreshToken = data.refreshToken;
    this.csrfToken = data.csrfToken;
    this.currentUser = data.user;
    this.currentSession = data.session;
    this.currentDevice = data.device;
    this.persistTokens();
    this.emitAuthChange();
    return this.getAuthSnapshot();
  }

  public async logout(): Promise<void> {
    try {
      if (this.accessToken) {
        await this.request("POST", "/api/v1/auth/logout", { skipAuthRefresh: true });
      }
    } finally {
      await this.clearAuthAndSensitiveCache();
    }
  }

  public async getCurrentUser(forceRefresh = false): Promise<PublicUser | null> {
    if (!forceRefresh && this.currentUser) return this.currentUser;
    const data = await this.request<{
      user: PublicUser;
      session: PublicSession;
      device: PublicDevice | null;
      csrfToken: string;
    }>("GET", "/api/v1/auth/me");
    this.currentUser = data.user;
    this.currentSession = data.session;
    this.currentDevice = data.device;
    this.csrfToken = data.csrfToken;
    this.persistTokens();
    this.emitAuthChange();
    return this.currentUser;
  }

  public getSession(): PublicSession | null {
    return this.currentSession;
  }

  public async refreshSession(): Promise<PublicSession> {
    if (!this.refreshToken) {
      throw new SdkError(401, "UNAUTHORIZED", "No refresh token available");
    }
    const data = await this.request<{
      accessToken: string;
      refreshToken: string;
      csrfToken: string;
      session: PublicSession;
    }>("POST", "/api/v1/auth/refresh", {
      body: { refreshToken: this.refreshToken },
      skipAuthRefresh: true,
    });
    this.accessToken = data.accessToken;
    this.refreshToken = data.refreshToken;
    this.csrfToken = data.csrfToken;
    this.currentSession = data.session;
    this.persistTokens();
    this.emitAuthChange();
    return data.session;
  }

  public isAuthenticated(): boolean {
    return Boolean(this.accessToken && this.currentUser && this.currentSession);
  }

  // --- Unified SSO (Top-level redirect with PKCE S256 + state) ---
  public async startSsoLogin(redirectUri: string): Promise<string> {
    if (!this.authCenterUrl) {
      throw new Error("authCenterUrl must be configured to use SSO login");
    }
    const codeVerifier = randomBase64Url(48);
    const codeChallenge = await sha256Base64Url(codeVerifier);
    const state = randomBase64Url(24);

    if (this.storage) {
      this.storage.setItem(
        this.ssoStorageKey,
        JSON.stringify({ codeVerifier, state, redirectUri })
      );
    }

    const url = new URL(`${this.authCenterUrl}/sso`);
    url.searchParams.set("appId", this.appId);
    url.searchParams.set("redirectUri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("codeChallenge", codeChallenge);
    url.searchParams.set("codeChallengeMethod", "S256");
    return url.toString();
  }

  public async completeSsoCallback(params: {
    code: string;
    state: string;
    codeVerifier?: string;
    redirectUri?: string;
  }): Promise<AuthStateSnapshot> {
    let verifier = params.codeVerifier;
    let redirectUri = params.redirectUri;
    let expectedState: string | undefined;

    if (this.storage) {
      const saved = this.storage.getItem(this.ssoStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          codeVerifier: string;
          state: string;
          redirectUri: string;
        };
        verifier = verifier || parsed.codeVerifier;
        redirectUri = redirectUri || parsed.redirectUri;
        expectedState = parsed.state;
        this.storage.removeItem(this.ssoStorageKey);
      }
    }

    if (expectedState && expectedState !== params.state) {
      throw new SdkError(400, "CSRF_FAILED", "SSO state mismatch");
    }
    if (!verifier || !redirectUri) {
      throw new SdkError(400, "VALIDATION_ERROR", "Missing PKCE codeVerifier or redirectUri");
    }

    const data = await this.request<{
      user: PublicUser;
      session: PublicSession;
      accessToken: string;
      refreshToken: string;
      csrfToken: string;
    }>("POST", "/api/v1/auth/sso/token", {
      body: {
        code: params.code,
        codeVerifier: verifier,
        appId: this.appId,
        redirectUri,
      },
      skipAuthRefresh: true,
    });

    this.accessToken = data.accessToken;
    this.refreshToken = data.refreshToken;
    this.csrfToken = data.csrfToken;
    this.currentUser = data.user;
    this.currentSession = data.session;
    this.persistTokens();
    this.emitAuthChange();
    return this.getAuthSnapshot();
  }

  // --- Device & Session Management ---
  public async getDevices(): Promise<PublicDevice[]> {
    const res = await this.request<{ items: PublicDevice[] }>("GET", "/api/v1/devices");
    return res.items;
  }

  public async revokeDevice(deviceId: string): Promise<{ revoked: boolean; revokedSessions: number }> {
    return this.request("POST", `/api/v1/devices/${encodeURIComponent(deviceId)}/revoke`);
  }

  public async revokeAllDevices(exceptCurrent = false): Promise<{
    revokedDevices: number;
    revokedSessions: number;
  }> {
    const res = await this.request<{ revokedDevices: number; revokedSessions: number }>(
      "POST",
      "/api/v1/devices/revoke-all",
      { body: { exceptCurrent } }
    );
    if (!exceptCurrent) {
      await this.clearAuthAndSensitiveCache();
    }
    return res;
  }

  // --- Applications ---
  public async getApps(): Promise<ApplicationRecord[]> {
    const res = await this.request<{ items: ApplicationRecord[] }>("GET", "/api/v1/apps");
    return res.items;
  }

  // --- Generic Data CRUD ---
  public async getRecord(collectionId: string, recordId: string): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "GET",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/collections/${encodeURIComponent(
        collectionId
      )}/records/${encodeURIComponent(recordId)}`
    );
    return res.record;
  }

  public async queryRecords(options: QueryRecordsOptions): Promise<PaginatedResult<UniversalRecord>> {
    const params = new URLSearchParams();
    if (options.limit) params.set("limit", String(options.limit));
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.search) params.set("search", options.search);
    if (options.category) params.set("category", options.category);
    if (options.tag) params.set("tag", options.tag);
    if (options.status) params.set("status", options.status);
    if (options.itemType) params.set("itemType", options.itemType);
    if (options.hidden !== undefined) params.set("hidden", String(options.hidden));
    if (options.favorite !== undefined) params.set("favorite", String(options.favorite));
    if (options.updatedAfter) params.set("updatedAfter", options.updatedAfter);

    const qs = params.toString();
    return this.request<PaginatedResult<UniversalRecord>>(
      "GET",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/collections/${encodeURIComponent(
        options.collectionId
      )}/records${qs ? `?${qs}` : ""}`
    );
  }

  public async createRecord(
    collectionId: string,
    payload: Partial<UniversalRecord> & { itemId: string; title: string }
  ): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/collections/${encodeURIComponent(
        collectionId
      )}/records`,
      { body: payload, queueWhenOffline: true }
    );
    return res.record;
  }

  public async updateRecord(
    collectionId: string,
    recordId: string,
    payload: Partial<UniversalRecord> & { expectedVersion?: number }
  ): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "PATCH",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/collections/${encodeURIComponent(
        collectionId
      )}/records/${encodeURIComponent(recordId)}`,
      { body: payload, queueWhenOffline: true }
    );
    return res.record;
  }

  public async deleteRecord(collectionId: string, recordId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/collections/${encodeURIComponent(
        collectionId
      )}/records/${encodeURIComponent(recordId)}`
    );
  }

  // --- User App Settings ---
  public async saveSettings(preferences: Record<string, unknown>): Promise<UserAppSettingsRecord> {
    const res = await this.request<{ settings: UserAppSettingsRecord }>(
      "PUT",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/settings`,
      { body: { preferences }, queueWhenOffline: true }
    );
    await this.cache.set("app_settings", res.settings);
    return res.settings;
  }

  public async getSettings(): Promise<UserAppSettingsRecord> {
    try {
      const res = await this.request<{ settings: UserAppSettingsRecord }>(
        "GET",
        `/api/v1/apps/${encodeURIComponent(this.appId)}/settings`
      );
      await this.cache.set("app_settings", res.settings);
      return res.settings;
    } catch (err) {
      if (err instanceof SdkError && err.code === "NETWORK_ERROR") {
        const cached = await this.cache.get<UserAppSettingsRecord>("app_settings");
        if (cached) return cached;
      }
      throw err;
    }
  }

  // --- Learning State & Hide/Restore Methods ---
  public async markMastered(options: LearningActionOptions): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/master`,
      { body: { ...options, mastered: true }, queueWhenOffline: true }
    );
    await this.upsertCachedProgress(res.record);
    return res.record;
  }

  public async markUnmastered(options: LearningActionOptions): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/master`,
      { body: { ...options, mastered: false }, queueWhenOffline: true }
    );
    await this.upsertCachedProgress(res.record);
    return res.record;
  }

  public async hideItem(options: LearningActionOptions): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/hide`,
      { body: options, queueWhenOffline: true }
    );
    await this.upsertCachedProgress(res.record);
    return res.record;
  }

  public async restoreItem(options: LearningActionOptions): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/restore`,
      { body: options, queueWhenOffline: true }
    );
    await this.upsertCachedProgress(res.record);
    return res.record;
  }

  public async setFavorite(
    options: LearningActionOptions & { favorite: boolean }
  ): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/favorite`,
      { body: options, queueWhenOffline: true }
    );
    await this.upsertCachedProgress(res.record);
    return res.record;
  }

  public async saveLearningProgress(options: LearningActionOptions): Promise<UniversalRecord> {
    const res = await this.request<{ record: UniversalRecord }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/progress`,
      { body: options, queueWhenOffline: true }
    );
    await this.upsertCachedProgress(res.record);
    return res.record;
  }

  public async getHiddenItems(limit = 50, cursor?: string): Promise<{
    items: UniversalRecord[];
    sharedHidden: SharedLearningProgressRecord[];
    nextCursor: string | null;
    hasMore: boolean;
  }> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) params.set("cursor", cursor);
    return this.request(
      "GET",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/hidden?${params.toString()}`
    );
  }

  public async getLearningProgress(options: {
    limit?: number;
    cursor?: string;
    status?: LearningStatus;
    category?: string;
    tag?: string;
    hidden?: boolean;
    favorite?: boolean;
    updatedAfter?: string;
    includeShared?: boolean;
  } = {}): Promise<{
    items: UniversalRecord[];
    sharedItems: SharedLearningProgressRecord[];
    nextCursor: string | null;
    hasMore: boolean;
    syncedAt: string;
  }> {
    const params = new URLSearchParams();
    if (options.limit) params.set("limit", String(options.limit));
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.status) params.set("status", options.status);
    if (options.category) params.set("category", options.category);
    if (options.tag) params.set("tag", options.tag);
    if (options.hidden !== undefined) params.set("hidden", String(options.hidden));
    if (options.favorite !== undefined) params.set("favorite", String(options.favorite));
    if (options.updatedAfter) params.set("updatedAfter", options.updatedAfter);
    if (options.includeShared !== undefined) {
      params.set("includeShared", String(options.includeShared));
    }

    const qs = params.toString();
    try {
      const res = await this.request<{
        items: UniversalRecord[];
        sharedItems: SharedLearningProgressRecord[];
        nextCursor: string | null;
        hasMore: boolean;
        syncedAt: string;
      }>("GET", `/api/v1/apps/${encodeURIComponent(this.appId)}/progress${qs ? `?${qs}` : ""}`);

      if (!options.cursor && !options.updatedAfter) {
        await this.cache.set("learning_progress_items", res.items);
        await this.cache.set("learning_shared_items", res.sharedItems);
      }
      this.lastSyncedAt = res.syncedAt;
      return res;
    } catch (err) {
      if (err instanceof SdkError && err.code === "NETWORK_ERROR") {
        const cachedItems = (await this.cache.get<UniversalRecord[]>("learning_progress_items")) ?? [];
        const cachedShared =
          (await this.cache.get<SharedLearningProgressRecord[]>("learning_shared_items")) ?? [];
        return {
          items: cachedItems,
          sharedItems: cachedShared,
          nextCursor: null,
          hasMore: false,
          syncedAt: this.lastSyncedAt ?? new Date(0).toISOString(),
        };
      }
      throw err;
    }
  }

  public async batchUpdate(
    operations: LearningActionOptions[]
  ): Promise<{ updatedCount: number; records: UniversalRecord[] }> {
    const res = await this.request<{ updatedCount: number; records: UniversalRecord[] }>(
      "POST",
      `/api/v1/apps/${encodeURIComponent(this.appId)}/progress/batch`,
      { body: { operations }, queueWhenOffline: true }
    );
    for (const r of res.records) {
      await this.upsertCachedProgress(r);
    }
    return res;
  }

  /**
   * Flush offline mutation queue and pull incremental updates since lastSyncedAt.
   */
  public async sync(): Promise<{
    flushedOperations: number;
    pulledRecords: UniversalRecord[];
    sharedItems: SharedLearningProgressRecord[];
    syncedAt: string;
  }> {
    let flushedOperations = 0;
    const queue = (await this.cache.get<PendingOfflineOp[]>("offline_queue")) ?? [];
    const remaining: PendingOfflineOp[] = [];

    for (const op of queue) {
      try {
        await this.request(op.method, op.path, {
          body: op.body,
          idempotencyKey: op.id,
          queueWhenOffline: false,
        });
        flushedOperations++;
      } catch (err) {
        if (err instanceof SdkError && err.code === "NETWORK_ERROR") {
          remaining.push(op);
        }
        // Drop permanent validation/conflict failures after logging
      }
    }
    await this.cache.set("offline_queue", remaining);

    const delta = await this.getLearningProgress({
      updatedAfter: this.lastSyncedAt ?? undefined,
      limit: 100,
    });
    for (const r of delta.items) {
      await this.upsertCachedProgress(r);
    }

    return {
      flushedOperations,
      pulledRecords: delta.items,
      sharedItems: delta.sharedItems,
      syncedAt: delta.syncedAt,
    };
  }

  private async upsertCachedProgress(record: UniversalRecord): Promise<void> {
    const items = (await this.cache.get<UniversalRecord[]>("learning_progress_items")) ?? [];
    const idx = items.findIndex(
      (i) => i.recordId === record.recordId || i.itemId === record.itemId
    );
    if (idx >= 0) items[idx] = record;
    else items.unshift(record);
    await this.cache.set("learning_progress_items", items);
  }
}
