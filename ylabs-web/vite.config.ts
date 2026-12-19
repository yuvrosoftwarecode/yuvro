import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import path from "path";
import fs from "fs";
import { config as dotenvConfig } from "dotenv";

export default defineConfig(({ mode }) => {
  // DEPLOY_ENV controls which env files are loaded (local | dev | prod)
  // process.env.DEPLOY_ENV is set via Docker build arg or shell
  const deployEnv = process.env.DEPLOY_ENV || "local";

  console.log(`[vite] DEPLOY_ENV=${deployEnv}, mode=${mode}`);

  // Load only the files that match DEPLOY_ENV — ignore .env.local on dev/prod
  const envFiles = [
    `.env.${deployEnv}`,         // e.g. .env.dev
    `.env.${deployEnv}-secrets`, // e.g. .env.dev-secrets
  ];

  for (const file of envFiles) {
    const filePath = path.resolve(__dirname, file);
    if (fs.existsSync(filePath)) {
      console.log(`[vite] Loading: ${file}`);
      dotenvConfig({ path: filePath, override: true });
    } else {
      console.log(`[vite] Skipping (not found): ${file}`);
    }
  }

  // Build define map: inject VITE_* vars from process.env into import.meta.env
  // This overrides whatever Vite's own .env loader picks up (e.g. .env.local)
  const define: Record<string, string> = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (key.startsWith("VITE_")) {
      define[`import.meta.env.${key}`] = JSON.stringify(val);
    }
  }

  return {
    // Disable Vite's automatic .env file loading — we load manually above
    // based on DEPLOY_ENV so .env.local never overrides .env.dev or .env.prod
    envDir: path.resolve(__dirname, ".env-disabled"),
    define,
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
    tsconfigPaths(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "react-native": path.resolve(__dirname, "./src/lib/emptyStub.ts"),
      "react-native-fs": path.resolve(__dirname, "./src/lib/emptyStub.ts"),
    },
    dedupe: [
      "@lezer/common",
      "@lezer/highlight",
      "@lezer/lr",
      "@codemirror/state",
      "@codemirror/view",
      "@codemirror/language",
      "@uiw/react-codemirror",
    ],
  },
  optimizeDeps: {
    include: ["recharts", "alasql", "mingo", "jspdf", "xlsx"],
    exclude: [
      "@uiw/react-codemirror",
      "@codemirror/lang-python",
      "@codemirror/lang-java",
      "@codemirror/lang-html",
      "@codemirror/lang-markdown",
      "@codemirror/lang-sql",
      "@codemirror/lang-javascript",
      "@codemirror/lang-css",
      "@codemirror/lang-json",
      "@codemirror/lang-cpp",
      "@uiw/codemirror-theme-vscode",
      "@codemirror/view",
      "@codemirror/state",
      "@codemirror/language",
      "@lezer/common",
      "@lezer/highlight",
      "@lezer/lr",
    ],
  },
  build: {
    modulePreload: {
      polyfill: false,
    },
    rollupOptions: {
      external: ["react-native-fs", "react-native"],
    },
    chunkSizeWarningLimit: 1000,
  },
  server: {
    port: 3000,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: ["dev.yuvrolabs.com", "localhost"],
    hmr: {
      protocol: "ws",
      host: "localhost",
      clientPort: 3002,
      overlay: true,
    },
    watch: {
      usePolling: true,
    },
  },
  preview: {
    port: 3000,
    strictPort: true,
    host: "0.0.0.0",
  },
  nitro: {
    output: {
      dir: '.output',
    },
  },
};
});
