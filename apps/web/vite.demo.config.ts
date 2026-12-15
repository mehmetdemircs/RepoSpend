import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { version } from "../../package.json";

const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
export default defineConfig({
  define: { __DEMO_VERSION__: JSON.stringify(version) },
  resolve: { alias: { "@repospend/core": file("../../packages/core/src/demo-entry.ts") } },
  plugins: [react(), {
    name: "public-demo",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === "./demo" && importer?.startsWith(file("./src/"))) return file("../server/src/demo/browser.ts");
    },
    transformIndexHtml(html) {
      return html.replace("<title>RepoSpend</title>", "<title>RepoSpend interactive demo · Middle-earth</title>")
        .replace("<head>", `<head>
    <meta name="robots" content="noindex,follow">
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'">`);
    },
    generateBundle(_, bundle) {
      for (const entry of Object.values(bundle)) {
        if (entry.type !== "chunk") continue;
        const forbidden = entry.code.match(/node:sqlite|node:fs|REPOSPEND_HOME|X-RepoSpend-Mode|__vite-browser-external/);
        if (forbidden) this.error("Static demo contains server-only code " + forbidden[0]);
        if (Object.keys(entry.modules).some(id => /\/apps\/server\/src\/(data|server|scan-worker)\.ts$/.test(id)))
          this.error("Static demo imported a local data source");
      }
    },
  }],
  build: { outDir: "demo-dist", chunkSizeWarningLimit: 1100 },
  preview: { host: "127.0.0.1", port: 3185, strictPort: true },
});
