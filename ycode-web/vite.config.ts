import { defineConfig, loadEnv } from "vite"
import react from "@vitejs/plugin-react"
import path from "path"
import fs from "fs"
import { config as dotenvConfig } from "dotenv"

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
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  optimizeDeps: {
    include: ['jspdf', 'lodash.merge', 'recharts'],
  },
  build: {
    commonjsOptions: {
      include: [/jspdf/, /lodash\.merge/, /node_modules/],
      transformMixedEsModules: true,
    },
    // Disable modulePreload polyfill inlining — prevents data:application/octet-stream MIME errors
    modulePreload: {
      polyfill: false,
    },
    // Split vendor chunks for better caching and faster initial load
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          ui: ['@radix-ui/react-dialog', '@radix-ui/react-dropdown-menu', '@radix-ui/react-tabs'],
          editor: ['@monaco-editor/react'],
          charts: ['recharts'],
          query: ['@tanstack/react-query'],
        },
      },
    },
    // Increase chunk size warning limit (monaco is large)
    chunkSizeWarningLimit: 1000,
  },
  server: {
    port: 3000,
    strictPort: true,
    host: "0.0.0.0",
    hmr: {
      protocol: "ws",
      host: "localhost",
      clientPort: 3000,
      overlay: true
    },
    watch: {
      usePolling: true
    },
  },
};
});
