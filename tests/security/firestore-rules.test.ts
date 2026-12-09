import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc } from "firebase/firestore";

const hasFirestoreEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

describe.skipIf(!hasFirestoreEmulator)(
  "Firestore Security Rules — Direct Client Access Blocked (Test #28)",
  () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
      const rules = fs.readFileSync(
        path.resolve(process.cwd(), "firebase/firestore.rules"),
        "utf8"
      );
      const [host, portStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
      testEnv = await initializeTestEnvironment({
        projectId: "demo-universal-cloud-backend",
        firestore: {
          host,
          port: Number(portStr || 8080),
          rules,
        },
      });
    });

    afterAll(async () => {
      await testEnv?.cleanup();
    });

    it("denies unauthenticated direct Firestore reads and writes", async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(unauthDb, "applications/demo-english-learning")));
      await assertFails(
        setDoc(doc(unauthDb, "users/uid_admin_001/sessions/fake"), { status: "ACTIVE" })
      );
    });

    it("denies authenticated Stage-1 Firebase Auth users from bypassing two-stage API verification", async () => {
      // Even with a valid Firebase Auth UID token, direct Firestore access MUST be denied!
      const authDb = testEnv.authenticatedContext("uid_admin_001").firestore();
      await assertFails(getDoc(doc(authDb, "users/uid_admin_001")));
      await assertFails(
        getDoc(
          doc(
            authDb,
            "users/uid_admin_001/appData/demo-english-learning/collections/learning/records/rec_1"
          )
        )
      );
      await assertFails(
        setDoc(doc(authDb, "loginChallenges/chl_fake"), { status: "USED" })
      );
      await assertFails(
        setDoc(doc(authDb, "trustedDevices/dev_fake"), { status: "TRUSTED" })
      );
      expect(true).toBe(true);
    });
  }
);
