import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  computeOtpDigest,
  generateId,
  generateNumericOtp,
  generateSecureToken,
  hmacSha256Hex,
  maskEmail,
  parseUserAgent,
  signAccessToken,
  verifyOtpDigest,
  verifyPkceS256,
} from "@ucb/auth-core";
import type {
  AuthLevel,
  LoginChallengeRecord,
  SessionRecord,
  TrustedDeviceRecord,
  UserRecord,
} from "@ucb/shared-types";
import {
  changePasswordSchema,
  isRedirectUriAllowed,
  loginRequestSchema,
  refreshSessionSchema,
  requestPasswordResetSchema,
  sendOtpRequestSchema,
  ssoAuthorizeSchema,
  ssoTokenExchangeSchema,
  verifyOtpRequestSchema,
} from "@ucb/validation";
import { AppError, okResponse } from "../errors.js";
import {
  COOKIE_CSRF_TOKEN,
  COOKIE_SESSION_TOKEN,
  COOKIE_TRUSTED_DEVICE,
  getClientIp,
  recordAudit,
  requireAuth,
  toPublicDevice,
  toPublicSession,
  toPublicUser,
  type AppEnv,
  type AppRuntimeDeps,
} from "../middleware/security.js";

function addSeconds(date: Date, seconds: number): string {
  return new Date(date.getTime() + seconds * 1000).toISOString();
}

function addDays(date: Date, days: number): string {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

async function createSessionForUser(params: {
  deps: AppRuntimeDeps;
  user: UserRecord;
  deviceId: string;
  appId: string;
  authLevel: AuthLevel;
  ipAddress: string;
  userAgent: string;
}): Promise<{
  session: SessionRecord;
  accessToken: string;
  refreshToken: string;
}> {
  const { deps, user, deviceId, appId, authLevel, ipAddress, userAgent } = params;
  const nowDate = deps.now();
  const nowIso = nowDate.toISOString();
  const nowSec = Math.floor(nowDate.getTime() / 1000);

  const sessionId = generateId("ses", 16);
  const refreshToken = generateSecureToken(32);
  const csrfToken = generateSecureToken(24);
  const accessToken = await signAccessToken(
    {
      sub: user.uid,
      sid: sessionId,
      did: deviceId,
      app: appId,
      role: user.role,
      amr: authLevel === "TRUSTED_DEVICE" ? "TRUSTED_DEVICE" : "MFA_VERIFIED",
      iat: nowSec,
      exp: nowSec + deps.config.accessTokenTtlSeconds,
    },
    deps.config.sessionSigningSecret
  );

  const [accessTokenHash, refreshTokenHash] = await Promise.all([
    hmacSha256Hex(deps.config.sessionSigningSecret, accessToken),
    hmacSha256Hex(deps.config.sessionSigningSecret, refreshToken),
  ]);

  const session: SessionRecord = {
    sessionId,
    userId: user.uid,
    deviceId,
    appId,
    accessTokenHash,
    refreshTokenHash,
    csrfToken,
    createdAt: nowIso,
    lastActiveAt: nowIso,
    expiresAt: addSeconds(nowDate, deps.config.sessionTtlHours * 3600),
    revokedAt: null,
    authenticationLevel: authLevel,
    status: "ACTIVE",
    ipAddress,
    userAgent,
  };

  deps.quota.consumeWrites(1);
  await deps.store.saveSession(session);
  return { session, accessToken, refreshToken };
}

export function createAuthRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  // POST /api/v1/auth/login (Stage 1: Password authentication + Trusted Device check)
  router.post("/login", async (c) => {
    const deps = c.get("deps");
    deps.quota.consumeApiRequest();
    const ip = getClientIp(c);
    const ua = c.req.header("user-agent") || "";
    const parsedUa = parseUserAgent(ua);
    const nowDate = deps.now();
    const nowIso = nowDate.toISOString();

    deps.rateLimiter.check(`login:ip:${ip}`, 30, 300);

    const body = await c.req.json().catch(() => null);
    const parsed = loginRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid login request", parsed.error.flatten());
    }

    const { identifier, password, appId, deviceName } = parsed.data;
    deps.rateLimiter.check(`login:id:${identifier.toLowerCase()}`, 15, 300);

    // Check target application status
    deps.quota.consumeReads(2);
    const app = await deps.store.getApplication(appId);
    if (!app) {
      throw new AppError(404, "APP_NOT_FOUND", `Application '${appId}' not found`);
    }
    if (app.status !== "ACTIVE") {
      throw new AppError(
        403,
        "APP_DISABLED",
        `Application '${appId}' is currently ${app.status}`
      );
    }

    // Lookup user safely without leaking existence (non-email userId or email)
    const user = identifier.includes("@")
      ? await deps.store.getUserByEmail(identifier)
      : await deps.store.getUserByUserId(identifier);

    if (!user) {
      // Equalize timing via dummy verify call
      await deps.authAdapter.verifyPassword("nonexistent@example.invalid", password);
      await recordAudit(c, {
        eventType: "LOGIN_STAGE1_FAILED",
        severity: "WARN",
        appId,
        message: "Login failed: invalid credentials",
        details: { identifierHashPrefix: (await hmacSha256Hex(deps.config.otpHmacSecret, identifier)).slice(0, 12) },
      });
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid user ID or password");
    }

    if (user.status !== "ACTIVE") {
      await recordAudit(c, {
        eventType: "LOGIN_STAGE1_FAILED",
        severity: "SECURITY",
        userId: user.uid,
        appId,
        message: `Blocked login for non-active user (status=${user.status})`,
      });
      throw new AppError(403, "FORBIDDEN", "Account is disabled or locked");
    }

    // Check app access authorization before issuing challenge/session
    const hasAppAccess =
      user.role === "ADMIN" ||
      user.allowedAppIds.includes("*") ||
      user.allowedAppIds.includes(appId);
    if (!hasAppAccess) {
      const memberships = await deps.store.listAppMembershipsForUser(user.uid);
      const activeMember = memberships.some((m) => m.appId === appId && m.status === "ACTIVE");
      if (!activeMember) {
        throw new AppError(403, "FORBIDDEN", "User does not have access to this application");
      }
    }

    // Delegate password verification exclusively to Firebase Auth adapter
    const authRes = await deps.authAdapter.verifyPassword(user.email, password);
    if (!authRes.valid || authRes.uid !== user.uid) {
      await recordAudit(c, {
        eventType: "LOGIN_STAGE1_FAILED",
        severity: "WARN",
        userId: user.uid,
        appId,
        message: "Stage 1 password verification failed",
      });
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid user ID or password");
    }

    // Check server-issued HttpOnly Trusted Device Cookie (NEVER UA/IP/localStorage!)
    const rawTrustedToken = getCookie(c, COOKIE_TRUSTED_DEVICE);
    if (rawTrustedToken) {
      const tokenHash = await hmacSha256Hex(deps.config.deviceTokenHmacSecret, rawTrustedToken);
      deps.quota.consumeReads(1);
      const trustedDevice = await deps.store.findDeviceByTokenHash(tokenHash);
      if (
        trustedDevice &&
        trustedDevice.userId === user.uid &&
        trustedDevice.status === "TRUSTED" &&
        trustedDevice.revokedAt === null &&
        trustedDevice.trustedUntil !== null &&
        trustedDevice.trustedUntil > nowIso
      ) {
        // Trusted device valid within 30 days -> bypass Stage 2 OTP, still issue fresh server Session
        trustedDevice.lastLoginAt = nowIso;
        trustedDevice.lastActiveAt = nowIso;
        trustedDevice.lastIpAddress = ip;
        trustedDevice.lastAppId = appId;
        trustedDevice.browser = parsedUa.browser;
        trustedDevice.operatingSystem = parsedUa.operatingSystem;
        deps.quota.consumeWrites(1);
        await deps.store.saveDevice(trustedDevice);

        user.lastLoginAt = nowIso;
        user.updatedAt = nowIso;
        await deps.store.saveUser(user);

        const { session, accessToken, refreshToken } = await createSessionForUser({
          deps,
          user,
          deviceId: trustedDevice.deviceId,
          appId,
          authLevel: "TRUSTED_DEVICE",
          ipAddress: ip,
          userAgent: ua,
        });

        setCookie(c, COOKIE_SESSION_TOKEN, accessToken, {
          httpOnly: true,
          secure: deps.config.cookieSecure,
          sameSite: deps.config.cookieSameSite,
          path: "/",
          maxAge: deps.config.accessTokenTtlSeconds,
          ...(deps.config.cookieDomain ? { domain: deps.config.cookieDomain } : {}),
        });
        setCookie(c, COOKIE_CSRF_TOKEN, session.csrfToken, {
          httpOnly: false,
          secure: deps.config.cookieSecure,
          sameSite: deps.config.cookieSameSite,
          path: "/",
          maxAge: deps.config.accessTokenTtlSeconds,
          ...(deps.config.cookieDomain ? { domain: deps.config.cookieDomain } : {}),
        });

        await recordAudit(c, {
          eventType: "LOGIN_TRUSTED_DEVICE_SUCCESS",
          userId: user.uid,
          appId,
          deviceId: trustedDevice.deviceId,
          sessionId: session.sessionId,
          message: "Authenticated via password + valid 30-day trusted device",
        });

        return c.json(
          okResponse(
            {
              status: "AUTHENTICATED" as const,
              user: toPublicUser(user),
              session: toPublicSession(session, nowDate.getTime(), session.sessionId),
              device: toPublicDevice(trustedDevice, nowDate.getTime(), trustedDevice.deviceId),
              accessToken,
              refreshToken,
              csrfToken: session.csrfToken,
            },
            c.get("requestId"),
            nowIso
          )
        );
      } else if (
        trustedDevice &&
        trustedDevice.status === "TRUSTED" &&
        trustedDevice.trustedUntil !== null &&
        trustedDevice.trustedUntil <= nowIso
      ) {
        // Mark expired device clearly
        trustedDevice.status = "EXPIRED";
        await deps.store.saveDevice(trustedDevice);
      }
    }

    // Stage 2 Required: Create new device record (UNVERIFIED) & LoginChallenge
    // Supersede any prior pending challenges for this user
    const oldPending = await deps.store.listPendingChallengesByUser(user.uid);
    for (const old of oldPending) {
      await deps.store.runChallengeTransaction(old.challengeId, async (current) => ({
        result: undefined,
        ...(current?.status === "PENDING"
          ? { updated: { ...current, status: "SUPERSEDED" as const } }
          : {}),
      }));
    }

    const deviceId = generateId("dev", 12);
    const pendingDevice: TrustedDeviceRecord = {
      deviceId,
      userId: user.uid,
      deviceName: deviceName || parsedUa.defaultDeviceName,
      deviceType: parsedUa.deviceType,
      browser: parsedUa.browser,
      operatingSystem: parsedUa.operatingSystem,
      tokenHash: null,
      firstLoginAt: nowIso,
      lastLoginAt: nowIso,
      lastActiveAt: nowIso,
      lastIpAddress: ip,
      verifiedAt: null,
      trustedUntil: null,
      revokedAt: null,
      status: "UNVERIFIED",
      lastAppId: appId,
    };

    const challenge: LoginChallengeRecord = {
      challengeId: generateId("chl", 16),
      userId: user.uid,
      appId,
      deviceId,
      otpHash: null,
      otpSentAt: null,
      otpExpiresAt: null,
      resendCount: 0,
      attempts: 0,
      maxAttempts: deps.config.otpMaxAttempts,
      status: "PENDING",
      ipAddress: ip,
      userAgent: ua,
      browser: parsedUa.browser,
      operatingSystem: parsedUa.operatingSystem,
      createdAt: nowIso,
      expiresAt: addSeconds(nowDate, deps.config.otpTtlSeconds * 2), // Challenge window allows resend
      usedAt: null,
    };

    deps.quota.consumeWrites(2);
    await deps.store.saveDevice(pendingDevice);
    await deps.store.saveChallenge(challenge);

    await recordAudit(c, {
      eventType: "LOGIN_STAGE1_SUCCESS",
      userId: user.uid,
      appId,
      deviceId,
      message: "Stage 1 password verified; Stage 2 email OTP required",
    });

    return c.json(
      okResponse(
        {
          status: "OTP_REQUIRED" as const,
          challengeId: challenge.challengeId,
          deviceId,
          maskedEmail: maskEmail(user.verifiedEmail),
          otpTtlSeconds: deps.config.otpTtlSeconds,
          resendCooldownSeconds: deps.config.otpResendCooldownSeconds,
          maxAttempts: deps.config.otpMaxAttempts,
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/auth/send-otp (Stage 2A: Generate CSPRNG 6-digit OTP & send to pre-bound email ONLY)
  router.post("/send-otp", async (c) => {
    const deps = c.get("deps");
    deps.quota.consumeApiRequest();
    const ip = getClientIp(c);
    const nowDate = deps.now();
    const nowIso = nowDate.toISOString();

    deps.rateLimiter.check(`otp-send:ip:${ip}`, 20, 600);

    const body = await c.req.json().catch(() => null);
    const parsed = sendOtpRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid send-otp request", parsed.error.flatten());
    }

    const { challengeId } = parsed.data;
    deps.quota.consumeReads(2);
    const challenge = await deps.store.getChallenge(challengeId);
    if (!challenge || challenge.status !== "PENDING") {
      throw new AppError(400, "OTP_EXPIRED", "Login challenge is invalid or no longer active");
    }
    if (challenge.expiresAt <= nowIso) {
      throw new AppError(400, "OTP_EXPIRED", "Login challenge has expired; please sign in again");
    }

    deps.rateLimiter.check(`otp-send:user:${challenge.userId}`, 10, 600);

    const user = await deps.store.getUserByUid(challenge.userId);
    if (!user || user.status !== "ACTIVE") {
      throw new AppError(403, "FORBIDDEN", "User account is not active");
    }

    const app = await deps.store.getApplication(challenge.appId);
    const siteName = app?.appName || "UniversalCloudBackend";

    // Enforce free-tier email quota before sending
    deps.quota.consumeEmail(1);

    // Generate cryptographically secure 6-digit OTP; store ONLY HMAC digest (invalidates any old OTP!)
    const code = generateNumericOtp(6);
    const otpHash = await computeOtpDigest(deps.config.otpHmacSecret, {
      challengeId: challenge.challengeId,
      userId: challenge.userId,
      deviceId: challenge.deviceId,
      code,
    });

    deps.quota.consumeWrites(1);
    const expiresAt = addSeconds(nowDate, deps.config.otpTtlSeconds);
    const resendAvailableAt = addSeconds(nowDate, deps.config.otpResendCooldownSeconds);
    const resendCount = await deps.store.runChallengeTransaction(challengeId, async (current) => {
      if (!current || current.status !== "PENDING" || current.expiresAt <= nowIso) {
        throw new AppError(400, "OTP_EXPIRED", "Login challenge is invalid or expired");
      }
      if (current.otpSentAt) {
        const nextSend = Date.parse(current.otpSentAt) + deps.config.otpResendCooldownSeconds * 1000;
        if (nextSend > nowDate.getTime()) {
          throw new AppError(429, "OTP_COOLDOWN", "Please wait before requesting a new code", {
            retryAfterSeconds: Math.ceil((nextSend - nowDate.getTime()) / 1000),
          });
        }
      }

      // Reserve before delivery so concurrent requests cannot send competing codes.
      const updated = {
        ...current,
        otpHash,
        otpSentAt: nowIso,
        otpExpiresAt: expiresAt,
        expiresAt: addSeconds(nowDate, deps.config.otpTtlSeconds * 2),
        resendCount: current.resendCount + 1,
        attempts: 0,
      };
      return { result: updated.resendCount, updated };
    });

    // Send strictly to server-bound user.verifiedEmail (client CANNOT choose recipient!)
    const delivery = await deps.emailProvider.sendOtpEmail({
      to: user.verifiedEmail,
      siteName,
      code,
      loginTimeUtc: nowIso,
      timezone: user.timezone || deps.config.defaultTimezone,
      locale: user.locale || deps.config.defaultLocale,
      browser: challenge.browser,
      operatingSystem: challenge.operatingSystem,
      ipAddress: ip,
      expiresInMinutes: Math.round(deps.config.otpTtlSeconds / 60),
    });

    if (!delivery.delivered) {
      throw new AppError(
        503,
        "EMAIL_DELIVERY_FAILED",
        delivery.error || "Failed to send verification email"
      );
    }

    // NEVER log the OTP code or email body!
    await recordAudit(c, {
      eventType: "OTP_SENT",
      userId: user.uid,
      appId: challenge.appId,
      deviceId: challenge.deviceId,
      message: `Verification code dispatched via ${delivery.provider} to ${maskEmail(user.verifiedEmail)}`,
      details: {
        provider: delivery.provider,
        isMock: delivery.isMock,
        resendCount,
      },
    });

    return c.json(
      okResponse(
        {
          challengeId: challenge.challengeId,
          maskedEmail: maskEmail(user.verifiedEmail),
          expiresAt,
          resendAvailableAt,
          provider: delivery.provider,
          isMockDelivery: delivery.isMock,
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/auth/verify-otp (Stage 2B: Atomic single-use OTP verify + optional 30-day device trust)
  router.post("/verify-otp", async (c) => {
    const deps = c.get("deps");
    deps.quota.consumeApiRequest();
    const ip = getClientIp(c);
    const ua = c.req.header("user-agent") || "";
    const nowDate = deps.now();
    const nowIso = nowDate.toISOString();

    deps.rateLimiter.check(`otp-verify:ip:${ip}`, 30, 300);

    const body = await c.req.json().catch(() => null);
    const parsed = verifyOtpRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid OTP verification request", parsed.error.flatten());
    }

    const { challengeId, code, trustDevice, deviceName } = parsed.data;

    type VerifyTxOutcome =
      | { ok: true; challenge: LoginChallengeRecord }
      | {
          ok: false;
          error: AppError;
          locked?: boolean;
          attemptsRemaining?: number;
          challenge?: LoginChallengeRecord;
        };

    // Atomic transaction prevents concurrent replay/reuse of the same OTP!
    const txOutcome = await deps.store.runChallengeTransaction<VerifyTxOutcome>(challengeId, async (ch) => {
      if (!ch) {
        return { result: { ok: false as const, error: new AppError(400, "OTP_EXPIRED", "Challenge not found") } };
      }
      if (ch.status === "USED" || ch.usedAt !== null) {
        return {
          result: {
            ok: false as const,
            error: new AppError(400, "OTP_INVALID", "Verification code has already been used"),
          },
        };
      }
      if (ch.status === "LOCKED" || ch.attempts >= ch.maxAttempts) {
        return {
          result: {
            ok: false as const,
            error: new AppError(423, "OTP_LOCKED", "Maximum OTP verification attempts exceeded"),
          },
        };
      }
      if (ch.status !== "PENDING" || !ch.otpHash || !ch.otpExpiresAt) {
        return {
          result: {
            ok: false as const,
            error: new AppError(400, "OTP_EXPIRED", "No active verification code for this challenge"),
          },
        };
      }
      if (ch.otpExpiresAt <= nowIso || ch.expiresAt <= nowIso) {
        ch.status = "EXPIRED";
        return {
          result: {
            ok: false as const,
            error: new AppError(400, "OTP_EXPIRED", "Verification code has expired (5 minute limit)"),
          },
          updated: ch,
        };
      }

      const valid = await verifyOtpDigest(
        deps.config.otpHmacSecret,
        {
          challengeId: ch.challengeId,
          userId: ch.userId,
          deviceId: ch.deviceId,
          code,
        },
        ch.otpHash
      );

      if (!valid) {
        ch.attempts += 1;
        const locked = ch.attempts >= ch.maxAttempts;
        if (locked) {
          ch.status = "LOCKED";
        }
        return {
          result: {
            ok: false as const,
            locked,
            attemptsRemaining: Math.max(0, ch.maxAttempts - ch.attempts),
            challenge: ch,
            error: locked
              ? new AppError(423, "OTP_LOCKED", "Too many incorrect codes; challenge locked")
              : new AppError(401, "OTP_INVALID", "Incorrect verification code", {
                  attemptsRemaining: ch.maxAttempts - ch.attempts,
                }),
          },
          updated: ch,
        };
      }

      // Valid OTP -> atomically mark USED so no concurrent caller can succeed
      ch.status = "USED";
      ch.usedAt = nowIso;
      return {
        result: { ok: true as const, challenge: ch },
        updated: ch,
      };
    });

    if (!txOutcome.ok) {
      if ("challenge" in txOutcome && txOutcome.challenge) {
        await recordAudit(c, {
          eventType: txOutcome.locked ? "OTP_LOCKED" : "OTP_FAILED",
          severity: txOutcome.locked ? "SECURITY" : "WARN",
          userId: txOutcome.challenge.userId,
          appId: txOutcome.challenge.appId,
          deviceId: txOutcome.challenge.deviceId,
          message: txOutcome.locked
            ? "OTP challenge locked after max failed attempts"
            : "OTP verification failed",
          details: { attempts: txOutcome.challenge.attempts },
        });
      }
      throw txOutcome.error;
    }

    const challenge = txOutcome.challenge;
    deps.quota.consumeReads(2);
    const user = await deps.store.getUserByUid(challenge.userId);
    if (!user || user.status !== "ACTIVE") {
      throw new AppError(403, "FORBIDDEN", "User account is disabled");
    }

    // Update device record; optionally issue 30-day high-entropy HttpOnly trusted device token
    let device = await deps.store.getDevice(user.uid, challenge.deviceId);
    if (!device) {
      const parsedUa = parseUserAgent(ua);
      device = {
        deviceId: challenge.deviceId,
        userId: user.uid,
        deviceName: deviceName || parsedUa.defaultDeviceName,
        deviceType: parsedUa.deviceType,
        browser: parsedUa.browser,
        operatingSystem: parsedUa.operatingSystem,
        tokenHash: null,
        firstLoginAt: nowIso,
        lastLoginAt: nowIso,
        lastActiveAt: nowIso,
        lastIpAddress: ip,
        verifiedAt: nowIso,
        trustedUntil: null,
        revokedAt: null,
        status: "UNVERIFIED",
        lastAppId: challenge.appId,
      };
    } else {
      if (deviceName) device.deviceName = deviceName;
      device.lastLoginAt = nowIso;
      device.lastActiveAt = nowIso;
      device.lastIpAddress = ip;
      device.verifiedAt = nowIso;
      device.lastAppId = challenge.appId;
    }

    if (trustDevice) {
      const rawDeviceToken = generateSecureToken(32); // 256-bit CSPRNG token
      device.tokenHash = await hmacSha256Hex(deps.config.deviceTokenHmacSecret, rawDeviceToken);
      device.trustedUntil = addDays(nowDate, deps.config.trustedDeviceTtlDays);
      device.status = "TRUSTED";
      device.revokedAt = null;

      setCookie(c, COOKIE_TRUSTED_DEVICE, rawDeviceToken, {
        httpOnly: true,
        secure: deps.config.cookieSecure,
        sameSite: deps.config.cookieSameSite,
        path: "/",
        maxAge: deps.config.trustedDeviceTtlDays * 24 * 3600,
        ...(deps.config.cookieDomain ? { domain: deps.config.cookieDomain } : {}),
      });
    } else {
      device.status = "UNVERIFIED";
      device.tokenHash = null;
      device.trustedUntil = null;
    }

    deps.quota.consumeWrites(2);
    await deps.store.saveDevice(device);

    user.lastLoginAt = nowIso;
    user.updatedAt = nowIso;
    await deps.store.saveUser(user);

    // Create fresh server-side Session (Session Fixation prevention)
    const { session, accessToken, refreshToken } = await createSessionForUser({
      deps,
      user,
      deviceId: device.deviceId,
      appId: challenge.appId,
      authLevel: "MFA_VERIFIED",
      ipAddress: ip,
      userAgent: ua,
    });

    setCookie(c, COOKIE_SESSION_TOKEN, accessToken, {
      httpOnly: true,
      secure: deps.config.cookieSecure,
      sameSite: deps.config.cookieSameSite,
      path: "/",
      maxAge: deps.config.accessTokenTtlSeconds,
      ...(deps.config.cookieDomain ? { domain: deps.config.cookieDomain } : {}),
    });
    setCookie(c, COOKIE_CSRF_TOKEN, session.csrfToken, {
      httpOnly: false,
      secure: deps.config.cookieSecure,
      sameSite: deps.config.cookieSameSite,
      path: "/",
      maxAge: deps.config.accessTokenTtlSeconds,
      ...(deps.config.cookieDomain ? { domain: deps.config.cookieDomain } : {}),
    });

    await recordAudit(c, {
      eventType: "OTP_VERIFIED",
      userId: user.uid,
      appId: challenge.appId,
      deviceId: device.deviceId,
      sessionId: session.sessionId,
      message: trustDevice
        ? `OTP verified; device trusted for ${deps.config.trustedDeviceTtlDays} days`
        : "OTP verified; session created without device trust",
    });

    if (trustDevice) {
      await recordAudit(c, {
        eventType: "DEVICE_TRUSTED",
        userId: user.uid,
        appId: challenge.appId,
        deviceId: device.deviceId,
        sessionId: session.sessionId,
        message: `Browser instance marked trusted until ${device.trustedUntil}`,
      });
    }

    return c.json(
      okResponse(
        {
          status: "AUTHENTICATED" as const,
          user: toPublicUser(user),
          session: toPublicSession(session, nowDate.getTime(), session.sessionId),
          device: toPublicDevice(device, nowDate.getTime(), device.deviceId),
          accessToken,
          refreshToken,
          csrfToken: session.csrfToken,
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/auth/refresh
  router.post("/refresh", async (c) => {
    const deps = c.get("deps");
    deps.quota.consumeApiRequest();
    const nowDate = deps.now();
    const nowIso = nowDate.toISOString();
    const nowSec = Math.floor(nowDate.getTime() / 1000);

    const body = await c.req.json().catch(() => ({}));
    const parsed = refreshSessionSchema.safeParse(body);
    if (!parsed.success || !parsed.data.refreshToken) {
      throw new AppError(400, "VALIDATION_ERROR", "Missing refreshToken");
    }

    const refreshHash = await hmacSha256Hex(
      deps.config.sessionSigningSecret,
      parsed.data.refreshToken
    );
    deps.quota.consumeReads(2);
    const session = await deps.store.findSessionByRefreshHash(refreshHash);
    if (!session || session.status !== "ACTIVE" || session.revokedAt !== null) {
      throw new AppError(401, "SESSION_REVOKED", "Session is revoked or invalid");
    }
    if (session.expiresAt <= nowIso) {
      session.status = "EXPIRED";
      await deps.store.saveSession(session);
      throw new AppError(401, "SESSION_EXPIRED", "Session has expired");
    }

    const user = await deps.store.getUserByUid(session.userId);
    if (!user || user.status !== "ACTIVE") {
      throw new AppError(403, "FORBIDDEN", "User account is not active");
    }

    deps.quota.consumeReads(1);
    const device = await deps.store.getDevice(session.userId, session.deviceId);
    if (!device || device.status === "REVOKED" || device.revokedAt) {
      throw new AppError(401, "SESSION_REVOKED", "Session device is no longer active");
    }

    // Rotate access & refresh tokens
    const newRefreshToken = generateSecureToken(32);
    const newAccessToken = await signAccessToken(
      {
        sub: user.uid,
        sid: session.sessionId,
        did: session.deviceId,
        app: session.appId,
        role: user.role,
        amr: session.authenticationLevel === "TRUSTED_DEVICE" ? "TRUSTED_DEVICE" : "MFA_VERIFIED",
        iat: nowSec,
        exp: nowSec + deps.config.accessTokenTtlSeconds,
      },
      deps.config.sessionSigningSecret
    );

    session.accessTokenHash = await hmacSha256Hex(
      deps.config.sessionSigningSecret,
      newAccessToken
    );
    session.refreshTokenHash = await hmacSha256Hex(
      deps.config.sessionSigningSecret,
      newRefreshToken
    );
    session.lastActiveAt = nowIso;

    deps.quota.consumeWrites(1);
    if (!await deps.store.saveSession(session, refreshHash)) {
      throw new AppError(401, "SESSION_REVOKED", "Session was revoked or already refreshed");
    }

    setCookie(c, COOKIE_SESSION_TOKEN, newAccessToken, {
      httpOnly: true,
      secure: deps.config.cookieSecure,
      sameSite: deps.config.cookieSameSite,
      path: "/",
      maxAge: deps.config.accessTokenTtlSeconds,
      ...(deps.config.cookieDomain ? { domain: deps.config.cookieDomain } : {}),
    });

    await recordAudit(c, {
      eventType: "SESSION_REFRESHED",
      userId: user.uid,
      appId: session.appId,
      deviceId: session.deviceId,
      sessionId: session.sessionId,
      message: "Session tokens rotated",
    });

    return c.json(
      okResponse(
        {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          csrfToken: session.csrfToken,
          session: toPublicSession(session, nowDate.getTime(), session.sessionId),
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/auth/logout
  router.post("/logout", requireAuth, async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    auth.session.status = "REVOKED";
    auth.session.revokedAt = nowIso;
    deps.quota.consumeWrites(1);
    await deps.store.saveSession(auth.session);

    deleteCookie(c, COOKIE_SESSION_TOKEN, { path: "/" });
    deleteCookie(c, COOKIE_CSRF_TOKEN, { path: "/" });

    await recordAudit(c, {
      eventType: "SESSION_REVOKED",
      userId: auth.user.uid,
      appId: auth.session.appId,
      deviceId: auth.session.deviceId,
      sessionId: auth.session.sessionId,
      message: "User logged out current session",
    });

    return c.json(okResponse({ loggedOut: true }, c.get("requestId"), nowIso));
  });

  // GET /api/v1/auth/me
  router.get("/me", requireAuth, async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowDate = deps.now();
    const device = await deps.store.getDevice(auth.user.uid, auth.session.deviceId);

    return c.json(
      okResponse(
        {
          user: toPublicUser(auth.user),
          session: toPublicSession(auth.session, nowDate.getTime(), auth.session.sessionId),
          device: device ? toPublicDevice(device, nowDate.getTime(), device.deviceId) : null,
          csrfToken: auth.session.csrfToken,
        },
        c.get("requestId"),
        nowDate.toISOString()
      )
    );
  });

  // POST /api/v1/auth/change-password
  router.post("/change-password", requireAuth, async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid password change payload", parsed.error.flatten());
    }

    const verify = await deps.authAdapter.verifyPassword(
      auth.user.email,
      parsed.data.currentPassword
    );
    if (!verify.valid || verify.uid !== auth.user.uid) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Current password is incorrect");
    }

    await deps.authAdapter.updatePassword({
      uid: auth.user.uid,
      email: auth.user.email,
      newPassword: parsed.data.newPassword,
      idToken: verify.idToken,
    });

    auth.user.passwordChangedAt = nowIso;
    auth.user.updatedAt = nowIso;
    await deps.store.saveUser(auth.user);

    let revokedDevices = 0;
    let revokedSessions = 0;

    if (parsed.data.revokeAllDevices) {
      const devices = await deps.store.listDevicesByUser(auth.user.uid);
      for (const dev of devices) {
        if (dev.status !== "REVOKED") {
          dev.status = "REVOKED";
          dev.tokenHash = null;
          dev.revokedAt = nowIso;
          await deps.store.saveDevice(dev);
          revokedDevices++;
        }
      }
      const sessions = await deps.store.listSessionsByUser(auth.user.uid);
      for (const ses of sessions) {
        if (ses.status === "ACTIVE") {
          ses.status = "REVOKED";
          ses.revokedAt = nowIso;
          await deps.store.saveSession(ses);
          revokedSessions++;
        }
      }
      deleteCookie(c, COOKIE_SESSION_TOKEN, { path: "/" });
      deleteCookie(c, COOKIE_TRUSTED_DEVICE, { path: "/" });
      deleteCookie(c, COOKIE_CSRF_TOKEN, { path: "/" });
    }

    await recordAudit(c, {
      eventType: "PASSWORD_CHANGED",
      severity: "SECURITY",
      userId: auth.user.uid,
      deviceId: auth.session.deviceId,
      sessionId: auth.session.sessionId,
      message: "Password updated via Firebase Auth",
      details: { revokedDevices, revokedSessions },
    });

    return c.json(
      okResponse(
        { passwordChanged: true, revokedDevices, revokedSessions },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/auth/forgot-password (Anti-enumeration uniform response)
  router.post("/forgot-password", async (c) => {
    const deps = c.get("deps");
    deps.quota.consumeApiRequest();
    const ip = getClientIp(c);
    deps.rateLimiter.check(`forgot:ip:${ip}`, 10, 600);
    const nowIso = deps.now().toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = requestPasswordResetSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid identifier");
    }

    const id = parsed.data.identifier;
    const user = id.includes("@")
      ? await deps.store.getUserByEmail(id)
      : await deps.store.getUserByUserId(id);

    if (user && user.status === "ACTIVE") {
      await deps.authAdapter.sendPasswordReset(user.email).catch(() => undefined);
    }

    // Always return identical success message to prevent user enumeration
    return c.json(
      okResponse(
        {
          accepted: true,
          message: "If an eligible account exists, password reset instructions have been initiated.",
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/auth/sso/authorize (Unified Login Center: One-time Auth Code + PKCE + Strict Redirect URI)
  router.post("/sso/authorize", requireAuth, async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowDate = deps.now();
    const nowIso = nowDate.toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = ssoAuthorizeSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid SSO authorize parameters", parsed.error.flatten());
    }

    const { appId, redirectUri, state, codeChallenge, codeChallengeMethod } = parsed.data;

    deps.quota.consumeReads(1);
    const app = await deps.store.getApplication(appId);
    if (!app) {
      throw new AppError(404, "APP_NOT_FOUND", `Application '${appId}' not found`);
    }
    if (app.status !== "ACTIVE") {
      throw new AppError(403, "APP_DISABLED", `Application '${appId}' is not active`);
    }

    // Strict redirectUri whitelist prevents open redirect attacks!
    if (!isRedirectUriAllowed(redirectUri, app.redirectUris)) {
      await recordAudit(c, {
        eventType: "SSO_REDIRECT_REJECTED",
        severity: "SECURITY",
        userId: auth.user.uid,
        appId,
        sessionId: auth.session.sessionId,
        message: "Rejected unregistered SSO redirectUri",
        details: { redirectUri },
      });
      throw new AppError(
        400,
        "INVALID_REDIRECT_URI",
        "redirectUri is not registered in the application allowlist"
      );
    }

    const hasAccess =
      auth.user.role === "ADMIN" ||
      auth.user.allowedAppIds.includes("*") ||
      auth.user.allowedAppIds.includes(appId);
    if (!hasAccess) {
      throw new AppError(403, "FORBIDDEN", "User is not authorized for target application");
    }

    const rawCode = generateSecureToken(32);
    const codeHash = await hmacSha256Hex(deps.config.ssoCodeHmacSecret, rawCode);

    deps.quota.consumeWrites(1);
    await deps.store.saveSsoCode({
      codeHash,
      userId: auth.user.uid,
      sourceSessionId: auth.session.sessionId,
      deviceId: auth.session.deviceId,
      appId,
      redirectUri,
      state,
      codeChallenge,
      codeChallengeMethod,
      createdAt: nowIso,
      expiresAt: addSeconds(nowDate, 60), // 60-second short-lived one-time code
      usedAt: null,
    });

    await recordAudit(c, {
      eventType: "SSO_CODE_ISSUED",
      userId: auth.user.uid,
      appId,
      deviceId: auth.session.deviceId,
      sessionId: auth.session.sessionId,
      message: `Issued one-time PKCE SSO code for ${appId}`,
    });

    // Safe callback URL contains ONLY short-lived one-time code + state (NEVER tokens/passwords/OTP)
    const callbackUrl = new URL(redirectUri);
    callbackUrl.searchParams.set("code", rawCode);
    callbackUrl.searchParams.set("state", state);

    return c.json(
      okResponse(
        {
          code: rawCode,
          state,
          redirectUrl: callbackUrl.toString(),
          expiresInSeconds: 60,
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/auth/sso/token (Exchange one-time PKCE code for app-scoped session)
  router.post("/sso/token", async (c) => {
    const deps = c.get("deps");
    deps.quota.consumeApiRequest();
    const nowDate = deps.now();
    const nowIso = nowDate.toISOString();

    const body = await c.req.json().catch(() => null);
    const parsed = ssoTokenExchangeSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid SSO token exchange payload", parsed.error.flatten());
    }

    const { code, codeVerifier, appId, redirectUri } = parsed.data;
    const codeHash = await hmacSha256Hex(deps.config.ssoCodeHmacSecret, code);
    const consumed = await deps.store.consumeSsoCode(codeHash, nowIso);
    if (!consumed) {
      throw new AppError(400, "UNAUTHORIZED", "Authorization code is invalid, expired, or already used");
    }

    if (consumed.appId !== appId || consumed.redirectUri !== redirectUri) {
      throw new AppError(400, "INVALID_REDIRECT_URI", "Authorization code binding mismatch");
    }

    const pkceOk = await verifyPkceS256(codeVerifier, consumed.codeChallenge);
    if (!pkceOk) {
      throw new AppError(401, "UNAUTHORIZED", "PKCE code_verifier verification failed");
    }

    const sourceSession = await deps.store.getSession(consumed.sourceSessionId);
    if (!sourceSession || sourceSession.status !== "ACTIVE" || sourceSession.revokedAt !== null) {
      throw new AppError(401, "SESSION_REVOKED", "Originating SSO session is no longer active");
    }

    const user = await deps.store.getUserByUid(consumed.userId);
    if (!user || user.status !== "ACTIVE") {
      throw new AppError(403, "FORBIDDEN", "User account is not active");
    }

    const { session, accessToken, refreshToken } = await createSessionForUser({
      deps,
      user,
      deviceId: consumed.deviceId,
      appId,
      authLevel: sourceSession.authenticationLevel,
      ipAddress: getClientIp(c),
      userAgent: c.req.header("user-agent") || "",
    });

    await recordAudit(c, {
      eventType: "SSO_TOKEN_EXCHANGED",
      userId: user.uid,
      appId,
      deviceId: consumed.deviceId,
      sessionId: session.sessionId,
      message: `Exchanged PKCE SSO code for app session (${appId})`,
    });

    return c.json(
      okResponse(
        {
          user: toPublicUser(user),
          session: toPublicSession(session, nowDate.getTime(), session.sessionId),
          accessToken,
          refreshToken,
          csrfToken: session.csrfToken,
        },
        c.get("requestId"),
        nowIso
      )
    );
  });

  return router;
}
