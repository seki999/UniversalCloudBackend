<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import type { PaginatedResult, UniversalRecord } from "@ucb/shared-types";
import { formatLocalTime, learningStatusLabel, learningStatusTagType } from "@ucb/ui-components";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const records = ref<UniversalRecord[]>([]);
const nextCursor = ref<string | null>(null);
const filter = reactive({
  appId: "",
  itemType: "",
  status: "",
  search: "",
});

async function loadRecords(cursor?: string) {
  loading.value = true;
  try {
    const qs = new URLSearchParams({ limit: "30" });
    if (filter.appId) qs.set("appId", filter.appId);
    if (filter.itemType) qs.set("itemType", filter.itemType);
    if (filter.status) qs.set("status", filter.status);
    if (filter.search) qs.set("search", filter.search);
    if (cursor) qs.set("cursor", cursor);
    const res = await store.apiCall<PaginatedResult<UniversalRecord>>(
      "GET",
      `/api/v1/admin/records?${qs.toString()}`
    );
    records.value = cursor ? [...records.value, ...res.items] : res.items;
    nextCursor.value = res.nextCursor;
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "加载数据失败");
  } finally {
    loading.value = false;
  }
}

onMounted(() => loadRecords());
</script>

<template>
  <div v-loading="loading">
    <div class="page-header">
      <h2>{{ store.t.data }}</h2>
      <el-button @click="loadRecords()">{{ store.t.refresh }}</el-button>
    </div>

    <el-form inline style="margin-bottom: 12px">
      <el-form-item label="App ID">
        <el-input v-model="filter.appId" placeholder="如 demo-cloud-learning" clearable style="width: 180px" />
      </el-form-item>
      <el-form-item label="类型">
        <el-select v-model="filter.itemType" clearable placeholder="全部" style="width: 130px">
          <el-option v-for="t in ['WORD','SENTENCE','GRAMMAR','KNOWLEDGE','COMMAND','CODE','NOTE','CUSTOM']" :key="t" :label="t" :value="t" />
        </el-select>
      </el-form-item>
      <el-form-item label="状态">
        <el-select v-model="filter.status" clearable placeholder="全部" style="width: 120px">
          <el-option v-for="s in ['NEW','LEARNING','REVIEW','MASTERED']" :key="s" :label="s" :value="s" />
        </el-select>
      </el-form-item>
      <el-form-item label="关键词">
        <el-input v-model="filter.search" clearable placeholder="标题/标签/备注" style="width: 180px" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" @click="loadRecords()">筛选</el-button>
      </el-form-item>
    </el-form>

    <el-table :data="records" border stripe>
      <el-table-column prop="appId" label="应用" width="165" />
      <el-table-column prop="itemType" label="类型" width="105" />
      <el-table-column prop="title" label="标题" min-width="180" />
      <el-table-column prop="itemId" label="Item / Global ID" min-width="200" />
      <el-table-column label="状态" width="95">
        <template #default="{ row }">
          <el-tag :type="learningStatusTagType(row.status)" size="small">
            {{ learningStatusLabel(row.status, store.locale) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="标记" width="120">
        <template #default="{ row }">
          <el-tag v-if="row.hidden" type="info" size="small" style="margin-right: 4px">隐藏</el-tag>
          <el-tag v-if="row.favorite" type="warning" size="small">收藏</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="scope" label="共享" width="85" />
      <el-table-column label="更新时间" width="165">
        <template #default="{ row }">
          {{ formatLocalTime(row.updatedAt, store.timezone, store.locale) }}
        </template>
      </el-table-column>
    </el-table>

    <div v-if="nextCursor" style="text-align: center; margin-top: 14px">
      <el-button @click="loadRecords(nextCursor)">加载更多 (Cursor 分页)</el-button>
    </div>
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
