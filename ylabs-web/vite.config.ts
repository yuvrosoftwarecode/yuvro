import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import path from "path";
import fs from "fs";
import { config as dotenvConfig } from "dotenv";

export default defineConfig(({ mode }) => {
  // Load standard Vite env files first
  const env = loadEnv(mode, process.cwd(), "");
  
  // Load custom secrets files based on DEPLOY_ENV environment variable
  // Supported: local, dev, prod
  const deployEnv = process.env.DEPLOY_ENV || env.DEPLOY_ENV || "local";
  const secretsFile = `.env.${deployEnv}-secrets`;
  
  const secretsPath = path.resolve(__dirname, secretsFile);
  if (fs.existsSync(secretsPath)) {
    console.log(`Loading secrets from: ${secretsFile}`);
    dotenvConfig({ path: secretsPath, override: true });
  } else {
    console.log(`⚠ Secrets file not found: ${secretsFile}`);
  }

  return {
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
