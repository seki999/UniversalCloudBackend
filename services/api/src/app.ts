import { Hono } from "hono";
import {
  AppsScriptEmailProvider,
  BrevoEmailProvider,
  MockEmailProvider,
  type EmailProvider,
} from "@ucb/mail-provider";
import { loadConfig, type ApiConfig } from "./config.js";
import { AppError, errorResponse, okResponse } from "./errors.js";
import {
  FirebaseRestAuthAdapter,
  LocalMemoryAuthAdapter,
  type IdentityAuthAdapter,
} from "./auth/firebase-auth-adapter.js";
import { QuotaGuard } from "./quota/quota-guard.js";
import { RateLimiter } from "./rate-limit/rate-limiter.js";
import { FirestoreRestDataStore } from "./store/firestore-rest-store.js";
import { MemoryDataStore } from "./store/memory-store.js";
import type { DataStore } from "./store/types.js";
import {
  corsMiddleware,
  requestIdMiddleware,
  securityHeadersMiddleware,
  type AppEnv,
  type AppRuntimeDeps,
} from "./middleware/security.js";
import { createAuthRoutes } from "./routes/auth.js";
import { createDeviceRoutes } from "./routes/devices.js";
import { createAppRoutes } from "./routes/apps.js";
import { createDataRoutes } from "./routes/data.js";
import { createLearningRoutes } from "./routes/learning.js";
import { createAdminRoutes } from "./routes/admin.js";

export interface CreateApiAppOptions {
  env?: Record<string, string | undefined>;
  config?: ApiConfig;
  store?: DataStore;
  authAdapter?: IdentityAuthAdapter;
  emailProvider?: EmailProvider;
  quota?: QuotaGuard;
  rateLimiter?: RateLimiter;
  now?: () => Date;
}

export function buildRuntimeDeps(options: CreateApiAppOptions = {}): AppRuntimeDeps {
  const config = options.config ?? loadConfig(options.env ?? {});
  const now = options.now ?? (() => new Date());

  const store: DataStore =
    options.store ??
    (config.dataStoreDriver === "memory"
      ? new MemoryDataStore()
      : new FirestoreRestDataStore({
          projectId: config.firebaseProjectId,
          emulatorHost: config.firestoreEmulatorHost,
          serviceAccountEmail: config.googleServiceAccountEmail,
          serviceAccountPrivateKey: config.googleServiceAccountPrivateKey,
        }));

  const authAdapter: IdentityAuthAdapter =
    options.authAdapter ??
    (config.dataStoreDriver === "memory" && !config.firebaseAuthEmulatorHost
      ? new LocalMemoryAuthAdapter()
      : new FirebaseRestAuthAdapter({
          webApiKey: config.firebaseWebApiKey,
          emulatorHost: config.firebaseAuthEmulatorHost,
        }));

  let emailProvider: EmailProvider;
  if (options.emailProvider) {
    emailProvider = options.emailProvider;
  } else if (config.emailProvider === "apps-script") {
    emailProvider = new AppsScriptEmailProvider({
      webhookUrl: config.appsScriptWebhookUrl || "",
      sharedSecret: config.appsScriptSharedSecret || "",
    });
  } else if (config.emailProvider === "brevo") {
    emailProvider = new BrevoEmailProvider({
      apiKey: config.brevoApiKey || "",
      senderEmail: config.brevoSenderEmail || "",
      senderName: config.brevoSenderName || "UniversalCloudBackend",
    });
  } else {
    emailProvider = new MockEmailProvider();
  }

  const quota = options.quota ?? new QuotaGuard(config.quotaLimits, now);
  const rateLimiter = options.rateLimiter ?? new RateLimiter(now);

  return {
    config,
    store,
    authAdapter,
    emailProvider,
    quota,
    rateLimiter,
    now,
  };
}

export function createApiApp(options: CreateApiAppOptions = {}): {
  app: Hono<AppEnv>;
  deps: AppRuntimeDeps;
} {
  const deps = buildRuntimeDeps(options);
  const app = new Hono<AppEnv>();

  app.use("*", requestIdMiddleware(deps));
  app.use("*", securityHeadersMiddleware);
  app.use("*", corsMiddleware());

  // Health check (unauthenticated, returns zero sensitive data)
  app.get("/health", (c) => {
    return c.json(
      okResponse(
        {
          service: "UniversalCloudBackend",
          version: "1.0.0",
          status: "OK",
          environment: deps.config.appEnv,
          timezone: deps.config.defaultTimezone,
          emailProvider: deps.emailProvider.name,
        },
        c.get("requestId"),
        deps.now().toISOString()
      )
    );
  });

  // Local/Test ONLY helper endpoint to inspect latest mock OTP during local E2E testing.
  // Strictly disabled in staging & production AND disabled whenever emailProvider is not mock!
  if (
    (deps.config.appEnv === "local" || deps.config.appEnv === "test") &&
    deps.emailProvider instanceof MockEmailProvider
  ) {
    const mockProvider = deps.emailProvider;
    app.get("/api/v1/_dev/mock-inbox", (c) => {
      const email = c.req.query("email");
      const messages = email
        ? mockProvider.inbox.filter((m) => m.to.toLowerCase() === email.toLowerCase())
        : mockProvider.inbox;
      return c.json(
        okResponse(
          {
            warning: "LOCAL/TEST MOCK INBOX ONLY - NOT REAL EMAIL DELIVERY",
            count: messages.length,
            latest: messages[messages.length - 1] ?? null,
          },
          c.get("requestId"),
          deps.now().toISOString()
        )
      );
    });
  }

  // Mount /api/v1 routes
  app.route("/api/v1/auth", createAuthRoutes());
  app.route("/api/v1/devices", createDeviceRoutes());
  app.route("/api/v1/apps", createAppRoutes());
  app.route("/api/v1/apps", createDataRoutes());
  app.route("/api/v1/apps", createLearningRoutes());
  app.route("/api/v1/admin", createAdminRoutes());

  // 404 fallback
  app.notFound((c) => {
    return c.json(
      errorResponse("NOT_FOUND", `Route ${c.req.method} ${c.req.path} not found`, c.get("requestId"), deps.now().toISOString()),
      404
    );
  });

  // Global error handler
  app.onError((err, c) => {
    const reqId = c.get("requestId") || "unknown";
    const nowIso = deps.now().toISOString();

    if (err instanceof AppError) {
      return c.json(
        errorResponse(err.code, err.message, reqId, nowIso, err.details),
        err.status
      );
    }

    console.error(`[${reqId}] Unhandled API error:`, err instanceof Error ? err.message : "unknown");
    return c.json(
      errorResponse("INTERNAL_ERROR", "Internal server error", reqId, nowIso),
      500
    );
  });

  return { app, deps };
}
