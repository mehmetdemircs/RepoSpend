import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";

export async function startDemo() {
  const web = new URL("../apps/web/", import.meta.url);
  const { preview } = createRequire(new URL("package.json", web))("vite");
  const server = await preview({
    root: fileURLToPath(web),
    configFile: fileURLToPath(new URL("vite.demo.config.ts", web)),
    preview: { port: 0 },
  });
  return { server, origin: "http://127.0.0.1:" + server.httpServer.address().port };
}

export function launchBrowser() {
  const executablePath = process.env.REPOSPEND_WEBKIT;
  return executablePath ? webkit.launch({ executablePath }) : chromium.launch();
}
