import { beforeEach, describe, expect, it } from "vitest";
import { computePkceS256Challenge } from "@ucb/auth-core";
import { MockEmailProvider } from "@ucb/mail-provider";
import {
  createApiApp,
  DEFAULT_LOCAL_CREDENTIALS,
  seedLocalEnvironment,
  type AppRuntimeDeps,
} from "@ucb/api";
import type { Hono } from "hono";
import type { AppEnv } from "../../services/api/src/middleware/security.js";

/**
 * Comprehensive Integration & Security Test Suite covering Section 22 Scenarios #1 through #27
 * (Scenario #26 Secret Scan & #28 Firestore Rules are in tests/security/).
 */
describe("UniversalCloudBackend — Full Security & Functional Integration Suite", () => {
  let app: Hono<AppEnv>;
  let deps: AppRuntimeDeps;
  let emailProvider: MockEmailProvider;
  let currentTimeMs: number;

  function advanceSeconds(sec: number) {
    currentTimeMs += sec * 1000;
  }

  function advanceDays(days: number) {
    currentTimeMs += days * 24 * 60 * 60 * 1000;
  }

  async function api(
    method: string,
    path: string,
    options: {
      body?: unknown;
      token?: string;
      cookie?: string;
      headers?: Record<string, string>;
    } = {}
  ) {
    const headers: Record<string, string> = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0.0.0",
      ...(options.headers ?? {}),
    };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.token) headers["Authorization"] = `Bearer ${options.token}`;
    if (options.cookie) headers["Cookie"] = options.cookie;

    const res = await app.fetch(
      new Request(`http://localhost:8787${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      })
    );
    const json = (await res.json()) as { success: boolean; data?: any; error?: any };
    const setCookies =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : [res.headers.get("set-cookie")].filter(Boolean);
    return { status: res.status, json, setCookies: setCookies as string[] };
  }

  function extractCookie(setCookies: string[], name: string): string | null {
    for (const c of setCookies) {
      if (c.startsWith(`${name}=`)) {
        return c.split(";")[0]!;
      }
    }
    return null;
  }

  async function loginFull2FA(params: {
    identifier: string;
    password: string;
    verifiedEmail: string;
    appId?: string;
    trustDevice?: boolean;
    deviceName?: string;
  }) {
    const s1 = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: params.identifier,
        password: params.password,
        appId: params.appId ?? "admin-web",
        deviceName: params.deviceName,
      },
    });
    expect(s1.status).toBe(200);
    expect(s1.json.data.status).toBe("OTP_REQUIRED");

    const sent = await api("POST", "/api/v1/auth/send-otp", {
      body: { challengeId: s1.json.data.challengeId },
    });
    expect(sent.status).toBe(200);

    const mail = emailProvider.getLatestFor(params.verifiedEmail);
    expect(mail).toBeDefined();

    const verified = await api("POST", "/api/v1/auth/verify-otp", {
      body: {
        challengeId: s1.json.data.challengeId,
        code: mail!.code,
        trustDevice: params.trustDevice ?? false,
        deviceName: params.deviceName,
      },
    });
    expect(verified.status).toBe(200);
    return {
      token: verified.json.data.accessToken as string,
      refreshToken: verified.json.data.refreshToken as string,
      csrfToken: verified.json.data.csrfToken as string,
      deviceId: verified.json.data.device.deviceId as string,
      sessionId: verified.json.data.session.sessionId as string,
      trustedCookie: extractCookie(verified.setCookies, "ucb_trusted_device"),
      mail: mail!,
    };
  }

  beforeEach(async () => {
    currentTimeMs = Date.parse("2026-12-10T00:00:00.000Z");
    emailProvider = new MockEmailProvider();
    const created = createApiApp({
      env: {
        APP_ENV: "test",
        DATA_STORE_DRIVER: "memory",
        EMAIL_PROVIDER: "mock",
        COOKIE_SECURE: "false",
      },
      emailProvider,
      now: () => new Date(currentTimeMs),
    });
    app = created.app;
    deps = created.deps;
    await seedLocalEnvironment(deps, DEFAULT_LOCAL_CREDENTIALS);
  });

  it("Tests #1-#4: password login, wrong password rejection, pre-MFA DB block, and OTP email verification without logging OTP", async () => {
    // #2 Wrong password
    const bad = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: "WrongPassword123!",
        appId: "admin-web",
      },
    });
    expect(bad.status).toBe(401);
    expect(bad.json.error.code).toBe("INVALID_CREDENTIALS");

    // #1 Correct password enters Stage 2 OTP_REQUIRED (NOT authenticated yet!)
    const s1 = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
        appId: "admin-web",
      },
    });
    expect(s1.status).toBe(200);
    expect(s1.json.data.status).toBe("OTP_REQUIRED");
    expect(s1.json.data.accessToken).toBeUndefined();

    // #3 Cannot access database or admin endpoints before Stage 2 OTP is verified
    const unauthData = await api("GET", "/api/v1/apps/demo-english-learning/progress");
    expect(unauthData.status).toBe(401);
    const unauthAdmin = await api("GET", "/api/v1/admin/statistics");
    expect(unauthAdmin.status).toBe(401);

    // #4 Send & verify OTP; verify email content requirements & zero plaintext storage/logging
    const sent = await api("POST", "/api/v1/auth/send-otp", {
      body: { challengeId: s1.json.data.challengeId },
    });
    expect(sent.status).toBe(200);

    const mail = emailProvider.getLatestFor(DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail)!;
    expect(mail.code).toMatch(/^\d{6}$/);
    expect(mail.text).toContain("5 分钟");
    expect(mail.text).toContain("Google Chrome");
    expect(mail.text).toContain("Windows");
    expect(mail.text).toContain("非您本人操作");

    // Stored challenge MUST NOT hold plaintext OTP
    const storedCh = await deps.store.getChallenge(s1.json.data.challengeId);
    expect(JSON.stringify(storedCh)).not.toContain(mail.code);

    // Audit logs MUST NOT contain OTP code
    const logs = await deps.store.queryAuditLogs({ limit: 50 });
    expect(JSON.stringify(logs)).not.toContain(mail.code);

    // Verify OTP succeeds and grants DB access
    const ver = await api("POST", "/api/v1/auth/verify-otp", {
      body: { challengeId: s1.json.data.challengeId, code: mail.code, trustDevice: false },
    });
    expect(ver.status).toBe(200);
    const me = await api("GET", "/api/v1/auth/me", { token: ver.json.data.accessToken });
    expect(me.status).toBe(200);
    expect(me.json.data.user.role).toBe("ADMIN");
  });

  it("Tests #5-#7 & #24: 5-min OTP expiry, single-use, 60s resend cooldown, 5-attempt lockout, and concurrent verify protection", async () => {
    // #5 OTP expires after 5 minutes (300s)
    const s1 = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
        appId: "admin-web",
      },
    });
    await api("POST", "/api/v1/auth/send-otp", { body: { challengeId: s1.json.data.challengeId } });
    const expiredCode = emailProvider.getLatestFor(DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail)!.code;

    // Cooldown prevents immediate resend within 60s
    const tooFast = await api("POST", "/api/v1/auth/send-otp", {
      body: { challengeId: s1.json.data.challengeId },
    });
    expect(tooFast.status).toBe(429);
    expect(tooFast.json.error.code).toBe("OTP_COOLDOWN");

    advanceSeconds(301); // > 5 minutes
    const expRes = await api("POST", "/api/v1/auth/verify-otp", {
      body: { challengeId: s1.json.data.challengeId, code: expiredCode },
    });
    expect(expRes.status).toBe(400);
    expect(expRes.json.error.code).toBe("OTP_EXPIRED");

    // #7 Max 5 failed attempts locks challenge
    const s2 = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
        appId: "admin-web",
      },
    });
    await api("POST", "/api/v1/auth/send-otp", { body: { challengeId: s2.json.data.challengeId } });
    const realCode2 = emailProvider.getLatestFor(DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail)!.code;
    const wrongCode = realCode2 === "000000" ? "999999" : "000000";

    for (let i = 0; i < 4; i++) {
      const fail = await api("POST", "/api/v1/auth/verify-otp", {
        body: { challengeId: s2.json.data.challengeId, code: wrongCode },
      });
      expect(fail.status).toBe(401);
    }
    const fifth = await api("POST", "/api/v1/auth/verify-otp", {
      body: { challengeId: s2.json.data.challengeId, code: wrongCode },
    });
    expect(fifth.status).toBe(423);
    expect(fifth.json.error.code).toBe("OTP_LOCKED");

    // Even real code is rejected once locked
    const afterLock = await api("POST", "/api/v1/auth/verify-otp", {
      body: { challengeId: s2.json.data.challengeId, code: realCode2 },
    });
    expect(afterLock.status).toBe(423);

    // #6 & #24 Concurrent submissions with same valid OTP -> EXACTLY ONE succeeds, replay fails!
    const s3 = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
        appId: "admin-web",
      },
    });
    await api("POST", "/api/v1/auth/send-otp", { body: { challengeId: s3.json.data.challengeId } });
    const validCode3 = emailProvider.getLatestFor(DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail)!.code;

    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () =>
        api("POST", "/api/v1/auth/verify-otp", {
          body: { challengeId: s3.json.data.challengeId, code: validCode3 },
        })
      )
    );
    const successes = concurrent.filter((r) => r.status === 200);
    const failures = concurrent.filter((r) => r.status !== 200);
    expect(successes.length).toBe(1);
    expect(failures.length).toBe(4);
  });

  it("Tests #8 & #9: Trusted device bypasses OTP within 30 days and requires re-verification after 30 days", async () => {
    const session = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail,
      trustDevice: true,
      deviceName: "Trusted Chrome",
    });
    expect(session.trustedCookie).toBeTruthy();

    // Day 29: Password login with trusted HttpOnly cookie bypasses OTP!
    advanceDays(29);
    const day29 = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
        appId: "admin-web",
      },
      cookie: session.trustedCookie!,
    });
    expect(day29.status).toBe(200);
    expect(day29.json.data.status).toBe("AUTHENTICATED");
    expect(day29.json.data.session.authenticationLevel).toBe("TRUSTED_DEVICE");

    // Day 31 (past 30-day TTL): Must require email OTP again!
    advanceDays(2);
    const day31 = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
        appId: "admin-web",
      },
      cookie: session.trustedCookie!,
    });
    expect(day31.status).toBe(200);
    expect(day31.json.data.status).toBe("OTP_REQUIRED");
  });

  it("Tests #10-#12: Admin forces device A logout; revoked session blocked; device B unaffected; device A needs OTP on relogin", async () => {
    const devA = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail,
      trustDevice: true,
      deviceName: "Device A",
    });
    const devB = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail,
      trustDevice: true,
      deviceName: "Device B",
    });

    // Admin on Device B revokes Device A
    const rev = await api(
      "POST",
      `/api/v1/devices/${encodeURIComponent(devA.deviceId)}/revoke`,
      { token: devB.token }
    );
    expect(rev.status).toBe(200);

    // #11 Revoked Device A session immediately rejected
    const devACall = await api("GET", "/api/v1/auth/me", { token: devA.token });
    expect(devACall.status).toBe(401);
    expect(devACall.json.error.code).toBe("SESSION_REVOKED");

    // #12 Device B remains completely unaffected!
    const devBCall = await api("GET", "/api/v1/auth/me", { token: devB.token });
    expect(devBCall.status).toBe(200);

    // Device A relogin with old trusted cookie MUST require OTP again
    const reloginA = await api("POST", "/api/v1/auth/login", {
      body: {
        identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
        password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
        appId: "admin-web",
      },
      cookie: devA.trustedCookie!,
    });
    expect(reloginA.status).toBe(200);
    expect(reloginA.json.data.status).toBe("OTP_REQUIRED");
  });

  it("Tests #13-#15 & #25: App isolation, user isolation, RBAC enforcement, and disabled app rejection", async () => {
    const admin = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail,
      appId: "admin-web",
    });
    const learner = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.demoUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.demoUserPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.demoUserVerifiedEmail,
      appId: "demo-english-learning",
    });

    // #15 Normal user cannot access admin APIs
    const forbiddenAdmin = await api("GET", "/api/v1/admin/users", {
      token: learner.token,
      headers: { "X-Is-Admin": "true" }, // Spoofed header must be ignored!
    });
    expect(forbiddenAdmin.status).toBe(403);

    // #13 Different applications' data isolated by default
    await api("POST", "/api/v1/apps/demo-english-learning/hide", {
      token: admin.token,
      body: { itemId: "en:word:volcano:noun:volcano", itemType: "WORD", scope: "LOCAL" },
    });
    const cloudProgress = await api("GET", "/api/v1/apps/demo-cloud-learning/progress", {
      token: admin.token,
    });
    expect(
      cloudProgress.json.data.items.some((i: any) => i.itemId === "en:word:volcano:noun:volcano")
    ).toBe(false);

    // #14 Different users' data strictly isolated
    const learnerEnglish = await api("GET", "/api/v1/apps/demo-english-learning/progress", {
      token: learner.token,
    });
    expect(
      learnerEnglish.json.data.items.some((i: any) => i.itemId === "en:word:volcano:noun:volcano")
    ).toBe(false);

    // #25 Disabled app rejects protected business requests
    await api("PATCH", "/api/v1/apps/demo-cloud-learning", {
      token: admin.token,
      body: { status: "DISABLED" },
    });
    const disabledCall = await api("GET", "/api/v1/apps/demo-cloud-learning/progress", {
      token: admin.token,
    });
    expect(disabledCall.status).toBe(403);
    expect(disabledCall.json.error.code).toBe("APP_DISABLED");
  });

  it("Tests #16-#20: Hide/restore independence, cross-device sync, unified English+Cloud backend, and authorized cross-app sharing scope", async () => {
    const dev1 = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail,
      deviceName: "Laptop",
    });
    const dev2 = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail,
      deviceName: "Phone",
    });

    // Independent states: MASTERED + favorite=true + hidden=true simultaneously!
    await api("POST", "/api/v1/apps/demo-english-learning/master", {
      token: dev1.token,
      body: {
        itemId: "en:word:volcano:noun:volcano",
        itemType: "WORD",
        title: "volcano",
        scope: "GROUP",
        groupId: "grp-english",
      },
    });
    await api("POST", "/api/v1/apps/demo-english-learning/favorite", {
      token: dev1.token,
      body: { itemId: "en:word:volcano:noun:volcano", itemType: "WORD", favorite: true },
    });
    await api("POST", "/api/v1/apps/demo-english-learning/hide", {
      token: dev1.token,
      body: {
        itemId: "en:word:volcano:noun:volcano",
        itemType: "WORD",
        scope: "GROUP",
        groupId: "grp-english",
      },
    });

    // #16 & #18 Device 2 sees hidden=true, MASTERED, favorite=true; normal view excludes hidden
    const normalViewDev2 = await api(
      "GET",
      "/api/v1/apps/demo-english-learning/progress?hidden=false",
      { token: dev2.token }
    );
    expect(
      normalViewDev2.json.data.items.some((i: any) => i.itemId === "en:word:volcano:noun:volcano")
    ).toBe(false);

    const hiddenDev2 = await api("GET", "/api/v1/apps/demo-english-learning/hidden", {
      token: dev2.token,
    });
    const volcano = hiddenDev2.json.data.items.find(
      (i: any) => i.itemId === "en:word:volcano:noun:volcano"
    );
    expect(volcano.status).toBe("MASTERED");
    expect(volcano.favorite).toBe(true);
    expect(volcano.hidden).toBe(true);

    // #20 Cross-app GROUP sharing: demo-cet4-english (same grp-english) receives shared progress,
    // while demo-cloud-learning (NOT in grp-english) does NOT!
    const cet4 = await api("GET", "/api/v1/apps/demo-cet4-english/progress", { token: dev2.token });
    expect(
      cet4.json.data.sharedItems.some((s: any) => s.globalItemId === "en:word:volcano:noun:volcano")
    ).toBe(true);

    const cloud = await api("GET", "/api/v1/apps/demo-cloud-learning/progress", { token: dev2.token });
    expect(
      cloud.json.data.sharedItems.some((s: any) => s.globalItemId === "en:word:volcano:noun:volcano")
    ).toBe(false);

    // #19 Cloud site & English site share the same backend and account
    const cloudSave = await api("POST", "/api/v1/apps/demo-cloud-learning/master", {
      token: dev1.token,
      body: {
        itemId: "cloud:k8s:workload:deployment",
        itemType: "KNOWLEDGE",
        title: "Kubernetes Deployment",
      },
    });
    expect(cloudSave.status).toBe(200);

    // #17 Restore hidden item
    await api("POST", "/api/v1/apps/demo-english-learning/restore", {
      token: dev2.token,
      body: { itemId: "en:word:volcano:noun:volcano" },
    });
    const afterRestore = await api(
      "GET",
      "/api/v1/apps/demo-english-learning/progress?hidden=false",
      { token: dev1.token }
    );
    expect(
      afterRestore.json.data.items.some((i: any) => i.itemId === "en:word:volcano:noun:volcano")
    ).toBe(true);
  });

  it("Tests #21, #23, #27: Backup/restore integrity without secrets, quota hard-stop, and SSO PKCE + invalid redirectUri rejection", async () => {
    const admin = await loginFull2FA({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
      verifiedEmail: DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail,
    });

    // #21 Export full JSON backup -> must exclude secrets/passwords/tokens, then restore after delete
    const exp = await api("POST", "/api/v1/admin/export", {
      token: admin.token,
      body: { format: "json", scope: "FULL" },
    });
    expect(exp.status).toBe(200);
    const backupText = JSON.stringify(exp.json.data.backup);
    expect(backupText).not.toContain("otpHash");
    expect(backupText).not.toContain("refreshTokenHash");
    expect(backupText).not.toContain("tokenHash");
    expect(backupText).not.toContain(DEFAULT_LOCAL_CREDENTIALS.adminPassword);

    // Dry-run import preview
    const preview = await api("POST", "/api/v1/admin/import", {
      token: admin.token,
      body: { dryRun: true, conflictStrategy: "SKIP", payload: exp.json.data.backup },
    });
    expect(preview.status).toBe(200);
    expect(preview.json.data.preview.valid).toBe(true);
    expect(preview.json.data.preview.summary.records).toBeGreaterThanOrEqual(2);

    // Delete a record, then restore via import!
    await api("DELETE", "/api/v1/apps/demo-generic-data/collections/snippets/records/rec_demo_k8s_cmd", {
      token: admin.token,
    });
    const applied = await api("POST", "/api/v1/admin/import", {
      token: admin.token,
      body: { dryRun: false, conflictStrategy: "SKIP", payload: exp.json.data.backup },
    });
    expect(applied.status).toBe(200);
    expect(applied.json.data.result.importedRecords).toBe(1);
    const restoredRec = await api(
      "GET",
      "/api/v1/apps/demo-generic-data/collections/snippets/records/rec_demo_k8s_cmd",
      { token: admin.token }
    );
    expect(restoredRec.status).toBe(200);

    // #27 SSO invalid redirectUri rejected (open redirect blocked!)
    const verifier = "v".repeat(64);
    const challenge = await computePkceS256Challenge(verifier);
    const evilSso = await api("POST", "/api/v1/auth/sso/authorize", {
      token: admin.token,
      body: {
        appId: "demo-english-learning",
        redirectUri: "https://evil-phishing.example/callback",
        state: "state_12345678",
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
      },
    });
    expect(evilSso.status).toBe(400);
    expect(evilSso.json.error.code).toBe("INVALID_REDIRECT_URI");

    // Valid registered redirectUri + PKCE exchange succeeds once, replay fails!
    const goodSso = await api("POST", "/api/v1/auth/sso/authorize", {
      token: admin.token,
      body: {
        appId: "demo-english-learning",
        redirectUri: "http://localhost:5175/callback",
        state: "state_12345678",
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
      },
    });
    expect(goodSso.status).toBe(200);
    expect(goodSso.json.data.redirectUrl).not.toContain("accessToken");

    const exchanged = await api("POST", "/api/v1/auth/sso/token", {
      body: {
        code: goodSso.json.data.code,
        codeVerifier: verifier,
        appId: "demo-english-learning",
        redirectUri: "http://localhost:5175/callback",
      },
    });
    expect(exchanged.status).toBe(200);
    expect(exchanged.json.data.accessToken).toBeTruthy();

    // Replay same SSO code fails
    const replaySso = await api("POST", "/api/v1/auth/sso/token", {
      body: {
        code: goodSso.json.data.code,
        codeVerifier: verifier,
        appId: "demo-english-learning",
        redirectUri: "http://localhost:5175/callback",
      },
    });
    expect(replaySso.status).toBe(400);

    // #23 Free quota exhaustion safely stops requests with 429 QUOTA_EXCEEDED
    deps.quota.updateLimits({ maxDailyApiRequests: 1 });
    const halted = await api("GET", "/api/v1/apps", { token: admin.token });
    expect(halted.status).toBe(429);
    expect(halted.json.error.code).toBe("QUOTA_EXCEEDED");
  });
});
