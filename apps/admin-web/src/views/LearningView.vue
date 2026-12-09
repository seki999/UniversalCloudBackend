<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import type { PaginatedResult, UniversalRecord } from "@ucb/shared-types";
import { formatLocalTime, learningStatusLabel, learningStatusTagType } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const activeTab = ref("ALL");
const items = ref<UniversalRecord[]>([]);

async function loadLearning() {
  loading.value = true;
  try {
    const qs = new URLSearchParams({ limit: "100" });
    if (activeTab.value === "LEARNING" || activeTab.value === "MASTERED" || activeTab.value === "REVIEW") {
      qs.set("status", activeTab.value);
    } else if (activeTab.value === "HIDDEN") {
      qs.set("hidden", "true");
    } else if (activeTab.value === "FAVORITE") {
      qs.set("favorite", "true");
    }
    const res = await store.apiCall<PaginatedResult<UniversalRecord>>(
      "GET",
      `/api/v1/admin/records?${qs.toString()}`
    );
    items.value = res.items;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载学习进度失败");
  } finally {
    loading.value = false;
  }
}

onMounted(loadLearning);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.learning }}</h2>
      <el-button @click="loadLearning">{{ store.t.refresh }}</el-button>
    </div>

    <el-tabs v-model="activeTab" @tab-change="loadLearning">
      <el-tab-pane label="全部内容" name="ALL" />
      <el-tab-pane label="学习中" name="LEARNING" />
      <el-tab-pane label="已掌握" name="MASTERED" />
      <el-tab-pane label="待复习" name="REVIEW" />
      <el-tab-pane label="收藏" name="FAVORITE" />
      <el-tab-pane label="已隐藏" name="HIDDEN" />
    </el-tabs>

    <el-table :data="items" border stripe>
      <el-table-column prop="appId" label="来源网站" width="170" />
      <el-table-column prop="title" label="内容标题" min-width="180" />
      <el-table-column prop="globalItemId" label="GlobalItemId" min-width="210" />
      <el-table-column label="学习状态" width="95">
        <template #default="{ row }">
          <el-tag :type="learningStatusTagType(row.status)" size="small">
            {{ learningStatusLabel(row.status, store.locale) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="progress" label="进度%" width="80" />
      <el-table-column prop="reviewCount" label="复习次数" width="85" />
      <el-table-column prop="scope" label="共享范围" width="90" />
      <el-table-column prop="note" label="个人笔记" min-width="160" />
      <el-table-column label="最近更新" width="165">
        <template #default="{ row }">
          {{ formatLocalTime(row.updatedAt, store.timezone, store.locale) }}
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
  margin-bottom: 12px;
}
.page-header h2 {
  margin: 0;
}
</style>
