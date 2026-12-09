<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import type { SystemSettingsRecord } from "@ucb/shared-types";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const emailStatus = ref<{ provider: string; isMock: boolean }>({ provider: "unknown", isMock: true });

const form = reactive({
  defaultLocale: "zh-CN" as "zh-CN" | "ja-JP" | "en-US",
  defaultTimezone: "Asia/Tokyo",
  allowPublicRegistration: false,
  otpTtlSeconds: 300,
  otpMaxAttempts: 5,
  otpResendCooldownSeconds: 60,
  trustedDeviceTtlDays: 30,
  sessionTtlHours: 168,
  auditLogRetentionDays: 90,
  maxDailyReads: 40000,
  maxDailyWrites: 16000,
  maxDailyEmails: 80,
  maxDailyApiRequests: 80000,
});

async function loadSettings() {
  loading.value = true;
  try {
    const res = await store.apiCall<{
      settings: SystemSettingsRecord;
      emailStatus: { provider: string; isMock: boolean };
    }>("GET", "/api/v1/admin/settings");
    const s = res.settings;
    emailStatus.value = res.emailStatus;
    Object.assign(form, {
      defaultLocale: s.defaultLocale,
      defaultTimezone: s.defaultTimezone,
      allowPublicRegistration: s.allowPublicRegistration,
      otpTtlSeconds: s.otpTtlSeconds,
      otpMaxAttempts: s.otpMaxAttempts,
      otpResendCooldownSeconds: s.otpResendCooldownSeconds,
      trustedDeviceTtlDays: s.trustedDeviceTtlDays,
      sessionTtlHours: s.sessionTtlHours,
      auditLogRetentionDays: s.auditLogRetentionDays,
      maxDailyReads: s.quotaLimits.maxDailyReads,
      maxDailyWrites: s.quotaLimits.maxDailyWrites,
      maxDailyEmails: s.quotaLimits.maxDailyEmails,
      maxDailyApiRequests: s.quotaLimits.maxDailyApiRequests,
    });
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载系统设置失败");
  } finally {
    loading.value = false;
  }
}

async function saveSettings() {
  loading.value = true;
  try {
    await store.apiCall("PATCH", "/api/v1/admin/settings", {
      defaultLocale: form.defaultLocale,
      defaultTimezone: form.defaultTimezone,
      allowPublicRegistration: form.allowPublicRegistration,
      otpTtlSeconds: form.otpTtlSeconds,
      otpMaxAttempts: form.otpMaxAttempts,
      otpResendCooldownSeconds: form.otpResendCooldownSeconds,
      trustedDeviceTtlDays: form.trustedDeviceTtlDays,
      sessionTtlHours: form.sessionTtlHours,
      auditLogRetentionDays: form.auditLogRetentionDays,
      quotaLimits: {
        maxDailyReads: form.maxDailyReads,
        maxDailyWrites: form.maxDailyWrites,
        maxDailyEmails: form.maxDailyEmails,
        maxDailyApiRequests: form.maxDailyApiRequests,
      },
    });
    ElMessage.success("系统安全与配额策略已保存");
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "保存失败");
  } finally {
    loading.value = false;
  }
}

async function runCleanup() {
  const res = await store.apiCall<{
    deletedChallenges: number;
    expiredSessions: number;
    deletedLogs: number;
  }>("POST", "/api/v1/admin/maintenance/cleanup");
  ElMessage.success(
    `免费清理完成：删除过期验证码 ${res.deletedChallenges} 条，标记过期 Session ${res.expiredSessions} 个，清理旧日志 ${res.deletedLogs} 条`
  );
}

onMounted(loadSettings);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.settings }}</h2>
      <el-button type="warning" plain @click="runCleanup">立即执行免费过期数据清理</el-button>
    </div>

    <el-alert
      :type="emailStatus.isMock ? 'warning' : 'success'"
      :closable="false"
      style="margin-bottom: 16px"
      :title="`当前邮件服务提供方：${emailStatus.provider} ${emailStatus.isMock ? '（本地测试 Mock 模式，不发送真实外部邮件）' : '（已启用真实邮件发送接口）'}`"
    />

    <el-card>
      <el-form label-width="200px" style="max-width: 700px">
        <el-form-item label="默认语言">
          <el-select v-model="form.defaultLocale">
            <el-option label="简体中文" value="zh-CN" />
            <el-option label="日本語" value="ja-JP" />
            <el-option label="English" value="en-US" />
          </el-select>
        </el-form-item>
        <el-form-item label="默认时区">
          <el-input v-model="form.defaultTimezone" />
        </el-form-item>
        <el-form-item label="公开用户注册">
          <el-switch v-model="form.allowPublicRegistration" active-text="允许" inactive-text="关闭（推荐）" />
        </el-form-item>
        <el-form-item label="验证码有效期（秒）">
          <el-input-number v-model="form.otpTtlSeconds" :min="60" :max="900" />
        </el-form-item>
        <el-form-item label="验证码最大错误次数">
          <el-input-number v-model="form.otpMaxAttempts" :min="3" :max="10" />
        </el-form-item>
        <el-form-item label="验证码重发间隔（秒）">
          <el-input-number v-model="form.otpResendCooldownSeconds" :min="30" :max="300" />
        </el-form-item>
        <el-form-item label="可信设备上限（天，≤30）">
          <el-input-number v-model="form.trustedDeviceTtlDays" :min="1" :max="30" />
        </el-form-item>
        <el-form-item label="日志保留期限（天）">
          <el-input-number v-model="form.auditLogRetentionDays" :min="7" :max="365" />
        </el-form-item>
        <el-divider content-position="left">免费套餐熔断上限（触发后安全拒绝对外请求，避免产生费用）</el-divider>
        <el-form-item label="每日最大 Firestore 读取">
          <el-input-number v-model="form.maxDailyReads" :min="100" :max="50000" :step="1000" />
        </el-form-item>
        <el-form-item label="每日最大 Firestore 写入">
          <el-input-number v-model="form.maxDailyWrites" :min="100" :max="20000" :step="1000" />
        </el-form-item>
        <el-form-item label="每日最大邮件发送数">
          <el-input-number v-model="form.maxDailyEmails" :min="10" :max="500" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="saveSettings">{{ store.t.save }}</el-button>
        </el-form-item>
      </el-form>
    </el-card>
  </div>
</template>

<style scoped>
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14px;
}
.page-header h2 {
  margin: 0;
}
</style>
