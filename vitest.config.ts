import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**"],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
  resolve: {
    alias: {
      "@ucb/shared-types": path.resolve(__dirname, "packages/shared-types/src/index.ts"),
      "@ucb/validation": path.resolve(__dirname, "packages/validation/src/index.ts"),
      "@ucb/auth-core": path.resolve(__dirname, "packages/auth-core/src/index.ts"),
      "@ucb/mail-provider": path.resolve(__dirname, "services/mail-provider/src/index.ts"),
      "@ucb/sdk": path.resolve(__dirname, "packages/sdk/src/index.ts"),
      "@ucb/api": path.resolve(__dirname, "services/api/src/index.ts"),
    },
  },
});
