import { describe, expect, it } from "vitest";
import {
  computeOtpDigest,
  computePkceS256Challenge,
  generateNumericOtp,
  maskEmail,
  parseUserAgent,
  redactSensitiveData,
  signAccessToken,
  timingSafeEqual,
  verifyAccessToken,
  verifyOtpDigest,
  verifyPkceS256,
} from "@ucb/auth-core";
import { isValidGlobalItemId } from "@ucb/shared-types";
import { isRedirectUriAllowed } from "@ucb/validation";

describe("auth-core cryptographic primitives", () => {
  it("generates cryptographically secure 6-digit OTPs", () => {
    const codes = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const code = generateNumericOtp(6);
      expect(code).toMatch(/^\d{6}$/);
      codes.add(code);
    }
    expect(codes.size).toBeGreaterThan(40);
  });

  it("binds OTP HMAC digest to challengeId, userId, and deviceId", async () => {
    const secret = "test-secret-0123456789abcdef0123456789abcdef";
    const digest = await computeOtpDigest(secret, {
      challengeId: "chl_1",
      userId: "uid_1",
      deviceId: "dev_1",
      code: "123456",
    });
    expect(digest).not.toContain("123456");

    expect(
      await verifyOtpDigest(
        secret,
        { challengeId: "chl_1", userId: "uid_1", deviceId: "dev_1", code: "123456" },
        digest
      )
    ).toBe(true);

    // Binding mismatch must fail
    expect(
      await verifyOtpDigest(
        secret,
        { challengeId: "chl_2", userId: "uid_1", deviceId: "dev_1", code: "123456" },
        digest
      )
    ).toBe(false);
    expect(
      await verifyOtpDigest(
        secret,
        { challengeId: "chl_1", userId: "uid_1", deviceId: "dev_2", code: "123456" },
        digest
      )
    ).toBe(false);
  });

  it("signs and verifies HS256 access tokens with expiry enforcement", async () => {
    const secret = "session-secret-0123456789abcdef0123456789abcdef";
    const token = await signAccessToken(
      {
        sub: "uid_1",
        sid: "ses_1",
        did: "dev_1",
        app: "admin-web",
        role: "ADMIN",
        amr: "MFA_VERIFIED",
        iat: 1000,
        exp: 2000,
      },
      secret
    );

    const ok = await verifyAccessToken(token, secret, 1500);
    expect(ok?.sub).toBe("uid_1");
    expect(ok?.role).toBe("ADMIN");

    const expired = await verifyAccessToken(token, secret, 2001);
    expect(expired).toBeNull();

    const wrongKey = await verifyAccessToken(token, "wrong-secret", 1500);
    expect(wrongKey).toBeNull();
  });

  it("verifies PKCE S256 challenges correctly", async () => {
    const verifier = "a".repeat(64);
    const challenge = await computePkceS256Challenge(verifier);
    expect(await verifyPkceS256(verifier, challenge)).toBe(true);
    expect(await verifyPkceS256("b".repeat(64), challenge)).toBe(false);
  });

  it("redacts sensitive keys, masks email, parses UA, and validates GlobalItemId & redirectUri", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(maskEmail("alice@hotmail.com")).toBe("al***@hotmail.com");

    const redacted = redactSensitiveData({
      password: "secret",
      otp: "123456",
      nested: { refreshToken: "tok", ok: "keep" },
    });
    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.otp).toBe("[REDACTED]");
    expect(redacted.nested.refreshToken).toBe("[REDACTED]");
    expect(redacted.nested.ok).toBe("keep");

    const ua = parseUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36"
    );
    expect(ua.browser).toBe("Google Chrome");
    expect(ua.operatingSystem).toBe("Windows");
    expect(ua.deviceType).toBe("DESKTOP");

    expect(isValidGlobalItemId("en:word:prevail:verb:be-prevalent")).toBe(true);
    expect(isValidGlobalItemId("cloud:aws:network:direct-connect")).toBe(true);
    expect(isValidGlobalItemId("INVALID SPACE")).toBe(false);

    expect(
      isRedirectUriAllowed("https://user.github.io/app/callback", [
        "https://user.github.io/app/callback",
      ])
    ).toBe(true);
    expect(
      isRedirectUriAllowed("https://evil.example/steal", [
        "https://user.github.io/app/callback",
      ])
    ).toBe(false);
    expect(
      isRedirectUriAllowed("javascript:alert(1)", ["https://user.github.io/app/callback"])
    ).toBe(false);
  });
});
