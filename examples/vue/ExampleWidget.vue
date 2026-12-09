<script setup lang="ts">
import { onMounted, ref } from "vue";
import { UniversalBackendSDK } from "@ucb/sdk";

const backend = new UniversalBackendSDK({
  appId: "demo-english-learning",
  apiBaseUrl: "https://your-worker.your-subdomain.workers.dev",
  locale: "zh-CN",
});

const hiddenIds = ref<Set<string>>(new Set());

onMounted(async () => {
  await backend.initialize();
  if (backend.isAuthenticated()) {
    const res = await backend.getHiddenItems();
    hiddenIds.value = new Set(res.items.map((i) => i.itemId));
  }
});

async function hideWord(globalItemId: string) {
  await backend.hideItem({
    itemId: globalItemId,
    itemType: "WORD",
    scope: "LOCAL",
  });
  hiddenIds.value.add(globalItemId);
}
</script>

<template>
  <div>
    <h3>Vue 3 集成示例</h3>
    <button @click="hideWord('en:word:volcano:noun:volcano')">隐藏 volcano</button>
    <p>已隐藏数量：{{ hiddenIds.size }}</p>
  </div>
</template>
