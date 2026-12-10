import { expect, it, vi } from "vitest";
import { FirestoreRestDataStore } from "@ucb/api";

it("rejects a second SSO code redemption when another Worker updates Firestore first", async () => {
  const originalTime = "2026-12-10T00:00:00.000001Z";
  const usedAt = "2026-12-10T00:00:10.000Z";
  const document = {
    name: "projects/demo-universal-cloud-backend/databases/(default)/documents/ssoCodes/test-code",
    updateTime: originalTime,
    fields: {
      usedAt: { nullValue: null },
      expiresAt: { stringValue: "2026-12-10T00:01:00.000Z" },
    },
  };
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(document))
    .mockResolvedValueOnce(Response.json({ error: { status: "FAILED_PRECONDITION" } }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({
      ...document,
      fields: { ...document.fields, usedAt: { stringValue: usedAt } },
    }));
  const store = new FirestoreRestDataStore({
    projectId: "demo-universal-cloud-backend",
    emulatorHost: "127.0.0.1:8080",
    fetchImpl,
  });

  await expect(store.consumeSsoCode("test-code", usedAt)).resolves.toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  const [url, options] = fetchImpl.mock.calls[1];
  expect(String(url)).toMatch(/documents:commit$/);
  expect(options?.method).toBe("POST");
  expect(JSON.parse(String(options?.body)).writes).toMatchObject([
    { currentDocument: { updateTime: originalTime }, update: { name: document.name } },
  ]);
});

it("cannot restore a revoked session using a stale refresh request", async () => {
  const updateTime = "2026-12-10T00:00:00.000001Z";
  const session = {
    sessionId: "session-1", userId: "user-1", refreshTokenHash: "rotated",
    status: "ACTIVE", revokedAt: null,
  } as Parameters<FirestoreRestDataStore["saveSession"]>[0];
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      updateTime,
      fields: { status: { stringValue: "ACTIVE" }, refreshTokenHash: { stringValue: "original" } },
    }))
    .mockResolvedValueOnce(Response.json({ error: { status: "FAILED_PRECONDITION" } }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({
      updateTime: "2026-12-10T00:00:00.000002Z",
      fields: { status: { stringValue: "REVOKED" } },
    }));
  const store = new FirestoreRestDataStore({
    projectId: "demo-universal-cloud-backend", emulatorHost: "127.0.0.1:8080", fetchImpl,
  });

  await expect(store.saveSession(session, "original")).resolves.toBe(false);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  const [url, commit] = fetchImpl.mock.calls[1];
  expect(String(url)).toMatch(/documents:commit$/);
  expect(JSON.parse(String(commit?.body)).writes).toMatchObject([
    { currentDocument: { updateTime }, update: { name: expect.stringMatching(/\/sessions\/session-1$/) } },
    { update: { name: expect.stringMatching(/\/users\/user-1\/sessions\/session-1$/) } },
  ]);
});
