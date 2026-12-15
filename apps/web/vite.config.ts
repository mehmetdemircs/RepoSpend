import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), {
    name: "sample-week",
    apply: "serve",
    transformIndexHtml(html) {
      return process.env.REPOSPEND_DEMO_DATA === "lotr"
        ? html.replace("<html ", `<html data-demo-now="${Date.parse("2026-12-15T23:59:59.999Z")}" `) : html;
    },
  }],
  build: {
    chunkSizeWarningLimit: 800,
  },
  server: {
    host: "127.0.0.1",
    port: 2005,
    proxy: {
      "/api": "http://127.0.0.1:4318",
    },
  },
});
