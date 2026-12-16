import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { demoInputs } from "../server/src/demo/fixtures";
import { agentFilters, DemoGuide, demoMeta, demoOrigin, demoPages } from "./src/demo-pages";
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
      return html.replace("<head>", `<head>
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
  }, {
    name: "demo-documents",
    enforce: "post",
    generateBundle(_, bundle) {
      const index = bundle["index.html"];
      if (index?.type !== "asset") this.error("Missing demo template");
      const template = String(index.source);
      const pages = demoPages(demoInputs);
      for (const page of pages) {
        const { title, description, canonical } = demoMeta(page);
        const head = [
          createElement("title", { key: "title" }, title),
          createElement("meta", { key: "description", name: "description", content: description }),
          createElement("meta", { key: "robots", name: "robots", content: "index,follow" }),
          createElement("link", { key: "canonical", rel: "canonical", href: canonical }),
        ];
        if (page.path === "/") {
          head.push(createElement("meta", { key: "bing", name: "msvalidate.01", content: "7EFD30EF5787DC8BDC982094E3639D3F" }));
        }
        const source = template
          .replace(/<meta\s+name="description"[^>]*>/, "")
          .replace("<title>RepoSpend</title>", () => renderToStaticMarkup(head))
          .replace('<div id="root"></div>', () => `<div id="root">${renderToStaticMarkup(createElement(DemoGuide, { page, pages, initial: true }))}</div>`);
        if (page.path === "/") index.source = source;
        else this.emitFile({ type: "asset", fileName: page.path.slice(1) + ".html", source });
        if (page.path === "/agent-friction") this.emitFile({ type: "asset", fileName: "commands.html", source });
      }
      const urls = [...pages.map(page => demoMeta(page).canonical), ...agentFilters.map(item => demoOrigin + item.path)];
      this.emitFile({ type: "asset", fileName: "robots.txt",
        source: `User-agent: *\nAllow: /\nSitemap: ${demoOrigin}/sitemap.xml\n` });
      this.emitFile({ type: "asset", fileName: "sitemap.xml",
        source: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url><loc>${url.replaceAll("&", "&amp;")}</loc></url>`).join("\n")}
</urlset>\n` });
    },
  }],
  build: { outDir: "demo-dist", chunkSizeWarningLimit: 1100 },
  preview: { host: "127.0.0.1", port: 3185, strictPort: true },
});
