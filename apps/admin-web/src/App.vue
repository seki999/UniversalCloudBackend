<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useAdminStore } from "./stores/admin";

const route = useRoute();
const router = useRouter();
const store = useAdminStore();
const drawerOpen = ref(false);

const isLoginRoute = computed(() => route.path === "/login");

const navItems = computed(() => [
  { path: "/dashboard", label: store.t.dashboard },
  { path: "/apps", label: store.t.apps },
  { path: "/users", label: store.t.users },
  { path: "/data", label: store.t.data },
  { path: "/learning", label: store.t.learning },
  { path: "/hidden", label: store.t.hidden },
  { path: "/devices", label: store.t.devices },
  { path: "/sessions", label: store.t.sessions },
  { path: "/audit-logs", label: store.t.auditLogs },
  { path: "/backup", label: store.t.backup },
  { path: "/settings", label: store.t.settings },
]);

function navigate(path: string) {
  drawerOpen.value = false;
  router.push(path);
}

async function onLogout() {
  await store.logout();
  await router.push("/login");
}
</script>

<template>
  <router-view v-if="isLoginRoute" />

  <el-container v-else class="admin-layout">
    <el-aside width="220px" class="desktop-aside">
      <div class="aside-brand">{{ store.t.brand }}</div>
      <el-menu :default-active="route.path" router>
        <el-menu-item v-for="item in navItems" :key="item.path" :index="item.path">
          <span>{{ item.label }}</span>
        </el-menu-item>
      </el-menu>
    </el-aside>

    <el-drawer v-model="drawerOpen" direction="ltr" size="240px" :title="store.t.brand">
      <el-menu :default-active="route.path" @select="navigate">
        <el-menu-item v-for="item in navItems" :key="item.path" :index="item.path">
          <span>{{ item.label }}</span>
        </el-menu-item>
      </el-menu>
    </el-drawer>

    <el-container>
      <el-header class="admin-header">
        <div class="header-left">
          <el-button class="mobile-menu-btn" size="small" @click="drawerOpen = true">菜单</el-button>
          <span class="user-badge" v-if="store.user">
            {{ store.user.displayName }} ({{ store.user.role }}) · {{ store.timezone }}
          </span>
        </div>
        <div class="header-right">
          <el-select v-model="store.locale" size="small" style="width: 105px">
            <el-option label="简体中文" value="zh-CN" />
            <el-option label="日本語" value="ja-JP" />
            <el-option label="English" value="en-US" />
          </el-select>
          <el-button size="small" @click="store.toggleTheme">
            {{ store.theme === "light" ? store.t.darkMode : store.t.lightMode }}
          </el-button>
          <el-button size="small" type="danger" plain @click="onLogout">
            {{ store.t.logout }}
          </el-button>
        </div>
      </el-header>

      <el-main class="admin-main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<style>
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", sans-serif;
}
.admin-layout {
  min-height: 100vh;
}
.desktop-aside {
  border-right: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}
.aside-brand {
  height: 56px;
  display: flex;
  align-items: center;
  padding: 0 18px;
  font-weight: 700;
  font-size: 15px;
  color: var(--el-color-primary);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.admin-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 56px !important;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}
.header-left,
.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.user-badge {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.admin-main {
  background: var(--el-bg-color-page);
  padding: 20px;
}
.mobile-menu-btn {
  display: none !important;
}
@media (max-width: 900px) {
  .desktop-aside {
    display: none;
  }
  .mobile-menu-btn {
    display: inline-flex !important;
  }
}
</style>
