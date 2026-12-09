// =============================================================================
// UniversalCloudBackend Auth Core (Pure Web Crypto API)
// Compatible with both Cloudflare Workers Free runtime and Node.js 20+.
// =============================================================================

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Cryptographically secure random token (base64url). Default 32 bytes = 256 bits.
 */
export function generateSecureToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/**
 * Cryptographically secure unique ID with prefix (e.g. "ses_...", "dev_...").
 */
export function generateId(prefix: string, byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return `${prefix}_${bytesToHex(bytes)}`;
}

/**
 * Cryptographically secure 6-digit numeric OTP using rejection sampling
 * to eliminate modulo bias.
 */
export function generateNumericOtp(digits = 6): string {
  const max = Math.pow(10, digits);
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    const val = buf[0]!;
    if (val < limit) {
      return (val % max).toString().padStart(digits, "0");
    }
  }
}

/**
 * Constant-time string comparison to prevent timing side-channel attacks.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return base64UrlEncode(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export async function verifyHmacSha256Hex(
  secret: string,
  message: string,
  expectedHex: string
): Promise<boolean> {
  const actualHex = await hmacSha256Hex(secret, message);
  return timingSafeEqual(actualHex, expectedHex);
}

/**
 * Bind OTP digest tightly to challengeId, userId, deviceId, and code.
 * Plaintext OTP is NEVER stored.
 */
export async function computeOtpDigest(
  secret: string,
  params: { challengeId: string; userId: string; deviceId: string; code: string }
): Promise<string> {
  const payload = `otp:v1:${params.challengeId}:${params.userId}:${params.deviceId}:${params.code}`;
  return hmacSha256Hex(secret, payload);
}

export async function verifyOtpDigest(
  secret: string,
  params: { challengeId: string; userId: string; deviceId: string; code: string },
  storedHash: string
): Promise<boolean> {
  const computed = await computeOtpDigest(secret, params);
  return timingSafeEqual(computed, storedHash);
}

/**
 * PKCE S256 challenge & verification.
 */
export async function computePkceS256Challenge(codeVerifier: string): Promise<string> {
  return sha256Base64Url(codeVerifier);
}

export async function verifyPkceS256(
  codeVerifier: string,
  codeChallenge: string
): Promise<boolean> {
  if (codeVerifier.length < 43 || codeVerifier.length > 128) {
    return false;
  }
  const computed = await computePkceS256Challenge(codeVerifier);
  return timingSafeEqual(computed, codeChallenge);
}

/**
 * Compact HS256 JWT for short-lived API access tokens (backed by server-side Session lookup).
 */
export interface AccessTokenPayload {
  sub: string; // uid
  sid: string; // sessionId
  did: string; // deviceId
  app: string; // appId
  role: "ADMIN" | "USER";
  amr: "MFA_VERIFIED" | "TRUSTED_DEVICE";
  iat: number;
  exp: number;
}

export async function signAccessToken(
  payload: AccessTokenPayload,
  secret: string
): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyAccessToken(
  token: string,
  secret: string,
  nowEpochSeconds = Math.floor(Date.now() / 1000)
): Promise<AccessTokenPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts as [string, string, string];
  const signingInput = `${headerB64}.${bodyB64}`;

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const expectedSig = base64UrlEncode(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput)))
  );
  if (!timingSafeEqual(expectedSig, sigB64)) {
    return null;
  }

  try {
    const header = JSON.parse(decoder.decode(base64UrlDecode(headerB64))) as { alg?: string };
    if (header.alg !== "HS256") return null;
    const payload = JSON.parse(decoder.decode(base64UrlDecode(bodyB64))) as AccessTokenPayload;
    if (typeof payload.exp !== "number" || payload.exp <= nowEpochSeconds) {
      return null;
    }
    if (!payload.sub || !payload.sid || !payload.did) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * RS256 Google OAuth 2.0 Service Account JWT Assertion (Pure Web Crypto).
 * Enables Cloudflare Workers Free runtime to obtain OAuth2 access tokens
 * for Cloud Firestore REST API & Firebase Identity Toolkit Admin API.
 */
function pemToPkcs8ArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function createGoogleServiceAccountJwt(params: {
  clientEmail: string;
  privateKeyPem: string;
  scopes: string[];
  nowEpochSeconds?: number;
}): Promise<string> {
  const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: params.clientEmail,
      scope: params.scopes.join(" "),
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const signingInput = `${header}.${claimSet}`;

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8ArrayBuffer(params.privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    encoder.encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/**
 * Mask email for safe client display (e.g. "se***@hotmail.com").
 */
export function maskEmail(email: string): string {
  const atIndex = email.indexOf("@");
  if (atIndex <= 0) return "***";
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0] ?? "*"}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

/**
 * Lightweight User-Agent parser (for display & risk metadata ONLY, never auth!).
 */
export interface ParsedUserAgent {
  browser: string;
  operatingSystem: string;
  deviceType: "DESKTOP" | "TABLET" | "MOBILE" | "UNKNOWN";
  defaultDeviceName: string;
}

export function parseUserAgent(ua: string): ParsedUserAgent {
  const s = ua || "";
  let browser = "Unknown Browser";
  if (/Edg\//i.test(s)) browser = "Microsoft Edge";
  else if (/OPR\//i.test(s)) browser = "Opera";
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = "Google Chrome";
  else if (/Firefox\//i.test(s)) browser = "Mozilla Firefox";
  else if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) browser = "Apple Safari";
  else if (/Playwright|HeadlessChrome/i.test(s)) browser = "Chromium";

  let operatingSystem = "Unknown OS";
  if (/Windows NT/i.test(s)) operatingSystem = "Windows";
  else if (/iPhone|iPad|iPod/i.test(s)) operatingSystem = "iOS";
  else if (/Mac OS X/i.test(s)) operatingSystem = "macOS";
  else if (/Android/i.test(s)) operatingSystem = "Android";
  else if (/Linux/i.test(s)) operatingSystem = "Linux";

  let deviceType: ParsedUserAgent["deviceType"] = "DESKTOP";
  if (/iPad|Tablet/i.test(s)) deviceType = "TABLET";
  else if (/Mobile|iPhone|Android/i.test(s)) deviceType = "MOBILE";
  else if (!s) deviceType = "UNKNOWN";

  return {
    browser,
    operatingSystem,
    deviceType,
    defaultDeviceName: `${browser} on ${operatingSystem}`,
  };
}

/**
 * Redact sensitive keys recursively before logging or auditing.
 */
const SENSITIVE_KEYS = new Set([
  "password",
  "currentpassword",
  "newpassword",
  "otp",
  "code",
  "verificationcode",
  "otphash",
  "token",
  "accesstoken",
  "refreshtoken",
  "devicetoken",
  "tokenhash",
  "secret",
  "privatekey",
  "authorization",
  "cookie",
  "set-cookie",
]);

export function redactSensitiveData<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveData(item)) as unknown as T;
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSensitiveData(value);
      }
    }
    return out as T;
  }
  return input;
}

/**
 * Format a UTC ISO date in a specific timezone (defaults to Asia/Tokyo).
 */
export function formatDateInTimezone(
  isoUtc: string,
  timeZone = "Asia/Tokyo",
  locale = "zh-CN"
): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(isoUtc));
  } catch {
    return isoUtc;
  }
}
