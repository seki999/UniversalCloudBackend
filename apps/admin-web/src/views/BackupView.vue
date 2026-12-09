<script setup lang="ts">
import { reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import type { ImportPreviewResult } from "@ucb/shared-types";
import { useAdminStore } from "../stores/admin";

const store = useAdminStore();
const loading = ref(false);
const importJsonText = ref("");
const conflictStrategy = ref<"SKIP" | "OVERWRITE" | "KEEP_NEWER">("SKIP");
const preview = ref<ImportPreviewResult | null>(null);

const exportOpts = reactive({
  format: "json" as "json" | "csv",
  scope: "FULL" as "FULL" | "APP" | "USER" | "LEARNING" | "HIDDEN",
  appId: "",
});

async function runExport() {
  loading.value = true;
  try {
    const res = await store.apiCall<{
      format: string;
      filename: string;
      backup?: unknown;
      content?: string;
    }>("POST", "/api/v1/admin/export", {
      format: exportOpts.format,
      scope: exportOpts.scope,
      ...(exportOpts.appId ? { appId: exportOpts.appId } : {}),
    });

    const text = res.format === "csv" ? res.content || "" : JSON.stringify(res.backup, null, 2);
    const mime = res.format === "csv" ? "text/csv;charset=utf-8" : "application/json";
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    a.click();
    URL.revokeObjectURL(url);
    ElMessage.success(`备份文件 ${res.filename} 已生成并下载`);
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "导出失败");
  } finally {
    loading.value = false;
  }
}

async function runImport(dryRun: boolean) {
  loading.value = true;
  try {
    const payload = JSON.parse(importJsonText.value);
    const res = await store.apiCall<{
      dryRun: boolean;
      applied: boolean;
      preview: ImportPreviewResult;
      result?: { importedApps: number; importedRecords: number; skippedRecords: number };
    }>("POST", "/api/v1/admin/import", {
      dryRun,
      conflictStrategy: conflictStrategy.value,
      payload,
    });
    preview.value = res.preview;
    if (dryRun) {
      ElMessage.info("导入前校验预览已完成，请检查结果后点击正式恢复");
    } else {
      ElMessage.success(
        `导入完成：记录 ${res.result?.importedRecords ?? 0} 条，跳过 ${res.result?.skippedRecords ?? 0} 条`
      );
    }
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : "导入或 JSON 解析失败");
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div v-loading="loading">
    <h2>{{ store.t.backup }}</h2>

    <el-alert
      type="success"
      :closable="false"
      style="margin-bottom: 16px"
      title="安全隔离原则：所有导出的业务备份文件严格排除密码、OTP 密钥、Refresh Token、设备信任令牌与服务账号私钥，并提供 SHA-256 完整性校验。"
    />

    <el-row :gutter="16">
      <el-col :xs="24" :lg="11" style="margin-bottom: 16px">
        <el-card header="免费手动导出备份 (JSON / CSV)">
          <el-form label-position="top">
            <el-form-item label="导出格式">
              <el-radio-group v-model="exportOpts.format">
                <el-radio value="json">完整结构化 JSON（含校验和）</el-radio>
                <el-radio value="csv">表格 CSV（学习状态 / 隐藏项）</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-form-item label="导出范围">
              <el-select v-model="exportOpts.scope" style="width: 100%">
                <el-option label="FULL — 全部业务数据" value="FULL" />
                <el-option label="APP — 指定单个应用" value="APP" />
                <el-option label="LEARNING — 学习进度记录" value="LEARNING" />
                <el-option label="HIDDEN — 已隐藏内容" value="HIDDEN" />
              </el-select>
            </el-form-item>
            <el-form-item v-if="exportOpts.scope === 'APP'" label="App ID">
              <el-input v-model="exportOpts.appId" placeholder="如 demo-english-learning" />
            </el-form-item>
            <el-button type="primary" @click="runExport">立即生成并下载备份</el-button>
          </el-form>
        </el-card>
      </el-col>

      <el-col :xs="24" :lg="13" style="margin-bottom: 16px">
        <el-card header="备份验证预览与增量恢复">
          <el-form label-position="top">
            <el-form-item label="冲突处理策略">
              <el-select v-model="conflictStrategy" style="width: 100%">
                <el-option label="SKIP — 跳过已存在记录（增量导入）" value="SKIP" />
                <el-option label="KEEP_NEWER — 保留更新时间较新的记录" value="KEEP_NEWER" />
                <el-option label="OVERWRITE — 覆盖现有记录" value="OVERWRITE" />
              </el-select>
            </el-form-item>
            <el-form-item label="粘贴导出的 JSON 备份内容">
              <el-input v-model="importJsonText" type="textarea" :rows="7" placeholder='{"backupVersion":"1.0.0", ...}' />
            </el-form-item>
            <div style="display: flex; gap: 8px">
              <el-button type="warning" @click="runImport(true)">1. 导入前预览与校验</el-button>
              <el-button type="primary" :disabled="!preview?.valid" @click="runImport(false)">
                2. 确认执行恢复
              </el-button>
            </div>
          </el-form>

          <el-descriptions v-if="preview" :column="2" border size="small" style="margin-top: 14px">
            <el-descriptions-item label="校验结果">{{ preview.valid ? "通过" : "失败" }}</el-descriptions-item>
            <el-descriptions-item label="应用数量">{{ preview.summary.applications }}</el-descriptions-item>
            <el-descriptions-item label="记录总数">{{ preview.summary.records }}</el-descriptions-item>
            <el-descriptions-item label="重复 / 冲突">
              {{ preview.summary.duplicates }} / {{ preview.summary.conflicts }}
            </el-descriptions-item>
          </el-descriptions>
        </el-card>
      </el-col>
    </el-row>
  </div>
</template>
