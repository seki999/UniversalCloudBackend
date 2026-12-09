import { expect, test } from "@playwright/test";

const API_BASE = "http://127.0.0.1:8787";
const ADMIN_URL = "http://127.0.0.1:5173";
const DEMO_URL = "http://127.0.0.1:5175";

async function fetchLatestMockOtp(email: string): Promise<string> {
  const res = await fetch(
    `${API_BASE}/api/v1/_dev/mock-inbox?email=${encodeURIComponent(email)}`
  );
  const json = (await res.json()) as { data?: { latest?: { code?: string } } };
  const code = json?.data?.latest?.code;
  if (!code) throw new Error("No mock OTP found in local test inbox");
  return code;
}

test.describe("UniversalCloudBackend End-to-End Browser Verification", () => {
  test("Demo Web: 2FA login, hide/restore volcano, and create generic JSON record", async ({ page }) => {
    await page.goto(DEMO_URL);

    // Stage 1: Password login
    await page.getByTestId("demo-login-id").fill("admin");
    await page.getByTestId("demo-login-password").fill("AdminPass!2026Secure");
    await page.getByTestId("demo-login-submit").click();

    // Stage 2: Enter 6-digit OTP from local mock inbox
    await expect(page.getByTestId("demo-otp-input")).toBeVisible();
    const otp = await fetchLatestMockOtp("admin-otp@hotmail.example");
    await page.getByTestId("demo-otp-input").fill(otp);
    await page.getByTestId("demo-otp-submit").click();

    // Demo 1: English learning visible with volcano
    const volcanoCard = page.getByTestId("word-card-en:word:volcano:noun:volcano");
    await expect(volcanoCard).toBeVisible();

    // Mark mastered & hide volcano -> disappears from normal view
    await page.getByTestId("btn-master-en:word:volcano:noun:volcano").click();
    await page.getByTestId("btn-hide-en:word:volcano:noun:volcano").click();
    await expect(volcanoCard).toBeHidden();

    // Switch to hidden list & restore volcano -> reappears in normal view
    await page.getByTestId("english-toggle-hidden").click();
    await expect(volcanoCard).toBeVisible();
    await page.getByTestId("btn-restore-en:word:volcano:noun:volcano").click();
    await page.getByTestId("english-toggle-hidden").click();
    await expect(volcanoCard).toBeVisible();

    // Demo 3: Create generic JSON record
    await page.getByRole("tab", { name: /Demo 3/ }).click();
    await page.getByTestId("generic-title").fill("Playwright E2E JSON Note");
    await page.getByTestId("generic-create-btn").click();
    await expect(page.getByText("Playwright E2E JSON Note")).toBeVisible();
  });

  test("Admin Web: 2FA login and verify Dashboard, Applications, and Devices pages", async ({ page }) => {
    await page.goto(ADMIN_URL);

    await page.getByTestId("admin-login-id").fill("admin");
    await page.getByTestId("admin-login-password").fill("AdminPass!2026Secure");
    await page.getByTestId("admin-login-submit").click();

    await expect(page.getByTestId("admin-otp-input")).toBeVisible();
    const otp = await fetchLatestMockOtp("admin-otp@hotmail.example");
    await page.getByTestId("admin-otp-input").fill(otp);
    await page.getByTestId("admin-otp-submit").click();

    // Dashboard loads with KPI metrics
    await expect(page.getByRole("heading", { name: "控制台总览" })).toBeVisible();
    await expect(page.getByText("免费额度安全监控")).toBeVisible();

    // Navigate to Applications page
    await page.getByRole("menuitem", { name: "应用管理" }).click();
    await expect(page.getByText("demo-english-learning")).toBeVisible();
    await expect(page.getByText("demo-cloud-learning")).toBeVisible();

    // Navigate to Devices page
    await page.getByRole("menuitem", { name: "设备管理" }).click();
    await expect(page.getByRole("heading", { name: "设备管理" })).toBeVisible();
  });
});
