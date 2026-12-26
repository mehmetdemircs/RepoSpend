# GitHub listing and screenshot transition

Match the listing and featured release to the version npm serves. Change them
only after the new package is verified there.

Suggested repository description

> Track AI coding tokens and estimated costs by Git repo across Codex, Claude Code, Copilot, Gemini CLI, Antigravity and OpenCode. Run locally with npx.

Website: https://repospend.com/

Keep existing relevant topics. Replace the generic `token` topic with `github-copilot`, then add `gemini-cli`, `antigravity` and `opencode` within the 20-topic limit. Check the live topic set before applying.

Use the matching website social card as the preview. Check the Value Index to Cost lab links and the weekly report on the sample site.

## Screenshot hosting order

The v0.4.1 README has ten relative links to `docs/screenshots/*.png`.
Removing those files from the default branch can break images on npm and
other pages that resolve them against that branch. Hosting the same filenames
on repospend.com does not redirect GitHub URLs. All 12 PNGs therefore stay in
the repository for now. The npm package leaves them out.

1. Host only the [versioned images](PUBLISHING.md#fictional-release-media) under
   `https://repospend.com/screenshots/v0.4.2/`. Verify every README image URL
   and keep the existing website image paths available.
2. After an authorized release, verify the package and rendered README on
   npm and GitHub before promoting the new gallery, copy and release links.
3. Remove the repository PNGs only in a later change, once the replacement
   README renders on npm and nothing in use still links to them.
