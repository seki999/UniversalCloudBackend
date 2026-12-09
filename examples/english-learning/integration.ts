import { UniversalBackendSDK } from "@ucb/sdk";

/**
 * English Learning Site Integration Example (TOEIC / CET-4 / Vocabulary)
 * Demonstrates polysemy-safe GlobalItemId and independent mastered/hidden/favorite states.
 */
export async function englishLearningIntegrationExample(apiBaseUrl: string) {
  const backend = new UniversalBackendSDK({
    appId: "demo-english-learning",
    apiBaseUrl,
    locale: "zh-CN",
  });

  await backend.initialize();

  // Independent states: MASTERED + hidden=true + favorite=true simultaneously
  await backend.markMastered({
    itemId: "en:word:volcano:noun:volcano",
    itemType: "WORD",
    title: "volcano",
    scope: "GROUP",
    groupId: "grp-english",
  });
  await backend.setFavorite({
    itemId: "en:word:volcano:noun:volcano",
    itemType: "WORD",
    favorite: true,
    scope: "GROUP",
    groupId: "grp-english",
  });
  await backend.hideItem({
    itemId: "en:word:volcano:noun:volcano",
    itemType: "WORD",
    scope: "GROUP",
    groupId: "grp-english",
  });
}
