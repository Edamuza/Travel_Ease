import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Tauri sets TAURI_DEV_HOST when running on a physical device so the phone can
// reach the dev server over the LAN.
const tauriDevHost = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
// `--mode app` = Tauri app build (ADR 0006); everything else = website build.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  // Don't hide Rust errors behind Vite's screen clear during `tauri dev`
  clearScreen: mode !== "app",
  // The build target comes from the mode, so a missing .env.app can't produce a web build by accident
  define: mode === "app" ? { "import.meta.env.VITE_BUILD_TARGET": JSON.stringify("app") } : {},
  // Base path for assets (use "/" for root deployment)
  base: "/",
  build: {
    // Output directory (Vercel expects "dist"; Tauri reads "dist-app")
    outDir: mode === "app" ? "dist-app" : "dist",
    // Generate source maps for debugging (disable in prod if needed)
    sourcemap: false,
    // Ensure clean builds
    emptyOutDir: true,
    // Increase warning limit (Leaflet maps are inherently large ~700KB)
    chunkSizeWarningLimit: 750,
    // Manual chunk splitting for better caching and smaller initial load
    rollupOptions: {
      output: {
        manualChunks: {
          // Core React libraries
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          // Map libraries (large)
          'vendor-leaflet': ['leaflet', 'react-leaflet', 'leaflet-routing-machine'],
          // Data fetching
          'vendor-query': ['@tanstack/react-query'],
          // Form handling
          'vendor-forms': ['react-hook-form'],
          // Supabase auth
          'vendor-supabase': ['@supabase/supabase-js'],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: mode === "app",
    host: tauriDevHost || false,
    hmr: tauriDevHost ? { protocol: "ws", host: tauriDevHost, port: 5183 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
    // Dev proxy for local development only
    // In production, Vercel rewrites handle /api/* routing
    proxy: {
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
    },
  },
  preview: {
    // Preview server port for testing production builds locally
    port: 4173,
  },
  optimizeDeps: {
    include: ["lucide-react"],
  },
}));
