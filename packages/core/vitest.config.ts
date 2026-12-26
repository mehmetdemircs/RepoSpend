import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Scans write a parse cache. Tests keep theirs out of the developer's own RepoSpend folder.
export default defineConfig({ test: { env: { REPOSPEND_HOME: path.join(os.tmpdir(), "repospend-core-tests") } } });
