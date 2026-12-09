<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { UniversalBackendSDK, SdkError } from "@ucb/sdk";
import type { PublicUser, SharingScope, UniversalRecord } from "@ucb/shared-types";
import { applyThemeMode, getSavedThemeMode, learningStatusLabel, learningStatusTagType } from "@ucb/ui-components";
import { CLOUD_CATALOG, ENGLISH_CATALOG } from "./data/catalogs";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8787";

// Three Demo apps sharing the EXACT same backend, unified auth, and SDK!
const englishSdk = new UniversalBackendSDK({ appId: "demo-english-learning", apiBaseUrl: API_BASE });
const cloudSdk = new UniversalBackendSDK({ appId: "demo-cloud-learning", apiBaseUrl: API_BASE });
const genericSdk = new UniversalBackendSDK({ appId: "demo-generic-data", apiBaseUrl: API_BASE });

const activeDemo = ref<"english" | "cloud" | "generic">("english");
const theme = ref<"light" | "dark">(getSavedThemeMode());
const currentUser = ref<PublicUser | null>(null);
const authStep = ref<"PASSWORD" | "OTP">("PASSWORD");
const authLoading = ref(false);
const authError = ref("");

const loginForm = reactive({ identifier: "", password: "" });
const otpForm = reactive({ challengeId: "", maskedEmail: "", code: "", trustDevice: true });

// Demo 1 state (English)
const englishProgressMap = ref<Record<string, UniversalRecord>>({});
const showHiddenEnglish = ref(false);
const englishScope = ref<SharingScope>("LOCAL");

// Demo 2 state (Cloud)
const cloudProgressMap = ref<Record<string, UniversalRecord>>({});
const showHiddenCloud = ref(false);
const cloudScope = ref<SharingScope>("LOCAL");
const cloudNoteDraft = reactive<Record<string, string>>({});

// Demo 3 state (Generic Text & JSON Data)
const genericRecords = ref<UniversalRecord[]>([]);
const genericSearch = ref("");
const genericCategory = ref("");
const newGeneric = reactive({
  itemId: "",
  title: "",
  itemType: "NOTE" as "NOTE" | "COMMAND" | "CODE" | "CUSTOM",
  category: "general",
  tagsText: "demo,json",
  contentJson: '{"note": "Structured JSON payload"}',
});

function toggleTheme() {
  theme.value = theme.value === "light" ? "dark" : "light";
  applyThemeMode(theme.value);
}

/**
 * Sync the authenticated session across all three demo SDK instances in this portal.
 */
function shareSessionAcrossDemos() {
  const raw = sessionStorage.getItem("ucb_session_demo-english-learning");
  if (raw) {
    sessionStorage.setItem("ucb_session_demo-cloud-learning", raw);
    sessionStorage.setItem("ucb_session_demo-generic-data", raw);
  }
}

async function handleLoginStage1() {
  authError.value = "";
  authLoading.value = true;
  try {
    const res = await englishSdk.login({
      identifier: loginForm.identifier.trim(),
      password: loginForm.password,
    });
    if (res.status === "AUTHENTICATED" && res.user) {
      currentUser.value = res.user;
      shareSessionAcrossDemos();
      await Promise.all([cloudSdk.initialize(), genericSdk.initialize()]);
      await loadAllDemos();
      ElMessage.success("可信设备免验证码登录成功");
    } else if (res.challengeId) {
      otpForm.challengeId = res.challengeId;
      otpForm.maskedEmail = res.maskedEmail || "";
      otpForm.code = "";
      authStep.value = "OTP";
      await englishSdk.sendVerificationCode(res.challengeId);
      ElMessage.success(`验证码已发送至 ${otpForm.maskedEmail}`);
    }
  } catch (err) {
    authError.value = err instanceof SdkError ? err.message : "登录失败";
  } finally {
    authLoading.value = false;
  }
}

async function handleVerifyOtp() {
  authError.value = "";
  authLoading.value = true;
  try {
    const snap = await englishSdk.verifyEmailCode({
      challengeId: otpForm.challengeId,
      code: otpForm.code.trim(),
      trustDevice: otpForm.trustDevice,
    });
    currentUser.value = snap.user;
    shareSessionAcrossDemos();
    await Promise.all([cloudSdk.initialize(), genericSdk.initialize()]);
    await loadAllDemos();
    ElMessage.success("二阶段安全认证通过，三大 Demo 已同步登录！");
  } catch (err) {
    authError.value = err instanceof SdkError ? err.message : "验证码校验失败";
  } finally {
    authLoading.value = false;
  }
}

async function handleLogout() {
  await englishSdk.logout();
  await cloudSdk.clearAuthAndSensitiveCache();
  await genericSdk.clearAuthAndSensitiveCache();
  currentUser.value = null;
  authStep.value = "PASSWORD";
  englishProgressMap.value = {};
  cloudProgressMap.value = {};
  genericRecords.value = [];
  ElMessage.info("已安全退出并清理本地缓存");
}

async function loadAllDemos() {
  if (!currentUser.value) return;
  await Promise.all([loadEnglish(), loadCloud(), loadGeneric()]);
}

// --- Demo 1: English Learning ---
async function loadEnglish() {
  const res = await englishSdk.getLearningProgress({ limit: 100 });
  const map: Record<string, UniversalRecord> = {};
  for (const r of res.items) map[r.itemId] = r;
  englishProgressMap.value = map;
}

const visibleEnglishWords = computed(() =>
  ENGLISH_CATALOG.filter((w) => {
    const rec = englishProgressMap.value[w.globalItemId];
    const isHidden = rec?.hidden ?? false;
    return showHiddenEnglish.value ? isHidden : !isHidden;
  })
);

async function englishAction(
  word: (typeof ENGLISH_CATALOG)[number],
  action: "hide" | "restore" | "master" | "unmaster" | "favorite"
) {
  const rec = englishProgressMap.value[word.globalItemId];
  const base = {
    itemId: word.globalItemId,
    globalItemId: word.globalItemId,
    itemType: "WORD" as const,
    title: word.word,
    category: word.category,
    tags: word.tags,
    scope: englishScope.value,
  };
  let updated: UniversalRecord;
  if (action === "hide") updated = await englishSdk.hideItem(base);
  else if (action === "restore") updated = await englishSdk.restoreItem(base);
  else if (action === "master") updated = await englishSdk.markMastered(base);
  else if (action === "unmaster") updated = await englishSdk.markUnmastered(base);
  else updated = await englishSdk.setFavorite({ ...base, favorite: !(rec?.favorite ?? false) });

  englishProgressMap.value = { ...englishProgressMap.value, [updated.itemId]: updated };
  ElMessage.success("英语单词状态已同步至云端");
}

// --- Demo 2: Cloud Computing Learning ---
async function loadCloud() {
  const res = await cloudSdk.getLearningProgress({ limit: 100 });
  const map: Record<string, UniversalRecord> = {};
  for (const r of res.items) {
    map[r.itemId] = r;
    cloudNoteDraft[r.itemId] = r.note || "";
  }
  cloudProgressMap.value = map;
}

const visibleCloudTopics = computed(() =>
  CLOUD_CATALOG.filter((t) => {
    const rec = cloudProgressMap.value[t.globalItemId];
    const isHidden = rec?.hidden ?? false;
    return showHiddenCloud.value ? isHidden : !isHidden;
  })
);

const cloudMasteredPercent = computed(() => {
  const mastered = CLOUD_CATALOG.filter(
    (t) => cloudProgressMap.value[t.globalItemId]?.status === "MASTERED"
  ).length;
  return Math.round((mastered / CLOUD_CATALOG.length) * 100);
});

async function cloudAction(
  topic: (typeof CLOUD_CATALOG)[number],
  action: "hide" | "restore" | "master" | "unmaster" | "note"
) {
  const base = {
    itemId: topic.globalItemId,
    globalItemId: topic.globalItemId,
    itemType: "KNOWLEDGE" as const,
    title: topic.title,
    category: topic.category,
    tags: topic.tags,
    scope: cloudScope.value,
  };
  let updated: UniversalRecord;
  if (action === "hide") updated = await cloudSdk.hideItem(base);
  else if (action === "restore") updated = await cloudSdk.restoreItem(base);
  else if (action === "master") updated = await cloudSdk.markMastered(base);
  else if (action === "unmaster") updated = await cloudSdk.markUnmastered(base);
  else {
    updated = await cloudSdk.saveLearningProgress({
      ...base,
      note: cloudNoteDraft[topic.globalItemId] || "",
      status: cloudProgressMap.value[topic.globalItemId]?.status ?? "LEARNING",
    });
  }
  cloudProgressMap.value = { ...cloudProgressMap.value, [updated.itemId]: updated };
  ElMessage.success("云计算知识点已保存至云端");
}

// --- Demo 3: Generic Text & JSON CRUD ---
async function loadGeneric() {
  const res = await genericSdk.queryRecords({
    collectionId: "snippets",
    limit: 50,
    search: genericSearch.value || undefined,
    category: genericCategory.value || undefined,
  });
  genericRecords.value = res.items;
}

async function createGenericRecord() {
  let content: string | Record<string, unknown> = newGeneric.contentJson;
  try {
    content = JSON.parse(newGeneric.contentJson);
  } catch {
    // Store as plain text when not JSON
  }
  await genericSdk.createRecord("snippets", {
    itemId: newGeneric.itemId.trim() || `custom:${Date.now()}`,
    itemType: newGeneric.itemType,
    title: newGeneric.title.trim(),
    category: newGeneric.category.trim() || "general",
    tags: newGeneric.tagsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    content,
  });
  newGeneric.itemId = "";
  newGeneric.title = "";
  ElMessage.success("通用记录创建成功");
  await loadGeneric();
}

async function deleteGenericRecord(rec: UniversalRecord) {
  await genericSdk.deleteRecord("snippets", rec.recordId);
  ElMessage.success("记录已删除");
  await loadGeneric();
}

function exportGenericJson() {
  const blob = new Blob([JSON.stringify(genericRecords.value, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `demo-generic-data-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

onMounted(async () => {
  applyThemeMode(theme.value);
  const snap = await englishSdk.initialize();
  if (snap.authenticated && snap.user) {
    currentUser.value = snap.user;
    shareSessionAcrossDemos();
    await Promise.all([cloudSdk.initialize(), genericSdk.initialize()]);
    await loadAllDemos();
  }
});
</script>

<template>
  <div class="demo-shell">
    <header class="demo-header">
      <div class="brand">UniversalCloudBackend · 三大实战演示门户</div>
      <div class="header-actions">
        <el-tag v-if="currentUser" type="success">{{ currentUser.displayName }}</el-tag>
        <el-button size="small" @click="toggleTheme">{{ theme === "light" ? "深色" : "浅色" }}</el-button>
        <el-button v-if="currentUser" size="small" @click="loadAllDemos">同步云端</el-button>
        <el-button v-if="currentUser" size="small" type="danger" plain @click="handleLogout">退出登录</el-button>
      </div>
    </header>

    <main class="demo-main">
      <!-- Unified 2FA Login Panel when unauthenticated -->
      <el-card v-if="!currentUser" class="auth-panel" shadow="always">
        <template #header>统一后台两阶段登录（3 个 Demo 共用同一账号与 SDK）</template>
        <el-alert v-if="authError" type="error" :title="authError" show-icon style="margin-bottom: 14px" />

        <el-form v-if="authStep === 'PASSWORD'" label-position="top" @submit.prevent="handleLoginStage1">
          <el-form-item label="用户 ID 或邮箱">
            <el-input v-model="loginForm.identifier" data-testid="demo-login-id" placeholder="admin 或 learner01" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="loginForm.password" data-testid="demo-login-password" type="password" show-password />
          </el-form-item>
          <el-button type="primary" native-type="submit" :loading="authLoading" data-testid="demo-login-submit" style="width: 100%">
            下一步：验证密码
          </el-button>
        </el-form>

        <el-form v-else label-position="top" @submit.prevent="handleVerifyOtp">
          <el-alert
            type="warning"
            :closable="false"
            style="margin-bottom: 14px"
            :title="`验证码已发送至 ${otpForm.maskedEmail}（5分钟内有效）`"
          />
          <el-form-item label="6 位数字验证码">
            <el-input v-model="otpForm.code" data-testid="demo-otp-input" maxlength="6" placeholder="000000" />
          </el-form-item>
          <el-form-item>
            <el-checkbox v-model="otpForm.trustDevice">信任此浏览器 30 天</el-checkbox>
          </el-form-item>
          <el-button type="primary" native-type="submit" :loading="authLoading" data-testid="demo-otp-submit" style="width: 100%">
            验证并进入演示网站
          </el-button>
        </el-form>
      </el-card>

      <!-- Three Live Demos -->
      <div v-else>
        <el-tabs v-model="activeDemo" type="border-card">
          <!-- DEMO 1: English Vocabulary -->
          <el-tab-pane label="Demo 1：英语单词学习" name="english">
            <div class="toolbar">
              <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap">
                <el-switch
                  v-model="showHiddenEnglish"
                  data-testid="english-toggle-hidden"
                  active-text="查看已隐藏单词"
                  inactive-text="正常学习列表"
                />
                <el-select v-model="englishScope" size="small" style="width: 160px">
                  <el-option label="共享范围: LOCAL（仅当前）" value="LOCAL" />
                  <el-option label="共享范围: GROUP（英语组）" value="GROUP" />
                  <el-option label="共享范围: GLOBAL（全局）" value="GLOBAL" />
                </el-select>
              </div>
              <el-button size="small" @click="loadEnglish">刷新同步</el-button>
            </div>

            <el-row :gutter="14">
              <el-col v-for="w in visibleEnglishWords" :key="w.globalItemId" :xs="24" :md="12" style="margin-bottom: 14px">
                <el-card :data-testid="`word-card-${w.globalItemId}`" shadow="hover">
                  <div class="card-head">
                    <div>
                      <strong style="font-size: 18px">{{ w.word }}</strong>
                      <span class="muted"> {{ w.partOfSpeech }} {{ w.phonetic }}</span>
                    </div>
                    <div style="display: flex; gap: 4px">
                      <el-tag :type="learningStatusTagType(englishProgressMap[w.globalItemId]?.status ?? 'NEW')" size="small">
                        {{ learningStatusLabel(englishProgressMap[w.globalItemId]?.status ?? "NEW") }}
                      </el-tag>
                      <el-tag v-if="englishProgressMap[w.globalItemId]?.favorite" type="warning" size="small">已收藏</el-tag>
                      <el-tag v-if="englishProgressMap[w.globalItemId]?.hidden" type="info" size="small">已隐藏</el-tag>
                    </div>
                  </div>
                  <p style="margin: 8px 0 4px">{{ w.meaningZh }}</p>
                  <p class="muted" style="margin: 0 0 10px; font-size: 12px">{{ w.example }}</p>
                  <div class="muted" style="font-size: 11px; margin-bottom: 10px">GlobalItemId: {{ w.globalItemId }}</div>
                  <div style="display: flex; gap: 6px; flex-wrap: wrap">
                    <el-button
                      size="small"
                      type="success"
                      :data-testid="`btn-master-${w.globalItemId}`"
                      @click="englishAction(w, englishProgressMap[w.globalItemId]?.status === 'MASTERED' ? 'unmaster' : 'master')"
                    >
                      {{ englishProgressMap[w.globalItemId]?.status === "MASTERED" ? "取消掌握" : "标记已掌握" }}
                    </el-button>
                    <el-button size="small" type="warning" plain @click="englishAction(w, 'favorite')">
                      {{ englishProgressMap[w.globalItemId]?.favorite ? "取消收藏" : "收藏" }}
                    </el-button>
                    <el-button
                      v-if="!showHiddenEnglish"
                      size="small"
                      type="info"
                      :data-testid="`btn-hide-${w.globalItemId}`"
                      @click="englishAction(w, 'hide')"
                    >
                      隐藏单词
                    </el-button>
                    <el-button
                      v-else
                      size="small"
                      type="primary"
                      :data-testid="`btn-restore-${w.globalItemId}`"
                      @click="englishAction(w, 'restore')"
                    >
                      恢复显示
                    </el-button>
                  </div>
                </el-card>
              </el-col>
            </el-row>
          </el-tab-pane>

          <!-- DEMO 2: Cloud Computing -->
          <el-tab-pane label="Demo 2：云计算知识学习" name="cloud">
            <div class="toolbar">
              <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap">
                <el-switch v-model="showHiddenCloud" active-text="查看已隐藏知识点" inactive-text="正常学习列表" />
                <el-select v-model="cloudScope" size="small" style="width: 160px">
                  <el-option label="共享范围: LOCAL" value="LOCAL" />
                  <el-option label="共享范围: GROUP" value="GROUP" />
                  <el-option label="共享范围: GLOBAL" value="GLOBAL" />
                </el-select>
              </div>
              <div style="min-width: 200px">
                <span style="font-size: 12px">总掌握进度：{{ cloudMasteredPercent }}%</span>
                <el-progress :percentage="cloudMasteredPercent" />
              </div>
            </div>

            <el-row :gutter="14">
              <el-col v-for="t in visibleCloudTopics" :key="t.globalItemId" :xs="24" :md="12" style="margin-bottom: 14px">
                <el-card shadow="hover">
                  <div class="card-head">
                    <div>
                      <strong style="font-size: 16px">{{ t.title }}</strong>
                      <el-tag size="small" style="margin-left: 6px">{{ t.provider }}</el-tag>
                    </div>
                    <el-tag :type="learningStatusTagType(cloudProgressMap[t.globalItemId]?.status ?? 'NEW')" size="small">
                      {{ learningStatusLabel(cloudProgressMap[t.globalItemId]?.status ?? "NEW") }}
                    </el-tag>
                  </div>
                  <p style="font-size: 13px; margin: 8px 0">{{ t.summary }}</p>
                  <div class="muted" style="font-size: 11px; margin-bottom: 8px">GlobalItemId: {{ t.globalItemId }}</div>
                  <div style="display: flex; gap: 6px; margin-bottom: 8px">
                    <el-input
                      v-model="cloudNoteDraft[t.globalItemId]"
                      size="small"
                      placeholder="记录个人复习笔记..."
                    />
                    <el-button size="small" @click="cloudAction(t, 'note')">保存笔记</el-button>
                  </div>
                  <div style="display: flex; gap: 6px">
                    <el-button
                      size="small"
                      type="success"
                      @click="cloudAction(t, cloudProgressMap[t.globalItemId]?.status === 'MASTERED' ? 'unmaster' : 'master')"
                    >
                      {{ cloudProgressMap[t.globalItemId]?.status === "MASTERED" ? "取消掌握" : "已掌握" }}
                    </el-button>
                    <el-button v-if="!showHiddenCloud" size="small" type="info" @click="cloudAction(t, 'hide')">隐藏</el-button>
                    <el-button v-else size="small" type="primary" @click="cloudAction(t, 'restore')">恢复显示</el-button>
                  </div>
                </el-card>
              </el-col>
            </el-row>
          </el-tab-pane>

          <!-- DEMO 3: Generic Text & JSON CRUD -->
          <el-tab-pane label="Demo 3：通用文本与 JSON 数据管理" name="generic">
            <el-row :gutter="16">
              <el-col :xs="24" :lg="9" style="margin-bottom: 14px">
                <el-card header="创建通用数据记录">
                  <el-form label-position="top" @submit.prevent="createGenericRecord">
                    <el-form-item label="标题">
                      <el-input v-model="newGeneric.title" data-testid="generic-title" placeholder="例如：Terraform Remote State 备忘" />
                    </el-form-item>
                    <el-form-item label="数据类型">
                      <el-select v-model="newGeneric.itemType" style="width: 100%">
                        <el-option label="NOTE（笔记）" value="NOTE" />
                        <el-option label="COMMAND（命令）" value="COMMAND" />
                        <el-option label="CODE（代码片段）" value="CODE" />
                        <el-option label="CUSTOM（自定义 JSON）" value="CUSTOM" />
                      </el-select>
                    </el-form-item>
                    <el-form-item label="分类 / 标签（逗号分隔）">
                      <div style="display: flex; gap: 8px; width: 100%">
                        <el-input v-model="newGeneric.category" placeholder="分类" />
                        <el-input v-model="newGeneric.tagsText" placeholder="标签" />
                      </div>
                    </el-form-item>
                    <el-form-item label="文本或结构化 JSON 内容">
                      <el-input v-model="newGeneric.contentJson" type="textarea" :rows="4" />
                    </el-form-item>
                    <el-button type="primary" native-type="submit" data-testid="generic-create-btn" style="width: 100%">
                      保存记录
                    </el-button>
                  </el-form>
                </el-card>
              </el-col>

              <el-col :xs="24" :lg="15">
                <div class="toolbar">
                  <div style="display: flex; gap: 8px">
                    <el-input v-model="genericSearch" size="small" placeholder="搜索标题或内容..." clearable />
                    <el-input v-model="genericCategory" size="small" placeholder="分类筛选" clearable style="width: 130px" />
                    <el-button size="small" type="primary" @click="loadGeneric">查询</el-button>
                  </div>
                  <el-button size="small" @click="exportGenericJson">导出 JSON</el-button>
                </div>

                <el-table :data="genericRecords" border stripe size="small">
                  <el-table-column prop="itemType" label="类型" width="95" />
                  <el-table-column prop="title" label="标题" min-width="160" />
                  <el-table-column prop="category" label="分类" width="110" />
                  <el-table-column label="内容预览" min-width="200">
                    <template #default="{ row }">
                      <code>{{ typeof row.content === "string" ? row.content : JSON.stringify(row.content) }}</code>
                    </template>
                  </el-table-column>
                  <el-table-column label="操作" width="85">
                    <template #default="{ row }">
                      <el-button size="small" type="danger" plain @click="deleteGenericRecord(row)">删除</el-button>
                    </template>
                  </el-table-column>
                </el-table>
              </el-col>
            </el-row>
          </el-tab-pane>
        </el-tabs>
      </div>
    </main>
  </div>
</template>

<style>
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
}
.demo-shell {
  min-height: 100vh;
  background: var(--el-bg-color-page);
}
.demo-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 24px;
  background: var(--el-bg-color);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.brand {
  font-weight: 700;
  color: var(--el-color-primary);
}
.header-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}
.demo-main {
  max-width: 1200px;
  margin: 0 auto;
  padding: 20px;
}
.auth-panel {
  max-width: 440px;
  margin: 40px auto;
  border-radius: 12px;
}
.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14px;
  flex-wrap: wrap;
  gap: 10px;
}
.card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.muted {
  color: var(--el-text-color-secondary);
}
</style>
