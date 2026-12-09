import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: ["src/index.ts"],
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    clean: true,
    outDir: "dist",
  },
  {
    entry: { "universal-backend-sdk": "src/browser-global.ts" },
    format: ["iife"],
    globalName: "UniversalBackendSDKBundle",
    minify: true,
    sourcemap: true,
    outDir: "dist",
    footer: {
      js: "if(typeof window!=='undefined'&&window.UniversalBackendSDKBundle){window.UniversalBackendSDK=window.UniversalBackendSDKBundle.UniversalBackendSDK;}",
    },
  },
]);
