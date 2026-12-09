import type { LocaleCode } from "@ucb/shared-types";

export interface ApiConfig {
  appEnv: "local" | "test" | "staging" | "production";
  port: number;
  defaultTimezone: string;
  defaultLocale: LocaleCode;
  allowedCorsOrigins: string[];
  dataStoreDriver: "firestore" | "memory";
  firebaseProjectId: string;
  firebaseWebApiKey: string;
  firebaseAuthEmulatorHost?: string;
  firestoreEmulatorHost?: string;
  googleServiceAccountEmail?: string;
  googleServiceAccountPrivateKey?: string;
  otpHmacSecret: string;
  sessionSigningSecret: string;
  deviceTokenHmacSecret: string;
  ssoCodeHmacSecret: string;
  emailProvider: "apps-script" | "brevo" | "mock";
  appsScriptWebhookUrl?: string;
  appsScriptSharedSecret?: string;
  brevoApiKey?: string;
  brevoSenderEmail?: string;
  brevoSenderName?: string;
  otpTtlSeconds: number;
  otpMaxAttempts: number;
  otpResendCooldownSeconds: number;
  trustedDeviceTtlDays: number;
  sessionTtlHours: number;
  accessTokenTtlSeconds: number;
  cookieSecure: boolean;
  cookieSameSite: "Strict" | "Lax" | "None";
  cookieDomain?: string;
  quotaLimits: {
    maxDailyReads: number;
    maxDailyWrites: number;
    maxDailyEmails: number;
    maxDailyApiRequests: number;
  };
}

function parseIntEnv(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const parsed = Number.parseInt(val, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(env: Record<string, string | undefined>): ApiConfig {
  const rawEnv = (env.APP_ENV || env.NODE_ENV || "local").toLowerCase();
  const appEnv: ApiConfig["appEnv"] =
    rawEnv === "production"
      ? "production"
      : rawEnv === "staging"
      ? "staging"
      : rawEnv === "test"
      ? "test"
      : "local";

  const isProd = appEnv === "production" || appEnv === "staging";
  const emailProviderRaw = (env.EMAIL_PROVIDER || (isProd ? "apps-script" : "mock")) as
    | "apps-script"
    | "brevo"
    | "mock";

  if (isProd && (env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST ||
    env.DATA_STORE_DRIVER === "memory" || (env.COOKIE_SECURE !== undefined && env.COOKIE_SECURE !== "true"))) {
    throw new Error("Staging and production require live Firebase services and secure cookies");
  }

  if (isProd && emailProviderRaw !== "apps-script" && emailProviderRaw !== "brevo") {
    throw new Error("SECURITY VIOLATION: A supported live email provider is required in staging/production");
  }

  const otpHmacSecret =
    env.OTP_HMAC_SECRET || (isProd ? "" : "local-dev-otp-hmac-secret-do-not-use-in-prod-0123456789");
  const sessionSigningSecret =
    env.SESSION_SIGNING_SECRET ||
    (isProd ? "" : "local-dev-session-secret-do-not-use-in-prod-0123456789");
  const deviceTokenHmacSecret =
    env.DEVICE_TOKEN_HMAC_SECRET ||
    (isProd ? "" : "local-dev-device-secret-do-not-use-in-prod-0123456789");
  const ssoCodeHmacSecret =
    env.SSO_CODE_HMAC_SECRET ||
    (isProd ? "" : "local-dev-sso-secret-do-not-use-in-prod-0123456789");

  if (
    isProd &&
    (otpHmacSecret.length < 32 ||
      sessionSigningSecret.length < 32 ||
      deviceTokenHmacSecret.length < 32 ||
      ssoCodeHmacSecret.length < 32)
  ) {
    throw new Error(
      "SECURITY VIOLATION: All HMAC and signing secrets must be >= 32 chars in production"
    );
  }

  const trustedDays = Math.min(30, Math.max(1, parseIntEnv(env.TRUSTED_DEVICE_TTL_DAYS, 30)));

  return {
    appEnv,
    port: parseIntEnv(env.PORT, 8787),
    defaultTimezone: env.DEFAULT_TIMEZONE || "Asia/Tokyo",
    defaultLocale: (env.DEFAULT_LOCALE as LocaleCode) || "zh-CN",
    allowedCorsOrigins: (
      env.ALLOWED_CORS_ORIGINS ||
      "http://localhost:5173,http://localhost:5174,http://localhost:5175,http://127.0.0.1:5173,http://127.0.0.1:5174,http://127.0.0.1:5175"
    )
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    dataStoreDriver: env.DATA_STORE_DRIVER === "memory" ? "memory" : "firestore",
    firebaseProjectId: env.FIREBASE_PROJECT_ID || "demo-universal-cloud-backend",
    firebaseWebApiKey: env.FIREBASE_WEB_API_KEY || "demo-api-key",
    firebaseAuthEmulatorHost: env.FIREBASE_AUTH_EMULATOR_HOST || undefined,
    firestoreEmulatorHost: env.FIRESTORE_EMULATOR_HOST || undefined,
    googleServiceAccountEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL || undefined,
    googleServiceAccountPrivateKey: env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || undefined,
    otpHmacSecret,
    sessionSigningSecret,
    deviceTokenHmacSecret,
    ssoCodeHmacSecret,
    emailProvider: emailProviderRaw,
    appsScriptWebhookUrl: env.APPS_SCRIPT_WEBHOOK_URL || undefined,
    appsScriptSharedSecret: env.APPS_SCRIPT_SHARED_SECRET || undefined,
    brevoApiKey: env.BREVO_API_KEY || undefined,
    brevoSenderEmail: env.BREVO_SENDER_EMAIL || undefined,
    brevoSenderName: env.BREVO_SENDER_NAME || "UniversalCloudBackend",
    otpTtlSeconds: parseIntEnv(env.OTP_TTL_SECONDS, 300),
    otpMaxAttempts: parseIntEnv(env.OTP_MAX_ATTEMPTS, 5),
    otpResendCooldownSeconds: parseIntEnv(env.OTP_RESEND_COOLDOWN_SECONDS, 60),
    trustedDeviceTtlDays: trustedDays,
    sessionTtlHours: parseIntEnv(env.SESSION_TTL_HOURS, 168),
    accessTokenTtlSeconds: parseIntEnv(env.ACCESS_TOKEN_TTL_SECONDS, 1800),
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : isProd,
    cookieSameSite:
      env.COOKIE_SAME_SITE === "None"
        ? "None"
        : env.COOKIE_SAME_SITE === "Strict"
        ? "Strict"
        : "Lax",
    cookieDomain: env.COOKIE_DOMAIN || undefined,
    quotaLimits: {
      maxDailyReads: parseIntEnv(env.QUOTA_MAX_DAILY_READS, 40000),
      maxDailyWrites: parseIntEnv(env.QUOTA_MAX_DAILY_WRITES, 16000),
      maxDailyEmails: parseIntEnv(env.QUOTA_MAX_DAILY_EMAILS, 80),
      maxDailyApiRequests: parseIntEnv(env.QUOTA_MAX_DAILY_API_REQUESTS, 80000),
    },
  };
}
