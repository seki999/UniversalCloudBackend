<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { UniversalBackendSDK, SdkError } from "@ucb/sdk";
import type { LocaleCode, PublicUser } from "@ucb/shared-types";
import { applyThemeMode, getSavedThemeMode } from "@ucb/ui-components";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8787";
const ADMIN_URL = import.meta.env.VITE_ADMIN_WEB_URL || "http://127.0.0.1:5173";
const DEMO_URL = import.meta.env.VITE_DEMO_WEB_URL || "http://127.0.0.1:5175";

const params = new URLSearchParams(window.location.search);
const ssoAppId = params.get("appId") || "";
const ssoRedirectUri = params.get("redirectUri") || "";
const ssoState = params.get("state") || "";
const ssoCodeChallenge = params.get("codeChallenge") || "";
const isSsoMode = Boolean(ssoAppId && ssoRedirectUri && ssoState && ssoCodeChallenge);

const sdk = new UniversalBackendSDK({
  appId: isSsoMode ? "auth-web" : "auth-web",
  apiBaseUrl: API_BASE,
});

const locale = ref<LocaleCode>("zh-CN");
const theme = ref<"light" | "dark">(getSavedThemeMode());
const step = ref<"LOGIN" | "OTP" | "AUTHENTICATED" | "FORGOT">("LOGIN");
const loading = ref(false);
const errorMsg = ref("");
const currentUser = ref<PublicUser | null>(null);

const loginForm = reactive({
  identifier: "",
  password: "",
  deviceName: "",
});

const otpState = reactive({
  challengeId: "",
  maskedEmail: "",
  code: "",
  trustDevice: true,
  cooldown: 0,
  isMockDelivery: false,
});

const forgotIdentifier = ref("");
let cooldownTimer: ReturnType<typeof setInterval> | null = null;

const i18n = {
  "zh-CN": {
    title: "UniversalCloudBackend 统一登录中心",
    subtitle: "一账号多应用 · 两阶段邮箱安全验证 · 30天可信设备",
    userId: "用户 ID 或邮箱",
    password: "密码",
    loginBtn: "下一步：密码验证",
    otpTitle: "第二阶段：邮箱安全验证码",
    otpDesc: "验证码将发送至您预先绑定的安全邮箱：",
    sendOtp: "发送 6 位验证码",
    resendOtp: "重新发送",
    verifyBtn: "完成安全登录",
    trustLabel: "信任此浏览器实例 30 天（到期后需重新验证）",
    forgotLink: "忘记密码？",
    backLogin: "返回登录",
    ssoNotice: "您正在通过 PKCE 安全协议授权登录应用：",
    loggedInTitle: "已完成两阶段安全认证",
    gotoAdmin: "打开管理后台",
    gotoDemo: "打开演示网站",
    logout: "安全退出",
  },
  "ja-JP": {
    title: "UniversalCloudBackend 統合ログインセンター",
    subtitle: "マルチアプリ統一認証 · 2段階メール認証 · 30日間信頼デバイス",
    userId: "ユーザーIDまたはメール",
    password: "パスワード",
    loginBtn: "次へ：パスワード認証",
    otpTitle: "第2段階：メール認証コード",
    otpDesc: "事前登録済みメールアドレスに6桁コードを送信します：",
    sendOtp: "認証コードを送信",
    resendOtp: "再送信",
    verifyBtn: "ログインを完了",
    trustLabel: "このブラウザを30日間信頼する（期限切れ後は再認証）",
    forgotLink: "パスワードをお忘れですか？",
    backLogin: "ログインへ戻る",
    ssoNotice: "PKCE保護SSOで以下のアプリへサインインします：",
    loggedInTitle: "2段階認証が完了しました",
    gotoAdmin: "管理画面を開く",
    gotoDemo: "デモサイトを開く",
    logout: "ログアウト",
  },
  "en-US": {
    title: "UniversalCloudBackend Unified Login",
    subtitle: "One Account, Multi-App · 2-Stage Email OTP · 30-Day Trusted Devices",
    userId: "User ID or Email",
    password: "Password",
    loginBtn: "Next: Verify Password",
    otpTitle: "Stage 2: Email Verification Code",
    otpDesc: "A 6-digit code will be sent to your pre-bound verified email:",
    sendOtp: "Send 6-Digit Code",
    resendOtp: "Resend Code",
    verifyBtn: "Complete Sign In",
    trustLabel: "Trust this browser instance for 30 days (re-verify after expiry)",
    forgotLink: "Forgot password?",
    backLogin: "Back to Sign In",
    ssoNotice: "Authorizing PKCE SSO sign-in for application:",
    loggedInTitle: "Two-Stage Authentication Verified",
    gotoAdmin: "Open Admin Console",
    gotoDemo: "Open Demo Portal",
    logout: "Sign Out",
  },
};

const t = computed(() => i18n[locale.value]);

function toggleTheme() {
  theme.value = theme.value === "light" ? "dark" : "light";
  applyThemeMode(theme.value);
}

function startCooldown(sec = 60) {
  otpState.cooldown = sec;
  if (cooldownTimer) clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    otpState.cooldown = Math.max(0, otpState.cooldown - 1);
    if (otpState.cooldown === 0 && cooldownTimer) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
  }, 1000);
}

async function completeSsoRedirectIfNeeded() {
  if (!isSsoMode) return;
  const sessionToken = sessionStorage.getItem("ucb_session_auth-web");
  const accessToken = sessionToken ? JSON.parse(sessionToken).accessToken : "";
  const res = await fetch(`${API_BASE}/api/v1/auth/sso/authorize`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    credentials: "include",
    body: JSON.stringify({
      appId: ssoAppId,
      redirectUri: ssoRedirectUri,
      state: ssoState,
      codeChallenge: ssoCodeChallenge,
      codeChallengeMethod: "S256",
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    errorMsg.value = json?.error?.message || "SSO authorization rejected";
    return;
  }
  window.location.assign(json.data.redirectUrl);
}

async function handleStage1Login() {
  errorMsg.value = "";
  loading.value = true;
  try {
    const res = await sdk.login({
      identifier: loginForm.identifier,
      password: loginForm.password,
      deviceName: loginForm.deviceName || undefined,
    });
    if (res.status === "AUTHENTICATED" && res.user) {
      currentUser.value = res.user;
      step.value = "AUTHENTICATED";
      ElMessage.success("可信设备验证通过，登录成功");
      await completeSsoRedirectIfNeeded();
    } else if (res.status === "OTP_REQUIRED" && res.challengeId) {
      otpState.challengeId = res.challengeId;
      otpState.maskedEmail = res.maskedEmail || "";
      otpState.code = "";
      step.value = "OTP";
      await handleSendOtp();
    }
  } catch (err) {
    errorMsg.value = err instanceof SdkError ? err.message : "登录失败";
  } finally {
    loading.value = false;
  }
}

async function handleSendOtp() {
  if (!otpState.challengeId) return;
  errorMsg.value = "";
  loading.value = true;
  try {
    const res = await sdk.sendVerificationCode(otpState.challengeId);
    otpState.isMockDelivery = res.isMockDelivery;
    startCooldown(60);
    ElMessage.success(
      res.isMockDelivery
        ? `本地测试模式：验证码已写入本地 Mock 收件箱 (${res.maskedEmail})`
        : `验证码已发送至 ${res.maskedEmail}`
    );
  } catch (err) {
    errorMsg.value = err instanceof SdkError ? err.message : "发送验证码失败";
  } finally {
    loading.value = false;
  }
}

async function handleVerifyOtp() {
  errorMsg.value = "";
  loading.value = true;
  try {
    const snap = await sdk.verifyEmailCode({
      challengeId: otpState.challengeId,
      code: otpState.code.trim(),
      trustDevice: otpState.trustDevice,
      deviceName: loginForm.deviceName || undefined,
    });
    currentUser.value = snap.user;
    step.value = "AUTHENTICATED";
    ElMessage.success("二阶段验证通过！");
    await completeSsoRedirectIfNeeded();
  } catch (err) {
    errorMsg.value = err instanceof SdkError ? err.message : "验证码校验失败";
  } finally {
    loading.value = false;
  }
}

async function handleForgotPassword() {
  errorMsg.value = "";
  loading.value = true;
  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: forgotIdentifier.value }),
    });
    const json = await res.json();
    if (res.ok && json.success) {
      ElMessage.success(json.data.message);
      step.value = "LOGIN";
    } else {
      errorMsg.value = json?.error?.message || "请求失败";
    }
  } finally {
    loading.value = false;
  }
}

async function handleLogout() {
  await sdk.logout();
  currentUser.value = null;
  step.value = "LOGIN";
  ElMessage.info("已安全退出当前 Session");
}

onMounted(async () => {
  applyThemeMode(theme.value);
  const snap = await sdk.initialize();
  if (snap.authenticated && snap.user) {
    currentUser.value = snap.user;
    step.value = "AUTHENTICATED";
    if (isSsoMode) {
      await completeSsoRedirectIfNeeded();
    }
  }
});

onUnmounted(() => {
  if (cooldownTimer) clearInterval(cooldownTimer);
});
</script>

<template>
  <div class="auth-shell">
    <div class="top-bar">
      <div class="brand">UniversalCloudBackend</div>
      <div class="controls">
        <el-select v-model="locale" size="small" style="width: 112px">
          <el-option label="简体中文" value="zh-CN" />
          <el-option label="日本語" value="ja-JP" />
          <el-option label="English" value="en-US" />
        </el-select>
        <el-button size="small" @click="toggleTheme">
          {{ theme === "light" ? "深色" : "浅色" }}
        </el-button>
      </div>
    </div>

    <div class="auth-card-wrap">
      <el-card class="auth-card" shadow="always">
        <div class="header-block">
          <h1>{{ t.title }}</h1>
          <p class="subtitle">{{ t.subtitle }}</p>
        </div>

        <el-alert
          v-if="isSsoMode"
          type="info"
          :closable="false"
          style="margin-bottom: 16px"
          :title="`${t.ssoNotice} ${ssoAppId}`"
        />

        <el-alert
          v-if="errorMsg"
          type="error"
          :title="errorMsg"
          show-icon
          closable
          style="margin-bottom: 16px"
          @close="errorMsg = ''"
        />

        <!-- Stage 1: Password -->
        <el-form v-if="step === 'LOGIN'" label-position="top" @submit.prevent="handleStage1Login">
          <el-form-item :label="t.userId">
            <el-input
              v-model="loginForm.identifier"
              data-testid="auth-identifier"
              placeholder="admin"
              autocomplete="username"
            />
          </el-form-item>
          <el-form-item :label="t.password">
            <el-input
              v-model="loginForm.password"
              data-testid="auth-password"
              type="password"
              show-password
              autocomplete="current-password"
            />
          </el-form-item>
          <el-form-item label="设备备注名称（可选）">
            <el-input v-model="loginForm.deviceName" placeholder="例如：家里的 Windows Chrome" />
          </el-form-item>
          <el-button
            type="primary"
            native-type="submit"
            :loading="loading"
            data-testid="auth-stage1-submit"
            style="width: 100%"
          >
            {{ t.loginBtn }}
          </el-button>
          <div class="footer-links">
            <el-link type="primary" @click="step = 'FORGOT'">{{ t.forgotLink }}</el-link>
          </div>
        </el-form>

        <!-- Stage 2: Email OTP -->
        <el-form v-else-if="step === 'OTP'" label-position="top" @submit.prevent="handleVerifyOtp">
          <el-alert
            type="warning"
            :closable="false"
            style="margin-bottom: 16px"
            :title="t.otpTitle"
            :description="`${t.otpDesc} ${otpState.maskedEmail}`"
          />
          <el-form-item label="6 位数字验证码">
            <div style="display: flex; gap: 8px; width: 100%">
              <el-input
                v-model="otpState.code"
                data-testid="auth-otp-input"
                maxlength="6"
                placeholder="000000"
              />
              <el-button
                :disabled="otpState.cooldown > 0 || loading"
                data-testid="auth-resend-otp"
                @click="handleSendOtp"
              >
                {{ otpState.cooldown > 0 ? `${otpState.cooldown}s` : t.resendOtp }}
              </el-button>
            </div>
          </el-form-item>
          <el-form-item>
            <el-checkbox v-model="otpState.trustDevice" data-testid="auth-trust-device">
              {{ t.trustLabel }}
            </el-checkbox>
          </el-form-item>
          <el-button
            type="primary"
            native-type="submit"
            :loading="loading"
            data-testid="auth-otp-submit"
            style="width: 100%"
          >
            {{ t.verifyBtn }}
          </el-button>
          <div class="footer-links">
            <el-link @click="step = 'LOGIN'">{{ t.backLogin }}</el-link>
          </div>
        </el-form>

        <!-- Forgot Password -->
        <el-form v-else-if="step === 'FORGOT'" label-position="top" @submit.prevent="handleForgotPassword">
          <el-form-item :label="t.userId">
            <el-input v-model="forgotIdentifier" placeholder="admin 或注册邮箱" />
          </el-form-item>
          <el-button type="primary" native-type="submit" :loading="loading" style="width: 100%">
            发送重置请求
          </el-button>
          <div class="footer-links">
            <el-link @click="step = 'LOGIN'">{{ t.backLogin }}</el-link>
          </div>
        </el-form>

        <!-- Authenticated -->
        <div v-else class="authenticated-box">
          <el-result icon="success" :title="t.loggedInTitle" :sub-title="currentUser?.displayName">
            <template #extra>
              <div style="display: flex; flex-wrap: wrap; gap: 10px; justify-content: center">
                <el-button type="primary" tag="a" :href="ADMIN_URL">{{ t.gotoAdmin }}</el-button>
                <el-button type="success" tag="a" :href="DEMO_URL">{{ t.gotoDemo }}</el-button>
                <el-button type="danger" plain @click="handleLogout">{{ t.logout }}</el-button>
              </div>
            </template>
          </el-result>
        </div>
      </el-card>
    </div>
  </div>
</template>

<style scoped>
.auth-shell {
  min-height: 100vh;
  background: linear-gradient(135deg, var(--el-bg-color-page), var(--el-fill-color-light));
  display: flex;
  flex-direction: column;
}
.top-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 24px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}
.brand {
  font-weight: 700;
  font-size: 16px;
  color: var(--el-color-primary);
}
.controls {
  display: flex;
  gap: 10px;
  align-items: center;
}
.auth-card-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.auth-card {
  width: 100%;
  max-width: 460px;
  border-radius: 14px;
}
.header-block {
  text-align: center;
  margin-bottom: 20px;
}
.header-block h1 {
  margin: 0 0 6px;
  font-size: 20px;
}
.subtitle {
  margin: 0;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.footer-links {
  margin-top: 14px;
  text-align: center;
}
</style>
