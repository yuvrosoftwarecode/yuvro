import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import fs from "fs";
import { config as dotenvConfig } from "dotenv";

export default defineConfig(({ mode }) => {
  // DEPLOY_ENV controls which env files are loaded (local | dev | prod)
  const deployEnv = process.env.DEPLOY_ENV || "local";

  console.log(`[vite] DEPLOY_ENV=${deployEnv}, mode=${mode}`);

  const envFiles = [
    `.env.${deployEnv}`,
    `.env.${deployEnv}-secrets`,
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
  plugins: [react()],
  // Disable Vite's automatic .env loading — we load manually based on DEPLOY_ENV
  envDir: path.resolve(__dirname, ".env-disabled"),
  define,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  optimizeDeps: {
    include: ['recharts', 'lodash.merge'],
  },
  build: {
    commonjsOptions: {
      include: [/lodash\.merge/, /node_modules/],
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
          query: ['@tanstack/react-query'],
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },
  server: {
    port: 3000,
    host: "0.0.0.0",
    proxy: {
      '/media': {
        target: 'http://ycampus-backend:8000',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://ycampus-backend:8000',
        changeOrigin: true,
      }
    },
    hmr: {
      clientPort: 3001,
      overlay: true
    },
    watch: {
      usePolling: true
    },
  },
};
});

