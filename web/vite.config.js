import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// VITE_APP=client (default) builds the client site, VITE_APP=admin builds the admin site.
const app = process.env.VITE_APP === "admin" ? "admin" : "client";

// Browser-side protection, added to the built page only: scripts run from this site alone, and the page can
// talk only to our own database address. Anything injected into the page cannot send data elsewhere.
const csp = () => {
  let env = {};
  return {
    name: "csp", apply: "build",
    configResolved(c) { env = c.env; },
    transformIndexHtml() {
      const api = new URL(env.VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "https://invalid.example").origin;
      const content = ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src https://fonts.gstatic.com", "img-src 'self' data:", `connect-src ${api}`, "base-uri 'none'", "form-action 'self'"].join("; ");
      return [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content }, injectTo: "head-prepend" }];
    },
  };
};

// index.html is the admin site's page; the client site gets its own entry, typeface and phone settings
const clientPage = () => ({
  name: "client-page",
  transformIndexHtml: { order: "pre", handler: (html) => html
    .replace("/src/main.jsx", "/src/client/main.jsx")
    .replace("אדוות - זימון תורים", "אדוות - קביעת טיפולים")
    .replace("initial-scale=1.0", "initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content")
    .replace('content="#0d5c9e"', 'content="#e4f2fa"')
    .replace("family=IBM+Plex+Sans+Hebrew:wght@400;500;600;700", "family=Assistant:wght@400;600;700") },
});

export default defineConfig({
  base: "./",
  plugins: [react(), csp(), ...(app === "client" ? [clientPage()] : [])],
  define: { "import.meta.env.VITE_APP": JSON.stringify(app) },
  build: {
    sourcemap: false,
    outDir: app === "admin" ? "dist/admin" : "dist",
    emptyOutDir: app !== "admin",
  },
});
