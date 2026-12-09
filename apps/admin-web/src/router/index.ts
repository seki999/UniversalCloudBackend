import { createRouter, createWebHashHistory } from "vue-router";
import { useAdminStore } from "../stores/admin";

const routes = [
  { path: "/login", name: "login", component: () => import("../views/LoginView.vue") },
  { path: "/", redirect: "/dashboard" },
  { path: "/dashboard", name: "dashboard", component: () => import("../views/DashboardView.vue") },
  { path: "/apps", name: "apps", component: () => import("../views/AppsView.vue") },
  { path: "/users", name: "users", component: () => import("../views/UsersView.vue") },
  { path: "/data", name: "data", component: () => import("../views/DataView.vue") },
  { path: "/learning", name: "learning", component: () => import("../views/LearningView.vue") },
  { path: "/hidden", name: "hidden", component: () => import("../views/HiddenView.vue") },
  { path: "/devices", name: "devices", component: () => import("../views/DevicesView.vue") },
  { path: "/sessions", name: "sessions", component: () => import("../views/SessionsView.vue") },
  { path: "/audit-logs", name: "audit-logs", component: () => import("../views/AuditLogsView.vue") },
  { path: "/backup", name: "backup", component: () => import("../views/BackupView.vue") },
  { path: "/settings", name: "settings", component: () => import("../views/SettingsView.vue") },
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const store = useAdminStore();
  if (!store.initialized) {
    await store.init();
  }
  if (to.path !== "/login" && !store.isAuthenticated) {
    return "/login";
  }
  if (to.path === "/login" && store.isAuthenticated) {
    return "/dashboard";
  }
  return true;
});
