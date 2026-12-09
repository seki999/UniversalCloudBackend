<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import type { AuditLogRecord, PaginatedResult } from "@ucb/shared-types";
import { formatLocalTime } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const logs = ref<AuditLogRecord[]>([]);
const filter = reactive({ severity: "", eventType: "" });

async function loadLogs() {
  loading.value = true;
  try {
    const qs = new URLSearchParams({ limit: "100" });
    if (filter.severity) qs.set("severity", filter.severity);
    if (filter.eventType) qs.set("eventType", filter.eventType);
    const res = await store.apiCall<PaginatedResult<AuditLogRecord>>(
      "GET",
      `/api/v1/admin/audit-logs?${qs.toString()}`
    );
    logs.value = res.items;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载审计日志失败");
  } finally {
    loading.value = false;
  }
}

onMounted(loadLogs);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.auditLogs }}</h2>
      <el-button @click="loadLogs">{{ store.t.refresh }}</el-button>
    </div>

    <el-form inline style="margin-bottom: 12px">
      <el-form-item label="级别">
        <el-select v-model="filter.severity" clearable placeholder="全部" style="width: 130px">
          <el-option label="INFO" value="INFO" />
          <el-option label="WARN" value="WARN" />
          <el-option label="SECURITY" value="SECURITY" />
          <el-option label="ERROR" value="ERROR" />
        </el-select>
      </el-form-item>
      <el-form-item label="事件类型">
        <el-input v-model="filter.eventType" clearable placeholder="如 OTP_VERIFIED / DEVICE_REVOKED" style="width: 220px" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" @click="loadLogs">查询</el-button>
      </el-form-item>
    </el-form>

    <el-table :data="logs" border stripe>
      <el-table-column label="时间 (Asia/Tokyo)" width="165">
        <template #default="{ row }">{{ formatLocalTime(row.createdAt, store.timezone, store.locale) }}</template>
      </el-table-column>
      <el-table-column prop="eventType" label="事件类型" width="210" />
      <el-table-column prop="severity" label="级别" width="100">
        <template #default="{ row }">
          <el-tag :type="row.severity === 'SECURITY' || row.severity === 'ERROR' ? 'danger' : row.severity === 'WARN' ? 'warning' : 'info'" size="small">
            {{ row.severity }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="appId" label="应用" width="160" />
      <el-table-column prop="ipAddress" label="IP" width="120" />
      <el-table-column prop="message" label="详情（敏感字段已脱敏）" min-width="260" />
    </el-table>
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
