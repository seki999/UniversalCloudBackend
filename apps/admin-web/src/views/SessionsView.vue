<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import type { PaginatedResult, PublicSession } from "@ucb/shared-types";
import { formatLocalTime } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const sessions = ref<PublicSession[]>([]);

async function loadSessions() {
  loading.value = true;
  try {
    const res = await store.apiCall<PaginatedResult<PublicSession>>("GET", "/api/v1/admin/sessions");
    sessions.value = res.items;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载 Session 失败");
  } finally {
    loading.value = false;
  }
}

async function revokeSession(s: PublicSession) {
  await ElMessageBox.confirm(`确认立即撤销 Session ${s.sessionId}？`, "撤销 Session", {
    type: "warning",
  });
  await store.apiCall("POST", `/api/v1/admin/sessions/${encodeURIComponent(s.sessionId)}/revoke`);
  ElMessage.success("Session 已立即撤销");
  await loadSessions();
}

onMounted(loadSessions);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.sessions }}</h2>
      <el-button @click="loadSessions">{{ store.t.refresh }}</el-button>
    </div>

    <el-table :data="sessions" border stripe>
      <el-table-column prop="sessionId" label="Session ID" min-width="200">
        <template #default="{ row }">
          <code>{{ row.sessionId }}</code>
          <el-tag v-if="row.isCurrentSession" type="primary" size="small" style="margin-left: 6px">当前</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="appId" label="应用" width="160" />
      <el-table-column prop="deviceId" label="设备 ID" width="175" />
      <el-table-column prop="authenticationLevel" label="认证级别" width="140" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'danger'" size="small">{{ row.status }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="创建时间" width="165">
        <template #default="{ row }">{{ formatLocalTime(row.createdAt, store.timezone, store.locale) }}</template>
      </el-table-column>
      <el-table-column label="过期时间" width="165">
        <template #default="{ row }">{{ formatLocalTime(row.expiresAt, store.timezone, store.locale) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="100" fixed="right">
        <template #default="{ row }">
          <el-button size="small" type="danger" :disabled="row.status !== 'ACTIVE'" @click="revokeSession(row)">
            撤销
          </el-button>
        </template>
      </el-table-column>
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
