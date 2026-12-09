<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import type { PaginatedResult, PublicDevice } from "@ucb/shared-types";
import { formatLocalTime } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const devices = ref<PublicDevice[]>([]);

async function loadDevices() {
  loading.value = true;
  try {
    const res = await store.apiCall<PaginatedResult<PublicDevice>>("GET", "/api/v1/admin/devices");
    devices.value = res.items;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载设备失败");
  } finally {
    loading.value = false;
  }
}

async function forceLogoutDevice(d: PublicDevice) {
  await ElMessageBox.confirm(
    `确定强制退出设备「${d.deviceName}」并撤销其 30 天信任凭证？该设备下次登录必须重新通过 Hotmail 邮箱验证码验证。`,
    "强制设备退出",
    { type: "warning" }
  );
  await store.apiCall(
    "POST",
    `/api/v1/admin/devices/${encodeURIComponent(d.userId)}/${encodeURIComponent(d.deviceId)}/revoke`
  );
  ElMessage.success("已立即撤销该设备 Session 与信任状态");
  await loadDevices();
}

async function revokeOthers() {
  await ElMessageBox.confirm("确认退出除当前设备之外的所有其他设备？", "确认");
  const res = await store.apiCall<{ revokedDevices: number; revokedSessions: number }>(
    "POST",
    "/api/v1/devices/revoke-all",
    { exceptCurrent: true }
  );
  ElMessage.success(`已撤销 ${res.revokedDevices} 台设备和 ${res.revokedSessions} 个 Session`);
  await loadDevices();
}

onMounted(loadDevices);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.devices }}</h2>
      <div>
        <el-button type="warning" plain @click="revokeOthers">退出其他全部设备</el-button>
        <el-button @click="loadDevices">{{ store.t.refresh }}</el-button>
      </div>
    </div>

    <el-alert
      type="info"
      :closable="false"
      style="margin-bottom: 12px"
      title="活跃状态基于最后活动时间推算（RECENTLY_ACTIVE 表示 15 分钟内有 API 活动），并非持久 WebSocket 在线状态；可信设备最长 30 天有效。"
    />

    <el-table :data="devices" border stripe>
      <el-table-column prop="deviceName" label="设备名称" min-width="180">
        <template #default="{ row }">
          <strong>{{ row.deviceName }}</strong>
          <el-tag v-if="row.isCurrentDevice" type="primary" size="small" style="margin-left: 6px">当前</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="browser" label="浏览器" width="130" />
      <el-table-column prop="operatingSystem" label="操作系统" width="110" />
      <el-table-column prop="lastIpAddress" label="最近 IP" width="125" />
      <el-table-column label="信任状态" width="110">
        <template #default="{ row }">
          <el-tag :type="row.status === 'TRUSTED' ? 'success' : row.status === 'REVOKED' ? 'danger' : 'info'" size="small">
            {{ row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="近期活动" width="145">
        <template #default="{ row }">
          <el-tag :type="row.activityState === 'RECENTLY_ACTIVE' ? 'success' : 'info'" size="small">
            {{ row.activityState }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="最后活动时间" width="165">
        <template #default="{ row }">{{ formatLocalTime(row.lastActiveAt, store.timezone, store.locale) }}</template>
      </el-table-column>
      <el-table-column label="可信截止时间" width="165">
        <template #default="{ row }">{{ formatLocalTime(row.trustedUntil, store.timezone, store.locale) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="115" fixed="right">
        <template #default="{ row }">
          <el-button
            size="small"
            type="danger"
            :disabled="row.status === 'REVOKED'"
            @click="forceLogoutDevice(row)"
          >
            {{ store.t.revoke }}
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
