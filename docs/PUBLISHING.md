# Publishing

These notes are for RepoSpend maintainers.

## Before Publishing

We recommend Node.js 24 for development and release checks. If you use Node.js
22.12 or 23.0–23.3, set `NODE_OPTIONS=--experimental-sqlite` in your shell
before running the development server or tests from source. The published CLI
handles this automatically.

Run the release checks from the repository root:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
node scripts/test-packed.mjs
pnpm test:e2e
pnpm build:demo
pnpm test:demo
npm publish --dry-run
```

Make sure `package.json` and the workspace package versions match the intended
release version.

## Browser demo

Run `pnpm preview:demo` after the build to serve the static dashboard at
`http://localhost:3185`. The browser tests use a separate ephemeral loopback port
and use Playwright Chromium by default. For an installed Playwright WebKit build, set `REPOSPEND_WEBKIT` to its absolute launcher path. Only `apps/web/demo-dist/` belongs on the demo
host. Keep the local Fastify server, repository checkout and user data off that
host. Serve the generated HTML files at their extensionless paths before the
SPA fallback. Preserve repository paths and disable injected analytics.

The static export includes robots.txt and a sitemap for every report, settings,
fictional repository and session. Older comparison sessions keep
`?range=last14` in links, canonicals and the sitemap. The Claude Code and Codex
examples remain linked and filterable at `/agents?source=claude` and
`/agents?source=codex`. Both canonicalize to `/agents` before and after JavaScript
runs and stay out of the sitemap. Other valid filter combinations remain
indexable and keep their rendered query URLs.

Each path serves one HTML file with Open Graph and X large card metadata.
The dashboard updates sharing details and canonicals on navigation, including
Back and Forward. The 1200 × 588 image at `https://repospend.com/og-image.png`
is for social crawlers. The demo makes no request for it.

Invalid date ranges and unknown agent, app,
repository or model filter values get noindex and the base canonical. The legacy /commands link resolves to /agent-friction.
Unknown navigation paths can receive the overview HTML with HTTP 200 under the
SPA fallback. After JavaScript runs they show a missing-page message with
noindex and no canonical. Check both raw and rendered responses on the host.

The npm tag workflow does not deploy the demo or the marketing site.
Before pushing the release branch or tag, complete these steps in order.

1. Publish only the reviewed static output to `demo.repospend.com` with HTTPS
   and the routing and privacy settings above.
2. In fresh tabs, open `/`, `/#by-agent`, `/capacity`, `/cost-lab`,
   `/agents?source=claude`, `/repos/demo/middle-earth/one-ring-infra`
   and `/sessions/lotr-session-001`. Check the sample data, hard reloads and
   network activity. Only static files should load.
3. **Host the images before publishing the README or tagging npm.** Deliver the
   reviewed version directory on repospend.com while keeping the featured
   release unchanged. Check every absolute README media URL over HTTPS for
   status 200, correct content type, dimensions and matching bytes. A local
   build cannot prove hosting. Stop if any file is missing. Preserve older
   directories and unversioned URLs for existing package READMEs.
4. After the demo and media checks pass, proceed with the separately authorized
   release. Verify the published package before announcing it on the website.

## Fictional release media

After `pnpm build:demo` and `pnpm test:demo`, run from the application root.

```bash
pnpm media:capture
pnpm media:producthunt
```

Both commands use ignored `marketing/v<package version>/` by default. For a
repeat, set `REPOSPEND_MEDIA_DIR` to the same fresh directory for both commands.
Capture starts a temporary static Vite preview. It blocks API and external
requests. Never substitute a personal dashboard. Check that the demo version
matches the candidate, every table contains results, all three simulator
rows have coverage, the Markdown preview is open and mobile is readable.
Review all six tour frames and the silent WebM. The Product Hunt images,
thumbnail, gallery GIF, HTML and video stay in the local `producthunt/` folder.

Copy only the reviewed top-level PNGs and GIF to the companion website’s
`public/screenshots/v0.4.2/`, the directory this README links to. Back up any previous set
first. Match the website’s `screenshotDir`, alt text and captions to the
captures. Use absolute `https://repospend.com/screenshots/v0.4.2/` URLs in
the README. Keep screenshots out of the npm files list. Leave `docs/screenshots/*.png` in the repository until the [hosting order](github-discovery.md#screenshot-hosting-order) allows removing them. Run website
`pnpm validate:standard` and check the default build before handoff.

## GitHub discovery suggestions

For a future authorized update, point About at https://repospend.com/ and
consider “Local dashboard for AI coding tokens and estimated API-equivalent
cost by Git repository, session and model.” Suggested topics include
`codex`, `claude-code`, `github-copilot`, `gemini-cli`, `opencode`,
`token-usage` and `local-first`. Check the social preview and the rendered
README on GitHub and npm after hosting. Keep release claims tied to the
published package.

## Version Bump

If the version has not already been bumped, update it before committing the
release:

```bash
pnpm version patch --no-git-tag-version
```

For a specific version:

```bash
pnpm version 0.0.3 --no-git-tag-version
```

Review the changed package files before committing.

## Tag And Push

After committing the release, create the matching Git tag and push both `main`
and the tag:

```bash
git tag v0.0.3
git push origin main v0.0.3
```

The publish workflow runs when a `v*.*.*` tag is pushed. After npm publishes
successfully, the workflow also creates a GitHub release for the tag using the
matching section from `CHANGELOG.md`. For example, tag `v0.0.4` uses the
`## 0.0.4` changelog section.

## npm Trusted Publishing

The npm package `repospend` must have Trusted Publishing configured for:

- GitHub repository: `mehmetdemircs/RepoSpend`
- Workflow file: `.github/workflows/publish.yml`
- npm workflow filename setting: `publish.yml`

No `NPM_TOKEN` is required when Trusted Publishing is configured correctly.
