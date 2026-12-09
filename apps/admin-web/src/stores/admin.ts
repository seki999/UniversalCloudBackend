import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { UniversalBackendSDK, SdkError } from "@ucb/sdk";
import type { ApiResponse, LocaleCode, PublicDevice, PublicSession, PublicUser } from "@ucb/shared-types";
import { applyThemeMode, getSavedThemeMode } from "@ucb/ui-components";
import { messages } from "../i18n";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8787";

export const adminSdk = new UniversalBackendSDK({
  appId: "admin-web",
  apiBaseUrl: API_BASE_URL,
  locale: "zh-CN",
});

export const useAdminStore = defineStore("admin", () => {
  const user = ref<PublicUser | null>(null);
  const session = ref<PublicSession | null>(null);
  const device = ref<PublicDevice | null>(null);
  const initialized = ref(false);
  const locale = ref<LocaleCode>("zh-CN");
  const timezone = ref<string>("Asia/Tokyo");
  const theme = ref<"light" | "dark">(getSavedThemeMode());

  const isAuthenticated = computed(() => Boolean(user.value && session.value));
  const t = computed(() => messages[locale.value]);

  function setTheme(next: "light" | "dark") {
    theme.value = next;
    applyThemeMode(next);
  }

  function toggleTheme() {
    setTheme(theme.value === "light" ? "dark" : "light");
  }

  function getAuthHeaders(): Record<string, string> {
    const raw = sessionStorage.getItem("ucb_session_admin-web");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-UCB-App-Id": "admin-web",
    };
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { accessToken?: string; csrfToken?: string };
        if (parsed.accessToken) headers["Authorization"] = `Bearer ${parsed.accessToken}`;
        if (parsed.csrfToken) headers["X-UCB-CSRF"] = parsed.csrfToken;
      } catch {
        // ignore
      }
    }
    return headers;
  }

  async function apiCall<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: getAuthHeaders(),
      credentials: "include",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => null)) as ApiResponse<T> | null;
    if (!res.ok || !json?.success) {
      const code = json?.error?.code ?? "INTERNAL_ERROR";
      if (code === "SESSION_REVOKED" || res.status === 401) {
        await clearSession();
      }
      throw new SdkError(res.status, code, json?.error?.message || `HTTP ${res.status}`, json?.error?.details);
    }
    return json.data as T;
  }

  async function init() {
    applyThemeMode(theme.value);
    adminSdk.onAuthStateChanged((snap) => {
      user.value = snap.user;
      session.value = snap.session;
      device.value = snap.device;
      if (snap.user?.timezone) timezone.value = snap.user.timezone;
    });
    adminSdk.onSessionRevoked(() => {
      user.value = null;
      session.value = null;
      device.value = null;
    });
    await adminSdk.initialize();
    initialized.value = true;
  }

  async function clearSession() {
    await adminSdk.clearAuthAndSensitiveCache();
    user.value = null;
    session.value = null;
    device.value = null;
  }

  async function logout() {
    await adminSdk.logout();
    user.value = null;
    session.value = null;
    device.value = null;
  }

  return {
    user,
    session,
    device,
    initialized,
    locale,
    timezone,
    theme,
    isAuthenticated,
    t,
    setTheme,
    toggleTheme,
    apiCall,
    init,
    logout,
    clearSession,
  };
});
