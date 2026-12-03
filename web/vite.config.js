import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// VITE_APP=client (default) builds the client site, VITE_APP=admin builds the admin site.
const app = process.env.VITE_APP === "admin" ? "admin" : "client";

export default defineConfig({
  base: "./",
  plugins: [react()],
  define: { "import.meta.env.VITE_APP": JSON.stringify(app) },
  build: {
    sourcemap: false,
    outDir: app === "admin" ? "dist/admin" : "dist",
    emptyOutDir: app !== "admin",
  },
});
