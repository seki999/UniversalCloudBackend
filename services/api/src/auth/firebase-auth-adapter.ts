import { bytesToHex, generateId, timingSafeEqual } from "@ucb/auth-core";

export interface AuthVerifyResult {
  valid: boolean;
  uid?: string;
  email?: string;
  idToken?: string;
  error?: string;
}

export interface IdentityAuthAdapter {
  createUser(params: { email: string; password: string; displayName?: string }): Promise<{ uid: string }>;
  verifyPassword(email: string, password: string): Promise<AuthVerifyResult>;
  updatePassword(params: { uid: string; email: string; newPassword: string; idToken?: string }): Promise<void>;
  sendPasswordReset(email: string): Promise<void>;
}

/**
 * Real Firebase Authentication REST API Adapter.
 * Works identically against Firebase Auth production (`identitytoolkit.googleapis.com`)
 * AND the local Firebase Auth Emulator (`FIREBASE_AUTH_EMULATOR_HOST`).
 * All password hashing & credential storage are delegated exclusively to Firebase Auth.
 */
export class FirebaseRestAuthAdapter implements IdentityAuthAdapter {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly config: {
      webApiKey: string;
      emulatorHost?: string;
      fetchImpl?: typeof fetch;
    }
  ) {
    this.fetchFn = config.fetchImpl ?? ((...args) => fetch(...args));
    this.baseUrl = config.emulatorHost
      ? `http://${config.emulatorHost}/identitytoolkit.googleapis.com/v1`
      : "https://identitytoolkit.googleapis.com/v1";
  }

  async createUser(params: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<{ uid: string }> {
    const res = await this.fetchFn(
      `${this.baseUrl}/accounts:signUp?key=${encodeURIComponent(this.config.webApiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: params.email,
          password: params.password,
          displayName: params.displayName,
          returnSecureToken: true,
        }),
      }
    );
    const data = (await res.json()) as { localId?: string; error?: { message?: string } };
    if (!res.ok || !data.localId) {
      throw new Error(data.error?.message || `Firebase createUser failed: HTTP ${res.status}`);
    }
    return { uid: data.localId };
  }

  async verifyPassword(email: string, password: string): Promise<AuthVerifyResult> {
    try {
      const res = await this.fetchFn(
        `${this.baseUrl}/accounts:signInWithPassword?key=${encodeURIComponent(
          this.config.webApiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            password,
            returnSecureToken: true,
          }),
        }
      );
      const data = (await res.json()) as {
        localId?: string;
        email?: string;
        idToken?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.localId) {
        return { valid: false, error: data.error?.message || "INVALID_CREDENTIALS" };
      }
      return {
        valid: true,
        uid: data.localId,
        email: data.email,
        idToken: data.idToken,
      };
    } catch {
      return { valid: false, error: "AUTH_SERVICE_UNAVAILABLE" };
    }
  }

  async updatePassword(params: {
    uid: string;
    email: string;
    newPassword: string;
    idToken?: string;
  }): Promise<void> {
    if (!params.idToken) {
      throw new Error("Valid Firebase idToken is required to update password via REST API");
    }
    const res = await this.fetchFn(
      `${this.baseUrl}/accounts:update?key=${encodeURIComponent(this.config.webApiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idToken: params.idToken,
          password: params.newPassword,
          returnSecureToken: true,
        }),
      }
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(data.error?.message || `Firebase updatePassword failed: HTTP ${res.status}`);
    }
  }

  async sendPasswordReset(email: string): Promise<void> {
    await this.fetchFn(
      `${this.baseUrl}/accounts:sendOobCode?key=${encodeURIComponent(this.config.webApiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestType: "PASSWORD_RESET",
          email,
        }),
      }
    );
  }
}

/**
 * Local/Test-Only Auth Adapter using Web Crypto PBKDF2-SHA256 (100,000 iterations + per-user salt).
 * NEVER stores plaintext passwords; used strictly for local unit/integration tests when
 * Firebase Auth Emulator is not running.
 */
async function pbkdf2Hash(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: enc.encode(saltHex),
      iterations: 100_000,
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

export class LocalMemoryAuthAdapter implements IdentityAuthAdapter {
  private readonly accounts = new Map<
    string,
    { uid: string; email: string; salt: string; hash: string }
  >();

  async createUser(params: { email: string; password: string }): Promise<{ uid: string }> {
    const key = params.email.toLowerCase();
    if (this.accounts.has(key)) {
      throw new Error("EMAIL_EXISTS");
    }
    const uid = generateId("uid", 12);
    const salt = generateId("slt", 16);
    const hash = await pbkdf2Hash(params.password, salt);
    this.accounts.set(key, { uid, email: key, salt, hash });
    return { uid };
  }

  async seedUserWithUid(params: { uid: string; email: string; password: string }): Promise<void> {
    const key = params.email.toLowerCase();
    const salt = generateId("slt", 16);
    const hash = await pbkdf2Hash(params.password, salt);
    this.accounts.set(key, { uid: params.uid, email: key, salt, hash });
  }

  async verifyPassword(email: string, password: string): Promise<AuthVerifyResult> {
    const acc = this.accounts.get(email.toLowerCase());
    if (!acc) {
      // Perform dummy PBKDF2 to equalize response timing against user enumeration
      await pbkdf2Hash(password, "dummy_timing_salt_000000000000");
      return { valid: false, error: "INVALID_CREDENTIALS" };
    }
    const computed = await pbkdf2Hash(password, acc.salt);
    if (!timingSafeEqual(computed, acc.hash)) {
      return { valid: false, error: "INVALID_CREDENTIALS" };
    }
    return {
      valid: true,
      uid: acc.uid,
      email: acc.email,
      idToken: `local_id_token_${acc.uid}`,
    };
  }

  async updatePassword(params: {
    uid: string;
    email: string;
    newPassword: string;
  }): Promise<void> {
    const key = params.email.toLowerCase();
    const acc = this.accounts.get(key);
    if (!acc || acc.uid !== params.uid) {
      throw new Error("USER_NOT_FOUND");
    }
    const salt = generateId("slt", 16);
    const hash = await pbkdf2Hash(params.newPassword, salt);
    this.accounts.set(key, { ...acc, salt, hash });
  }

  async sendPasswordReset(_email: string): Promise<void> {
    // No-op in local memory adapter
  }
}
