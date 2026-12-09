import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { generateId, maskEmail, redactSensitiveData, verifyAccessToken } from "@ucb/auth-core";
import type {
  ApplicationRecord,
  AppPermission,
  AuditEventType,
  PublicDevice,
  PublicSession,
  PublicUser,
  SessionRecord,
  TrustedDeviceRecord,
  UserRecord,
} from "@ucb/shared-types";
import type { EmailProvider } from "@ucb/mail-provider";
import type { ApiConfig } from "../config.js";
import { AppError } from "../errors.js";
import type { DataStore } from "../store/types.js";
import type { IdentityAuthAdapter } from "../auth/firebase-auth-adapter.js";
import type { QuotaGuard } from "../quota/quota-guard.js";
import type { RateLimiter } from "../rate-limit/rate-limiter.js";

export const COOKIE_SESSION_TOKEN = "ucb_session";
export const COOKIE_TRUSTED_DEVICE = "ucb_trusted_device";
export const COOKIE_CSRF_TOKEN = "ucb_csrf";

export interface AppRuntimeDeps {
  config: ApiConfig;
  store: DataStore;
  authAdapter: IdentityAuthAdapter;
  emailProvider: EmailProvider;
  quota: QuotaGuard;
  rateLimiter: RateLimiter;
  now: () => Date;
}

export interface AuthContext {
  user: UserRecord;
  session: SessionRecord;
  authMethod: "bearer" | "cookie";
}

export type AppVariables = {
  requestId: string;
  deps: AppRuntimeDeps;
  auth?: AuthContext;
  app?: ApplicationRecord;
};

export type AppEnv = {
  Variables: AppVariables;
};

export function getClientIp(c: Context<AppEnv>): string {
  return (
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    c.req.header("x-real-ip") ||
    "127.0.0.1"
  );
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    uid: user.uid,
    userId: user.userId,
    email: user.email,
    maskedVerifiedEmail: maskEmail(user.verifiedEmail),
    displayName: user.displayName,
    role: user.role,
    status: user.status,
    allowedAppIds: user.allowedAppIds,
    locale: user.locale,
    timezone: user.timezone,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function toPublicDevice(
  device: TrustedDeviceRecord,
  nowMs: number,
  currentDeviceId?: string
): PublicDevice {
  const { tokenHash: _hidden, ...rest } = device;
  const lastActiveMs = Date.parse(device.lastActiveAt);
  const diffMin = (nowMs - lastActiveMs) / 60_000;
  let activityState: PublicDevice["activityState"] = "OFFLINE";
  if (device.status === "REVOKED") {
    activityState = "REVOKED";
  } else if (diffMin <= 15) {
    activityState = "RECENTLY_ACTIVE";
  } else if (diffMin <= 60) {
    activityState = "IDLE";
  }

  return {
    ...rest,
    isCurrentDevice: currentDeviceId ? device.deviceId === currentDeviceId : false,
    activityState,
  };
}

export function toPublicSession(
  session: SessionRecord,
  nowMs: number,
  currentSessionId?: string
): PublicSession {
  const lastActiveMs = Date.parse(session.lastActiveAt);
  const expiresMs = Date.parse(session.expiresAt);
  let activityState: PublicSession["activityState"] = "IDLE";
  if (session.status === "REVOKED") {
    activityState = "REVOKED";
  } else if (session.status === "EXPIRED" || expiresMs <= nowMs) {
    activityState = "EXPIRED";
  } else if ((nowMs - lastActiveMs) / 60_000 <= 15) {
    activityState = "RECENTLY_ACTIVE";
  }

  return {
    sessionId: session.sessionId,
    userId: session.userId,
    deviceId: session.deviceId,
    appId: session.appId,
    createdAt: session.createdAt,
    lastActiveAt: session.lastActiveAt,
    expiresAt: session.expiresAt,
    revokedAt: session.revokedAt,
    authenticationLevel: session.authenticationLevel,
    status: session.status,
    ipAddress: session.ipAddress,
    isCurrentSession: currentSessionId ? session.sessionId === currentSessionId : false,
    activityState,
  };
}

export async function recordAudit(
  c: Context<AppEnv>,
  params: {
    eventType: AuditEventType;
    severity?: "INFO" | "WARN" | "ERROR" | "SECURITY";
    userId?: string | null;
    appId?: string | null;
    deviceId?: string | null;
    sessionId?: string | null;
    message: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  const deps = c.get("deps");
  const safeDetails = redactSensitiveData(params.details ?? {});
  await deps.store.saveAuditLog({
    logId: generateId("log", 12),
    eventType: params.eventType,
    severity: params.severity ?? "INFO",
    userId: params.userId ?? null,
    appId: params.appId ?? null,
    deviceId: params.deviceId ?? null,
    sessionId: params.sessionId ?? null,
    ipAddress: getClientIp(c),
    userAgent: c.req.header("user-agent") || "",
    requestId: c.get("requestId"),
    message: params.message,
    details: safeDetails,
    createdAt: deps.now().toISOString(),
  });
}

export function requestIdMiddleware(deps: AppRuntimeDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const reqId = c.req.header("x-request-id") || generateId("req", 10);
    c.set("requestId", reqId);
    c.set("deps", deps);
    c.header("X-Request-Id", reqId);
    await next();
  };
}

export const securityHeadersMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
  );
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header("Cache-Control", "no-store");
};

export function corsMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const origin = c.req.header("origin");
    const deps = c.get("deps");

    let allowed = false;
    if (origin) {
      if (deps.config.allowedCorsOrigins.includes(origin)) {
        allowed = true;
      } else {
        const apps = await deps.store.listApplications();
        allowed = apps.some(
          (a) => a.status === "ACTIVE" && a.allowedOrigins.includes(origin)
        );
      }
    }

    if (origin && allowed) {
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Access-Control-Allow-Credentials", "true");
      c.header("Vary", "Origin");
      c.header("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
      c.header(
        "Access-Control-Allow-Headers",
        "Content-Type,Authorization,X-UCB-CSRF,X-UCB-App-Id,X-Request-Id,Idempotency-Key"
      );
      c.header("Access-Control-Max-Age", "600");
    }

    if (c.req.method === "OPTIONS") {
      return c.body(null, 204);
    }

    await next();
  };
}

/**
 * Mandatory server-side authentication, MFA-level, session validity,
 * user status, and CSRF verification middleware.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const deps = c.get("deps");
  deps.quota.consumeApiRequest();

  const authHeader = c.req.header("authorization");
  let token: string | undefined;
  let authMethod: "bearer" | "cookie" = "bearer";

  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
    authMethod = "bearer";
  } else {
    const cookieToken = getCookie(c, COOKIE_SESSION_TOKEN);
    if (cookieToken) {
      token = cookieToken;
      authMethod = "cookie";
    }
  }

  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required");
  }

  const nowDate = deps.now();
  const nowSec = Math.floor(nowDate.getTime() / 1000);
  const payload = await verifyAccessToken(token, deps.config.sessionSigningSecret, nowSec);
  if (!payload) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid or expired access token");
  }

  deps.quota.consumeReads(2);
  const session = await deps.store.getSession(payload.sid);
  if (!session || session.userId !== payload.sub) {
    throw new AppError(401, "SESSION_REVOKED", "Session does not exist");
  }
  if (session.status === "REVOKED" || session.revokedAt !== null) {
    throw new AppError(401, "SESSION_REVOKED", "Session has been revoked");
  }
  if (session.status === "EXPIRED" || session.expiresAt <= nowDate.toISOString()) {
    throw new AppError(401, "SESSION_EXPIRED", "Session has expired");
  }
  if (
    session.authenticationLevel !== "MFA_VERIFIED" &&
    session.authenticationLevel !== "TRUSTED_DEVICE"
  ) {
    throw new AppError(403, "MFA_REQUIRED", "Two-stage email verification is required");
  }

  // CSRF check for cookie-authenticated state-changing requests
  const method = c.req.method.toUpperCase();
  if (authMethod === "cookie" && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrfHeader = c.req.header("x-ucb-csrf");
    if (!csrfHeader || csrfHeader !== session.csrfToken) {
      throw new AppError(403, "CSRF_FAILED", "Missing or invalid CSRF token");
    }
  }

  const user = await deps.store.getUserByUid(session.userId);
  if (!user || user.status !== "ACTIVE") {
    throw new AppError(403, "FORBIDDEN", "User account is disabled or locked");
  }

  deps.quota.consumeReads(1);
  const dev = await deps.store.getDevice(user.uid, session.deviceId);
  if (!dev || dev.status === "REVOKED" || dev.revokedAt) {
    throw new AppError(401, "SESSION_REVOKED", "Session device is no longer active");
  }

  // Throttle session & device lastActiveAt writes (at most once every 60 seconds to save Spark quota)
  const lastActiveMs = Date.parse(session.lastActiveAt);
  if (nowDate.getTime() - lastActiveMs >= 60_000) {
    const nowIso = nowDate.toISOString();
    session.lastActiveAt = nowIso;
    deps.quota.consumeWrites(1);
    if (!await deps.store.saveSession(session)) {
      throw new AppError(401, "SESSION_REVOKED", "Session is no longer active");
    }
    dev.lastActiveAt = nowIso;
    await deps.store.saveDevice(dev);
  }

  c.set("auth", { user, session, authMethod });
  await next();
};

/**
 * Server-side RBAC check. NEVER trusts client-supplied isAdmin or role fields!
 */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = c.get("auth");
  if (!auth) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required");
  }
  if (auth.user.role !== "ADMIN") {
    await recordAudit(c, {
      eventType: "UNAUTHORIZED_ACCESS",
      severity: "SECURITY",
      userId: auth.user.uid,
      sessionId: auth.session.sessionId,
      deviceId: auth.session.deviceId,
      message: "Non-admin user attempted admin operation",
      details: { path: c.req.path, method: c.req.method },
    });
    throw new AppError(403, "FORBIDDEN", "Administrator privileges required");
  }
  await next();
};

/**
 * Application-level authorization & active status guard.
 * Note: Origin whitelist alone NEVER grants app access (especially on shared GitHub Pages origins).
 */
export function requireAppAccess(requiredPermission?: AppPermission): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const deps = c.get("deps");
    const auth = c.get("auth");
    if (!auth) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required");
    }

    const appId = c.req.param("appId");
    if (!appId) {
      throw new AppError(400, "VALIDATION_ERROR", "Missing appId parameter");
    }

    deps.quota.consumeReads(1);
    const app = await deps.store.getApplication(appId);
    if (!app) {
      throw new AppError(404, "APP_NOT_FOUND", `Application '${appId}' not found`);
    }

    if (app.status !== "ACTIVE") {
      await recordAudit(c, {
        eventType: "APP_ACCESS_DENIED",
        severity: "WARN",
        userId: auth.user.uid,
        appId,
        sessionId: auth.session.sessionId,
        deviceId: auth.session.deviceId,
        message: `Blocked request to non-active app (status=${app.status})`,
      });
      throw new AppError(
        403,
        "APP_DISABLED",
        `Application '${appId}' is currently ${app.status} and cannot process requests`
      );
    }

    // Check user-level permission for this app
    const hasWildcard = auth.user.allowedAppIds.includes("*");
    const hasDirect = auth.user.allowedAppIds.includes(appId);
    let hasMembership = false;
    if (!hasWildcard && !hasDirect && auth.user.role !== "ADMIN") {
      const memberships = await deps.store.listAppMembershipsForUser(auth.user.uid);
      const activeMembership = memberships.find(
        (m) => m.appId === appId && m.status === "ACTIVE"
      );
      if (activeMembership) {
        hasMembership =
          !requiredPermission || activeMembership.permissions.includes(requiredPermission);
      }
    }

    if (auth.user.role !== "ADMIN" && !hasWildcard && !hasDirect && !hasMembership) {
      await recordAudit(c, {
        eventType: "APP_ACCESS_DENIED",
        severity: "SECURITY",
        userId: auth.user.uid,
        appId,
        sessionId: auth.session.sessionId,
        deviceId: auth.session.deviceId,
        message: "User does not have permission to access this application",
      });
      throw new AppError(403, "FORBIDDEN", "Access to this application is not authorized");
    }

    if (requiredPermission && !app.permissions.includes(requiredPermission)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        `Application '${appId}' does not have permission '${requiredPermission}' enabled`
      );
    }

    // Throttle app.lastAccessAt update (at most once per 5 min)
    const nowIso = deps.now().toISOString();
    if (
      !app.lastAccessAt ||
      Date.parse(nowIso) - Date.parse(app.lastAccessAt) >= 5 * 60_000
    ) {
      app.lastAccessAt = nowIso;
      await deps.store.saveApplication(app);
    }

    c.set("app", app);
    await next();
  };
}
