<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import type { ApplicationRecord, ApplicationStatus } from "@ucb/shared-types";
import { formatLocalTime } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

type EnrichedApp = ApplicationRecord & {
  stats?: { recordCount: number; userCount: number; masteredCount: number; hiddenCount: number };
};

const store = useAdminStore();
const loading = ref(false);
const apps = ref<EnrichedApp[]>([]);
const dialogVisible = ref(false);
const snippetDialogVisible = ref(false);
const snippetCode = ref("");
const editingId = ref<string | null>(null);

const form = reactive({
  appId: "",
  appName: "",
  description: "",
  category: "learning",
  repositoryUrl: "",
  websiteUrl: "",
  allowedOriginsText: "http://localhost:5175",
  redirectUrisText: "http://localhost:5175/callback",
  status: "ACTIVE" as ApplicationStatus,
  themeColor: "#2563EB",
});

async function loadApps() {
  loading.value = true;
  try {
    const res = await store.apiCall<{ items: EnrichedApp[] }>("GET", "/api/v1/apps");
    apps.value = res.items;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载应用失败");
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, {
    appId: "",
    appName: "",
    description: "",
    category: "learning",
    repositoryUrl: "",
    websiteUrl: "",
    allowedOriginsText: "https://your-username.github.io",
    redirectUrisText: "https://your-username.github.io/your-app/callback",
    status: "ACTIVE",
    themeColor: "#2563EB",
  });
  dialogVisible.value = true;
}

function openEdit(app: EnrichedApp) {
  editingId.value = app.appId;
  Object.assign(form, {
    appId: app.appId,
    appName: app.appName,
    description: app.description,
    category: app.category,
    repositoryUrl: app.repositoryUrl,
    websiteUrl: app.websiteUrl,
    allowedOriginsText: app.allowedOrigins.join("\n"),
    redirectUrisText: app.redirectUris.join("\n"),
    status: app.status,
    themeColor: app.themeColor,
  });
  dialogVisible.value = true;
}

async function saveApp() {
  const allowedOrigins = form.allowedOriginsText
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const redirectUris = form.redirectUrisText
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    if (editingId.value) {
      await store.apiCall("PATCH", `/api/v1/apps/${encodeURIComponent(editingId.value)}`, {
        appName: form.appName,
        description: form.description,
        category: form.category,
        repositoryUrl: form.repositoryUrl,
        websiteUrl: form.websiteUrl,
        allowedOrigins,
        redirectUris,
        status: form.status,
        themeColor: form.themeColor,
      });
      ElMessage.success("应用更新成功");
    } else {
      await store.apiCall("POST", "/api/v1/apps", {
        appId: form.appId.trim(),
        appName: form.appName,
        description: form.description,
        category: form.category,
        repositoryUrl: form.repositoryUrl,
        websiteUrl: form.websiteUrl,
        allowedOrigins,
        redirectUris,
        status: form.status,
        themeColor: form.themeColor,
      });
      ElMessage.success("应用创建成功");
    }
    dialogVisible.value = false;
    await loadApps();
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "保存失败");
  }
}

async function toggleStatus(app: EnrichedApp) {
  const nextStatus: ApplicationStatus = app.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
  try {
    await store.apiCall("PATCH", `/api/v1/apps/${encodeURIComponent(app.appId)}`, {
      status: nextStatus,
    });
    ElMessage.success(`应用 ${app.appId} 状态已切换为 ${nextStatus}`);
    await loadApps();
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "切换状态失败");
  }
}

async function showSnippet(appId: string) {
  try {
    const res = await store.apiCall<{ sdkSnippet: string }>(
      "GET",
      `/api/v1/apps/${encodeURIComponent(appId)}`
    );
    snippetCode.value = res.sdkSnippet;
    snippetDialogVisible.value = true;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "获取 SDK 接入代码失败");
  }
}

async function exportAppData(appId: string) {
  try {
    const res = await store.apiCall<{ filename: string; backup: unknown }>(
      "POST",
      "/api/v1/admin/export",
      { format: "json", scope: "APP", appId }
    );
    const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    a.click();
    URL.revokeObjectURL(url);
    ElMessage.success(`已导出应用 ${appId} 数据`);
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "导出失败");
  }
}

async function archiveApp(appId: string) {
  await ElMessageBox.confirm(`确认归档应用 ${appId}？归档后服务端将拒绝该应用的受保护请求。`, "确认操作");
  await store.apiCall("DELETE", `/api/v1/apps/${encodeURIComponent(appId)}`);
  ElMessage.success("已归档");
  await loadApps();
}

onMounted(loadApps);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.apps }}</h2>
      <div>
        <el-button type="primary" data-testid="btn-create-app" @click="openCreate">{{ store.t.create }}</el-button>
        <el-button @click="loadApps">{{ store.t.refresh }}</el-button>
      </div>
    </div>

    <el-table :data="apps" border stripe>
      <el-table-column prop="appId" label="App ID" width="190" />
      <el-table-column prop="appName" label="应用名称" min-width="190" />
      <el-table-column prop="category" label="分类" width="100" />
      <el-table-column label="状态" width="110">
        <template #default="{ row }">
          <el-tag :type="row.status === 'ACTIVE' ? 'success' : row.status === 'DISABLED' ? 'danger' : 'warning'" size="small">
            {{ row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="记录数" width="85">
        <template #default="{ row }">{{ row.stats?.recordCount ?? 0 }}</template>
      </el-table-column>
      <el-table-column label="用户数" width="85">
        <template #default="{ row }">{{ row.stats?.userCount ?? 0 }}</template>
      </el-table-column>
      <el-table-column label="最近访问" width="165">
        <template #default="{ row }">
          {{ formatLocalTime(row.lastAccessAt, store.timezone, store.locale) }}
        </template>
      </el-table-column>
      <el-table-column label="操作" width="320" fixed="right">
        <template #default="{ row }">
          <el-button size="small" @click="openEdit(row)">编辑</el-button>
          <el-button size="small" :type="row.status === 'ACTIVE' ? 'warning' : 'success'" @click="toggleStatus(row)">
            {{ row.status === "ACTIVE" ? "禁用" : "启用" }}
          </el-button>
          <el-button size="small" type="primary" plain @click="showSnippet(row.appId)">SDK</el-button>
          <el-button size="small" @click="exportAppData(row.appId)">导出</el-button>
          <el-button size="small" type="danger" plain @click="archiveApp(row.appId)">归档</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dialogVisible" :title="editingId ? '编辑应用' : '注册新应用'" width="560px">
      <el-form label-position="top">
        <el-form-item label="App ID（小写字母、数字、连字符）">
          <el-input v-model="form.appId" :disabled="Boolean(editingId)" placeholder="aws-learning" />
        </el-form-item>
        <el-form-item label="应用名称">
          <el-input v-model="form.appName" placeholder="AWS 云计算学习网站" />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="form.description" type="textarea" :rows="2" />
        </el-form-item>
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="分类"><el-input v-model="form.category" /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="状态">
              <el-select v-model="form.status" style="width: 100%">
                <el-option label="ACTIVE" value="ACTIVE" />
                <el-option label="DISABLED" value="DISABLED" />
                <el-option label="MAINTENANCE" value="MAINTENANCE" />
                <el-option label="ARCHIVED" value="ARCHIVED" />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="允许的 Origin（每行一个）">
          <el-input v-model="form.allowedOriginsText" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item label="SSO Redirect URI 白名单（每行一个，防止开放重定向）">
          <el-input v-model="form.redirectUrisText" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item label="GitHub Repository URL">
          <el-input v-model="form.repositoryUrl" />
        </el-form-item>
        <el-form-item label="Website URL">
          <el-input v-model="form.websiteUrl" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">{{ store.t.cancel }}</el-button>
        <el-button type="primary" @click="saveApp">{{ store.t.save }}</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="snippetDialogVisible" title="SDK 接入代码" width="640px">
      <pre class="code-box">{{ snippetCode }}</pre>
    </el-dialog>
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
.code-box {
  background: var(--el-fill-color-light);
  padding: 14px;
  border-radius: 8px;
  overflow-x: auto;
  font-size: 13px;
}
</style>
