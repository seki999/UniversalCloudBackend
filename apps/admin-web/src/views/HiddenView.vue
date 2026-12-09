<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import type { PaginatedResult, UniversalRecord } from "@ucb/shared-types";
import { formatLocalTime } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const items = ref<UniversalRecord[]>([]);
const selectedIds = ref<string[]>([]);
const filter = reactive({ appId: "", category: "" });

async function loadHidden() {
  loading.value = true;
  try {
    const qs = new URLSearchParams({ hidden: "true", limit: "200" });
    if (filter.appId) qs.set("appId", filter.appId);
    if (filter.category) qs.set("category", filter.category);
    const res = await store.apiCall<PaginatedResult<UniversalRecord>>(
      "GET",
      `/api/v1/admin/records?${qs.toString()}`
    );
    items.value = res.items;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载隐藏内容失败");
  } finally {
    loading.value = false;
  }
}

function handleSelectionChange(rows: UniversalRecord[]) {
  selectedIds.value = rows.map((r) => r.recordId);
}

async function restoreBatch(payload: { appId?: string; category?: string; recordIds?: string[] }) {
  try {
    const res = await store.apiCall<{ restoredCount: number }>(
      "POST",
      "/api/v1/admin/hidden/restore-batch",
      payload
    );
    ElMessage.success(`已恢复 ${res.restoredCount} 条隐藏内容`);
    await loadHidden();
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "恢复失败");
  }
}

onMounted(loadHidden);
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.hidden }}</h2>
      <div style="display: flex; gap: 8px; flex-wrap: wrap">
        <el-button
          type="primary"
          :disabled="selectedIds.length === 0"
          @click="restoreBatch({ recordIds: selectedIds })"
        >
          批量恢复选中 ({{ selectedIds.length }})
        </el-button>
        <el-button
          type="warning"
          plain
          :disabled="!filter.appId"
          @click="restoreBatch({ appId: filter.appId })"
        >
          按当前网站全部恢复
        </el-button>
        <el-button
          type="success"
          plain
          :disabled="!filter.category"
          @click="restoreBatch({ category: filter.category })"
        >
          按当前分类全部恢复
        </el-button>
        <el-button @click="loadHidden">{{ store.t.refresh }}</el-button>
      </div>
    </div>

    <el-form inline style="margin-bottom: 12px">
      <el-form-item label="网站 App ID">
        <el-input v-model="filter.appId" clearable placeholder="如 demo-english-learning" />
      </el-form-item>
      <el-form-item label="分类">
        <el-input v-model="filter.category" clearable placeholder="如 vocabulary / aws" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" @click="loadHidden">筛选</el-button>
      </el-form-item>
    </el-form>

    <el-table :data="items" border stripe @selection-change="handleSelectionChange">
      <el-table-column type="selection" width="48" />
      <el-table-column prop="appId" label="所属网站" width="175" />
      <el-table-column prop="title" label="标题" min-width="180" />
      <el-table-column prop="itemId" label="Item ID" min-width="190" />
      <el-table-column prop="category" label="分类" width="120" />
      <el-table-column prop="status" label="学习状态" width="100" />
      <el-table-column label="隐藏时间" width="165">
        <template #default="{ row }">
          {{ formatLocalTime(row.updatedAt, store.timezone, store.locale) }}
        </template>
      </el-table-column>
      <el-table-column label="操作" width="110">
        <template #default="{ row }">
          <el-button size="small" type="success" @click="restoreBatch({ recordIds: [row.recordId] })">
            {{ store.t.restore }}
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
  gap: 10px;
  flex-wrap: wrap;
}
.page-header h2 {
  margin: 0;
}
</style>
