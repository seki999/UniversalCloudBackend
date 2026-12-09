<script setup lang="ts">
import { onUnmounted, reactive, ref } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { SdkError } from "@ucb/sdk";
import { adminSdk, useAdminStore } from "../stores/admin";

const router = useRouter();
const store = useAdminStore();
const step = ref<"PASSWORD" | "OTP">("PASSWORD");
const loading = ref(false);
const errorText = ref("");

const form = reactive({
  identifier: "",
  password: "",
  deviceName: "",
});

const otp = reactive({
  challengeId: "",
  maskedEmail: "",
  code: "",
  trustDevice: true,
  cooldown: 0,
});

let timer: ReturnType<typeof setInterval> | null = null;
function startCooldown(sec = 60) {
  otp.cooldown = sec;
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    otp.cooldown = Math.max(0, otp.cooldown - 1);
    if (otp.cooldown === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  }, 1000);
}

async function submitPassword() {
  errorText.value = "";
  loading.value = true;
  try {
    const res = await adminSdk.login({
      identifier: form.identifier.trim(),
      password: form.password,
      deviceName: form.deviceName || undefined,
    });
    if (res.status === "AUTHENTICATED") {
      ElMessage.success("可信设备登录成功");
      await router.push("/dashboard");
    } else if (res.challengeId) {
      otp.challengeId = res.challengeId;
      otp.maskedEmail = res.maskedEmail || "";
      otp.code = "";
      step.value = "OTP";
      await sendOtp();
    }
  } catch (err) {
    errorText.value = err instanceof SdkError ? err.message : "登录失败";
  } finally {
    loading.value = false;
  }
}

async function sendOtp() {
  if (!otp.challengeId) return;
  errorText.value = "";
  loading.value = true;
  try {
    const res = await adminSdk.sendVerificationCode(otp.challengeId);
    startCooldown(60);
    ElMessage.success(
      res.isMockDelivery
        ? `本地测试环境：验证码已发送至本地 Mock 收件箱 (${res.maskedEmail})`
        : `6 位验证码已发送至 ${res.maskedEmail}`
    );
  } catch (err) {
    errorText.value = err instanceof SdkError ? err.message : "发送验证码失败";
  } finally {
    loading.value = false;
  }
}

async function submitOtp() {
  errorText.value = "";
  loading.value = true;
  try {
    await adminSdk.verifyEmailCode({
      challengeId: otp.challengeId,
      code: otp.code.trim(),
      trustDevice: otp.trustDevice,
      deviceName: form.deviceName || undefined,
    });
    ElMessage.success("管理员二阶段验证成功");
    await router.push("/dashboard");
  } catch (err) {
    errorText.value = err instanceof SdkError ? err.message : "验证码错误";
  } finally {
    loading.value = false;
  }
}

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div class="login-page">
    <el-card class="login-card" shadow="always">
      <div class="login-header">
        <h2>{{ store.t.brand }}</h2>
        <p>{{ store.t.loginTitle }}</p>
      </div>

      <el-alert
        v-if="errorText"
        type="error"
        :title="errorText"
        show-icon
        style="margin-bottom: 16px"
      />

      <el-form v-if="step === 'PASSWORD'" label-position="top" @submit.prevent="submitPassword">
        <el-form-item label="管理员 ID / 邮箱">
          <el-input v-model="form.identifier" data-testid="admin-login-id" placeholder="admin" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input
            v-model="form.password"
            data-testid="admin-login-password"
            type="password"
            show-password
          />
        </el-form-item>
        <el-form-item label="设备名称（可选）">
          <el-input v-model="form.deviceName" placeholder="例如：Work Laptop Chrome" />
        </el-form-item>
        <el-button
          type="primary"
          native-type="submit"
          :loading="loading"
          data-testid="admin-login-submit"
          style="width: 100%"
        >
          {{ store.t.loginBtn }}
        </el-button>
      </el-form>

      <el-form v-else label-position="top" @submit.prevent="submitOtp">
        <el-alert
          type="warning"
          :closable="false"
          style="margin-bottom: 16px"
          title="第二阶段：Hotmail 邮箱安全验证"
          :description="`验证码已发送至预绑定邮箱 ${otp.maskedEmail}，5分钟内有效。`"
        />
        <el-form-item label="6 位数字验证码">
          <div style="display: flex; gap: 8px; width: 100%">
            <el-input v-model="otp.code" data-testid="admin-otp-input" maxlength="6" placeholder="000000" />
            <el-button :disabled="otp.cooldown > 0 || loading" @click="sendOtp">
              {{ otp.cooldown > 0 ? `${otp.cooldown}s` : "重发" }}
            </el-button>
          </div>
        </el-form-item>
        <el-form-item>
          <el-checkbox v-model="otp.trustDevice">信任此浏览器 30 天</el-checkbox>
        </el-form-item>
        <el-button
          type="primary"
          native-type="submit"
          :loading="loading"
          data-testid="admin-otp-submit"
          style="width: 100%"
        >
          {{ store.t.verifyBtn }}
        </el-button>
      </el-form>
    </el-card>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: linear-gradient(135deg, var(--el-bg-color-page), var(--el-fill-color));
}
.login-card {
  width: 100%;
  max-width: 430px;
  border-radius: 14px;
}
.login-header {
  text-align: center;
  margin-bottom: 18px;
}
.login-header h2 {
  margin: 0 0 6px;
  color: var(--el-color-primary);
}
.login-header p {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
</style>
