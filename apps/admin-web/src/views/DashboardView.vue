<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import type { AdminStatistics } from "@ucb/shared-types";
import { formatLocalTime } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const stats = ref<AdminStatistics | null>(null);

async function loadStats() {
  loading.value = true;
  try {
    stats.value = await store.apiCall<AdminStatistics>("GET", "/api/v1/admin/statistics");
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载统计失败");
  } finally {
    loading.value = false;
  }
}

function pct(used: number, max: number): number {
  if (!max) return 0;
  return Math.min(100, Math.round((used / max) * 100));
}

onMounted(loadStats);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.dashboard }}</h2>
      <el-button @click="loadStats">{{ store.t.refresh }}</el-button>
    </div>

    <el-row v-if="stats" :gutter="16" style="margin-bottom: 16px">
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="应用总数" :value="stats.totalApps" /></el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="用户数量" :value="stats.totalUsers" /></el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="近期活跃设备" :value="stats.recentlyActiveDevices" /></el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="有效 Session" :value="stats.activeSessions" /></el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="数据记录总数" :value="stats.totalRecords" /></el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="已掌握内容" :value="stats.masteredCount" /></el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="已隐藏内容" :value="stats.hiddenCount" /></el-card>
      </el-col>
      <el-col :xs="12" :sm="8" :md="6" :lg="3">
        <el-card shadow="hover"><el-statistic title="今日登录次数" :value="stats.todayLoginCount" /></el-card>
      </el-col>
    </el-row>

    <el-row v-if="stats" :gutter="16">
      <el-col :xs="24" :lg="14" style="margin-bottom: 16px">
        <el-card header="各应用学习进度">
          <el-table :data="stats.appProgressSummary" size="small" stripe>
            <el-table-column prop="appName" label="应用名称" min-width="160" />
            <el-table-column prop="total" label="总记录" width="75" />
            <el-table-column prop="mastered" label="已掌握" width="75" />
            <el-table-column prop="learning" label="学习中" width="75" />
            <el-table-column prop="hidden" label="已隐藏" width="75" />
            <el-table-column label="最近访问" min-width="150">
              <template #default="{ row }">
                {{ formatLocalTime(row.lastAccessAt, store.timezone, store.locale) }}
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-col>

      <el-col :xs="24" :lg="10" style="margin-bottom: 16px">
        <el-card header="免费额度安全监控（应用侧估算值）">
          <el-alert
            type="info"
            :closable="false"
            style="margin-bottom: 12px"
            :title="stats.quotaUsage.note"
          />
          <div class="quota-row">
            <span>Firestore 读取（估算）：{{ stats.quotaUsage.estimatedReads }} / {{ stats.quotaUsage.limits.maxDailyReads }}</span>
            <el-progress :percentage="pct(stats.quotaUsage.estimatedReads, stats.quotaUsage.limits.maxDailyReads)" />
          </div>
          <div class="quota-row">
            <span>Firestore 写入（估算）：{{ stats.quotaUsage.estimatedWrites }} / {{ stats.quotaUsage.limits.maxDailyWrites }}</span>
            <el-progress :percentage="pct(stats.quotaUsage.estimatedWrites, stats.quotaUsage.limits.maxDailyWrites)" status="warning" />
          </div>
          <div class="quota-row">
            <span>邮件发送（估算）：{{ stats.quotaUsage.estimatedEmails }} / {{ stats.quotaUsage.limits.maxDailyEmails }}</span>
            <el-progress :percentage="pct(stats.quotaUsage.estimatedEmails, stats.quotaUsage.limits.maxDailyEmails)" status="success" />
          </div>
          <div class="quota-row">
            <span>API 请求（估算）：{{ stats.quotaUsage.estimatedApiRequests }} / {{ stats.quotaUsage.limits.maxDailyApiRequests }}</span>
            <el-progress :percentage="pct(stats.quotaUsage.estimatedApiRequests, stats.quotaUsage.limits.maxDailyApiRequests)" />
          </div>
        </el-card>
      </el-col>
    </el-row>

    <el-card v-if="stats" header="最近安全事件">
      <el-table :data="stats.recentSecurityEvents" size="small" stripe>
        <el-table-column label="时间 (Asia/Tokyo)" width="170">
          <template #default="{ row }">
            {{ formatLocalTime(row.createdAt, store.timezone, store.locale) }}
          </template>
        </el-table-column>
        <el-table-column prop="eventType" label="事件类型" width="200" />
        <el-table-column prop="severity" label="级别" width="100">
          <template #default="{ row }">
            <el-tag :type="row.severity === 'SECURITY' ? 'danger' : 'warning'" size="small">
              {{ row.severity }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="message" label="说明" min-width="240" />
        <el-table-column prop="ipAddress" label="IP" width="130" />
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.page-header h2 {
  margin: 0;
}
.quota-row {
  margin-bottom: 12px;
  font-size: 13px;
}
</style>
