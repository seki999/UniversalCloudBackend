import { describe, expect, it } from "vitest";
import { MockEmailProvider } from "@ucb/mail-provider";
import { createApiApp, DEFAULT_LOCAL_CREDENTIALS, seedLocalEnvironment } from "@ucb/api";
import { UniversalBackendSDK, SdkError } from "@ucb/sdk";

describe("UniversalBackendSDK unit & offline resilience", () => {
  it("handles offline mutations via queue, syncs when network recovers, and clears cache on logout (Test #22)", async () => {
    const emailProvider = new MockEmailProvider();
    const { app, deps } = createApiApp({
      env: { APP_ENV: "test", DATA_STORE_DRIVER: "memory", EMAIL_PROVIDER: "mock" },
      emailProvider,
    });
    await seedLocalEnvironment(deps, DEFAULT_LOCAL_CREDENTIALS);

    let simulateOffline = false;
    const customFetch: typeof fetch = async (input, init) => {
      if (simulateOffline) {
        throw new TypeError("Failed to fetch (simulated network outage)");
      }
      const req = input instanceof Request ? input : new Request(input, init);
      return app.fetch(req);
    };

    const sdk = new UniversalBackendSDK({
      appId: "demo-cloud-learning",
      apiBaseUrl: "http://localhost:8787",
      fetchImpl: customFetch,
      maxRetries: 0,
    });

    // Complete 2FA login via SDK
    const s1 = await sdk.login({
      identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
      password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
    });
    expect(s1.status).toBe("OTP_REQUIRED");
    await sdk.sendVerificationCode(s1.challengeId!);
    const otp = emailProvider.getLatestFor(DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail)!.code;
    await sdk.verifyEmailCode({ challengeId: s1.challengeId!, code: otp, trustDevice: false });
    expect(sdk.isAuthenticated()).toBe(true);

    // Go offline and hide an item -> queued safely
    simulateOffline = true;
    await expect(
      sdk.hideItem({
        itemId: "cloud:aws:network:direct-connect",
        itemType: "KNOWLEDGE",
        title: "AWS Direct Connect",
      })
    ).rejects.toMatchObject({ code: "OFFLINE_QUEUED" });
    expect(await sdk.getOfflineQueueSize()).toBe(1);

    // Offline read gracefully serves local cache without crashing
    const offlineRead = await sdk.getLearningProgress();
    expect(Array.isArray(offlineRead.items)).toBe(true);

    // Network recovers -> sync flushes offline queue to server!
    simulateOffline = false;
    const syncRes = await sdk.sync();
    expect(syncRes.flushedOperations).toBe(1);
    expect(await sdk.getOfflineQueueSize()).toBe(0);

    const hidden = await sdk.getHiddenItems();
    expect(hidden.items.some((i) => i.itemId === "cloud:aws:network:direct-connect")).toBe(true);

    // Logout purges auth state and sensitive cache
    await sdk.logout();
    expect(sdk.isAuthenticated()).toBe(false);
    await expect(sdk.getHiddenItems()).rejects.toBeInstanceOf(SdkError);
  });
});
