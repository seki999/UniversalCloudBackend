import { describe, expect, it } from "vitest";
import { MockEmailProvider } from "@ucb/mail-provider";
import {
  createApiApp,
  DEFAULT_LOCAL_CREDENTIALS,
  FirestoreRestDataStore,
  LocalMemoryAuthAdapter,
  seedLocalEnvironment,
} from "@ucb/api";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

describe.skipIf(!emulatorHost)(
  "FirestoreRestDataStore — Live Firebase Firestore Emulator Integration",
  () => {
    it("persists users, apps, sessions, and learning records via Firestore REST API v1", async () => {
      const store = new FirestoreRestDataStore({
        projectId: "demo-universal-cloud-backend",
        emulatorHost,
      });
      const emailProvider = new MockEmailProvider();
      const { app, deps } = createApiApp({
        env: { APP_ENV: "test", DATA_STORE_DRIVER: "firestore", EMAIL_PROVIDER: "mock" },
        store,
        authAdapter: new LocalMemoryAuthAdapter(),
        emailProvider,
      });

      await seedLocalEnvironment(deps, DEFAULT_LOCAL_CREDENTIALS);

      // Login Stage 1 -> Stage 2 -> Create & read record via real Firestore Emulator
      const s1 = await app.fetch(
        new Request("http://localhost:8787/api/v1/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: DEFAULT_LOCAL_CREDENTIALS.adminUserId,
            password: DEFAULT_LOCAL_CREDENTIALS.adminPassword,
            appId: "demo-cloud-learning",
          }),
        })
      );
      const s1Json = (await s1.json()) as { data: { challengeId: string } };
      expect(s1.status).toBe(200);

      await app.fetch(
        new Request("http://localhost:8787/api/v1/auth/send-otp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challengeId: s1Json.data.challengeId }),
        })
      );

      const code = emailProvider.getLatestFor(DEFAULT_LOCAL_CREDENTIALS.adminVerifiedEmail)!.code;
      const ver = await app.fetch(
        new Request("http://localhost:8787/api/v1/auth/verify-otp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            challengeId: s1Json.data.challengeId,
            code,
            trustDevice: true,
          }),
        })
      );
      const verJson = (await ver.json()) as { data: { accessToken: string } };
      expect(ver.status).toBe(200);

      // Write learning record to real Firestore Emulator
      const hideRes = await app.fetch(
        new Request("http://localhost:8787/api/v1/apps/demo-cloud-learning/hide", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${verJson.data.accessToken}`,
          },
          body: JSON.stringify({
            itemId: "cloud:aws:network:direct-connect",
            itemType: "KNOWLEDGE",
            title: "AWS Direct Connect",
            scope: "LOCAL",
          }),
        })
      );
      expect(hideRes.status).toBe(200);

      // Read back directly from Firestore Emulator
      const hiddenRes = await app.fetch(
        new Request("http://localhost:8787/api/v1/apps/demo-cloud-learning/hidden", {
          headers: { Authorization: `Bearer ${verJson.data.accessToken}` },
        })
      );
      const hiddenJson = (await hiddenRes.json()) as {
        data: { items: Array<{ itemId: string; hidden: boolean }> };
      };
      expect(hiddenRes.status).toBe(200);
      expect(
        hiddenJson.data.items.some(
          (i) => i.itemId === "cloud:aws:network:direct-connect" && i.hidden
        )
      ).toBe(true);
    });
  }
);
