import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { updateDeviceSchema } from "@ucb/validation";
import { AppError, okResponse } from "../errors.js";
import {
  COOKIE_CSRF_TOKEN,
  COOKIE_SESSION_TOKEN,
  COOKIE_TRUSTED_DEVICE,
  recordAudit,
  requireAuth,
  toPublicDevice,
  toPublicSession,
  type AppEnv,
} from "../middleware/security.js";

export function createDeviceRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use("*", requireAuth);

  // GET /api/v1/devices — list current user's devices
  router.get("/", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowDate = deps.now();

    deps.quota.consumeReads(1);
    const devices = await deps.store.listDevicesByUser(auth.user.uid);
    const items = devices.map((d) =>
      toPublicDevice(d, nowDate.getTime(), auth.session.deviceId)
    );

    return c.json(okResponse({ items }, c.get("requestId"), nowDate.toISOString()));
  });

  // GET /api/v1/devices/sessions — list current user's sessions
  router.get("/sessions", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowDate = deps.now();

    deps.quota.consumeReads(1);
    const sessions = await deps.store.listSessionsByUser(auth.user.uid);
    const items = sessions.map((s) =>
      toPublicSession(s, nowDate.getTime(), auth.session.sessionId)
    );

    return c.json(okResponse({ items }, c.get("requestId"), nowDate.toISOString()));
  });

  // PATCH /api/v1/devices/:deviceId — rename device
  router.patch("/:deviceId", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowDate = deps.now();
    const deviceId = c.req.param("deviceId");

    const body = await c.req.json().catch(() => null);
    const parsed = updateDeviceSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid device update payload", parsed.error.flatten());
    }

    const device = await deps.store.getDevice(auth.user.uid, deviceId);
    if (!device) {
      throw new AppError(404, "NOT_FOUND", "Device not found");
    }

    device.deviceName = parsed.data.deviceName;
    deps.quota.consumeWrites(1);
    await deps.store.saveDevice(device);

    return c.json(
      okResponse(
        { device: toPublicDevice(device, nowDate.getTime(), auth.session.deviceId) },
        c.get("requestId"),
        nowDate.toISOString()
      )
    );
  });

  // POST /api/v1/devices/:deviceId/revoke — force logout & revoke trust for one specific device ONLY
  router.post("/:deviceId/revoke", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const deviceId = c.req.param("deviceId");

    deps.quota.consumeReads(2);
    const device = await deps.store.getDevice(auth.user.uid, deviceId);
    if (!device) {
      throw new AppError(404, "NOT_FOUND", "Device not found");
    }

    // 1. Revoke device trust token hash immediately
    device.status = "REVOKED";
    device.tokenHash = null;
    device.trustedUntil = null;
    device.revokedAt = nowIso;
    deps.quota.consumeWrites(1);
    await deps.store.saveDevice(device);

    // 2. Immediately revoke ALL server-side sessions belonging to this deviceId (does NOT affect other devices!)
    const sessions = await deps.store.listSessionsByUser(auth.user.uid);
    let revokedSessions = 0;
    for (const s of sessions) {
      if (s.deviceId === deviceId && s.status === "ACTIVE") {
        s.status = "REVOKED";
        s.revokedAt = nowIso;
        deps.quota.consumeWrites(1);
        await deps.store.saveSession(s);
        revokedSessions++;
      }
    }

    if (deviceId === auth.session.deviceId) {
      deleteCookie(c, COOKIE_SESSION_TOKEN, { path: "/" });
      deleteCookie(c, COOKIE_TRUSTED_DEVICE, { path: "/" });
      deleteCookie(c, COOKIE_CSRF_TOKEN, { path: "/" });
    }

    await recordAudit(c, {
      eventType: "DEVICE_REVOKED",
      severity: "SECURITY",
      userId: auth.user.uid,
      deviceId,
      sessionId: auth.session.sessionId,
      message: `Force logged out device ${deviceId} and revoked trust`,
      details: { revokedSessions },
    });

    return c.json(
      okResponse({ deviceId, revoked: true, revokedSessions }, c.get("requestId"), nowIso)
    );
  });

  // POST /api/v1/devices/revoke-all — revoke all devices (optionally except current)
  router.post("/revoke-all", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const body = (await c.req.json().catch(() => ({}))) as { exceptCurrent?: boolean };
    const exceptCurrent = body?.exceptCurrent === true;

    const devices = await deps.store.listDevicesByUser(auth.user.uid);
    let revokedDevices = 0;
    for (const dev of devices) {
      if (exceptCurrent && dev.deviceId === auth.session.deviceId) continue;
      if (dev.status !== "REVOKED") {
        dev.status = "REVOKED";
        dev.tokenHash = null;
        dev.trustedUntil = null;
        dev.revokedAt = nowIso;
        deps.quota.consumeWrites(1);
        await deps.store.saveDevice(dev);
        revokedDevices++;
      }
    }

    const sessions = await deps.store.listSessionsByUser(auth.user.uid);
    let revokedSessions = 0;
    for (const ses of sessions) {
      if (exceptCurrent && ses.sessionId === auth.session.sessionId) continue;
      if (ses.status === "ACTIVE") {
        ses.status = "REVOKED";
        ses.revokedAt = nowIso;
        deps.quota.consumeWrites(1);
        await deps.store.saveSession(ses);
        revokedSessions++;
      }
    }

    if (!exceptCurrent) {
      deleteCookie(c, COOKIE_SESSION_TOKEN, { path: "/" });
      deleteCookie(c, COOKIE_TRUSTED_DEVICE, { path: "/" });
      deleteCookie(c, COOKIE_CSRF_TOKEN, { path: "/" });
    }

    await recordAudit(c, {
      eventType: "DEVICE_REVOKE_ALL",
      severity: "SECURITY",
      userId: auth.user.uid,
      deviceId: auth.session.deviceId,
      sessionId: auth.session.sessionId,
      message: exceptCurrent
        ? "Revoked all other devices and sessions"
        : "Revoked all devices and sessions",
      details: { exceptCurrent, revokedDevices, revokedSessions },
    });

    return c.json(
      okResponse(
        { exceptCurrent, revokedDevices, revokedSessions },
        c.get("requestId"),
        nowIso
      )
    );
  });

  // POST /api/v1/devices/sessions/:sessionId/revoke — revoke specific session
  router.post("/sessions/:sessionId/revoke", async (c) => {
    const deps = c.get("deps");
    const auth = c.get("auth")!;
    const nowIso = deps.now().toISOString();
    const sessionId = c.req.param("sessionId");

    const session = await deps.store.getSession(sessionId);
    if (!session || (session.userId !== auth.user.uid && auth.user.role !== "ADMIN")) {
      throw new AppError(404, "NOT_FOUND", "Session not found");
    }

    session.status = "REVOKED";
    session.revokedAt = nowIso;
    deps.quota.consumeWrites(1);
    await deps.store.saveSession(session);

    await recordAudit(c, {
      eventType: "SESSION_REVOKED",
      severity: "SECURITY",
      userId: session.userId,
      deviceId: session.deviceId,
      sessionId: session.sessionId,
      message: `Session ${sessionId} revoked`,
    });

    return c.json(okResponse({ sessionId, revoked: true }, c.get("requestId"), nowIso));
  });

  return router;
}
