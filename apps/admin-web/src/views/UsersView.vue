<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import type { PublicUser } from "@ucb/shared-types";
import { formatLocalTime } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const users = ref<PublicUser[]>([]);
const createVisible = ref(false);

const form = reactive({
  userId: "",
  email: "",
  verifiedEmail: "",
  password: "",
  displayName: "",
  role: "USER" as "ADMIN" | "USER",
  allowedAppIdsText: "demo-english-learning,demo-cloud-learning,demo-generic-data",
});

async function loadUsers() {
  loading.value = true;
  try {
    const res = await store.apiCall<{ items: PublicUser[] }>("GET", "/api/v1/admin/users");
    users.value = res.items;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载用户失败");
  } finally {
    loading.value = false;
  }
}

async function createUser() {
  try {
    await store.apiCall("POST", "/api/v1/admin/users", {
      userId: form.userId.trim(),
      email: form.email.trim(),
      verifiedEmail: form.verifiedEmail.trim(),
      password: form.password,
      displayName: form.displayName.trim(),
      role: form.role,
      allowedAppIds: form.allowedAppIdsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    });
    ElMessage.success("用户创建成功");
    createVisible.value = false;
    await loadUsers();
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "创建失败");
  }
}

async function toggleUserStatus(u: PublicUser) {
  const nextStatus = u.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
  try {
    await store.apiCall("PATCH", `/api/v1/admin/users/${encodeURIComponent(u.uid)}`, {
      status: nextStatus,
    });
    ElMessage.success(`用户 ${u.userId} 状态已变更为 ${nextStatus}`);
    await loadUsers();
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "操作失败");
  }
}

onMounted(loadUsers);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.users }}</h2>
      <div>
        <el-button type="primary" @click="createVisible = true">创建用户</el-button>
        <el-button @click="loadUsers">{{ store.t.refresh }}</el-button>
      </div>
    </div>

    <el-table :data="users" border stripe>
      <el-table-column prop="userId" label="User ID" width="140" />
      <el-table-column prop="displayName" label="显示名称" min-width="150" />
      <el-table-column prop="email" label="登录邮箱" min-width="200" />
      <el-table-column prop="maskedVerifiedEmail" label="验证邮箱" width="190" />
      <el-table-column prop="role" label="角色" width="95">
        <template #default="{ row }">
          <el-tag :type="row.role === 'ADMIN' ? 'danger' : 'info'" size="small">{{ row.role }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="status" label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'danger'" size="small">{{ row.status }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="允许应用" min-width="180">
        <template #default="{ row }">{{ row.allowedAppIds.join(", ") }}</template>
      </el-table-column>
      <el-table-column label="最近登录" width="165">
        <template #default="{ row }">
          {{ formatLocalTime(row.lastLoginAt, store.timezone, store.locale) }}
        </template>
      </el-table-column>
      <el-table-column label="操作" width="110">
        <template #default="{ row }">
          <el-button size="small" :type="row.status === 'ACTIVE' ? 'warning' : 'success'" @click="toggleUserStatus(row)">
            {{ row.status === "ACTIVE" ? "禁用" : "启用" }}
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="createVisible" title="管理员创建新用户（默认关闭公开注册）" width="520px">
      <el-form label-position="top">
        <el-form-item label="User ID"><el-input v-model="form.userId" /></el-form-item>
        <el-form-item label="显示名称"><el-input v-model="form.displayName" /></el-form-item>
        <el-form-item label="Firebase 登录邮箱"><el-input v-model="form.email" /></el-form-item>
        <el-form-item label="二阶段验证码接收邮箱（Hotmail 等）"><el-input v-model="form.verifiedEmail" /></el-form-item>
        <el-form-item label="初始密码（至少 10 位）"><el-input v-model="form.password" type="password" show-password /></el-form-item>
        <el-form-item label="角色">
          <el-select v-model="form.role" style="width: 100%">
            <el-option label="USER（普通用户）" value="USER" />
            <el-option label="ADMIN（管理员）" value="ADMIN" />
          </el-select>
        </el-form-item>
        <el-form-item label="允许访问的应用 ID（逗号分隔，* 表示全部）">
          <el-input v-model="form.allowedAppIdsText" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createVisible = false">{{ store.t.cancel }}</el-button>
        <el-button type="primary" @click="createUser">{{ store.t.create }}</el-button>
      </template>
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
</style>
