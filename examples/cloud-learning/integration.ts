import { UniversalBackendSDK } from "@ucb/sdk";

/**
 * Cloud Computing Learning Site Integration Example (AWS / OCI / Kubernetes / Terraform)
 */
export async function cloudLearningIntegrationExample(apiBaseUrl: string) {
  const backend = new UniversalBackendSDK({
    appId: "demo-cloud-learning",
    apiBaseUrl,
    locale: "zh-CN",
  });

  await backend.initialize();

  await backend.hideItem({
    itemId: "cloud:aws:network:direct-connect",
    itemType: "KNOWLEDGE",
    title: "AWS Direct Connect",
    scope: "LOCAL",
  });

  await backend.markMastered({
    itemId: "cloud:k8s:workload:deployment",
    itemType: "KNOWLEDGE",
    title: "Kubernetes Deployment",
    scope: "GLOBAL",
  });

  await backend.restoreItem({
    itemId: "cloud:aws:network:direct-connect",
  });
}
