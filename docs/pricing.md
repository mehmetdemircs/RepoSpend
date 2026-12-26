# Pricing

RepoSpend estimates API-equivalent cost from a local pricing table. The bundled defaults live in `packages/core/src/pricing.ts`, and the dashboard Settings page saves local overrides to `~/.repospend/pricing.json`.

The bundled table is seeded from public OpenAI, Anthropic, Google, and GitHub Copilot model references and is expressed as USD per 1M tokens. Pricing changes over time, so treat RepoSpend costs as API-equivalent estimates rather than invoice-grade accounting.

### December 22, 2026 snapshot (0.4.1)

Claude Opus 5.6 (`claude-opus-5-6`) and Sonnet 5.6 (`claude-sonnet-5-6`) use the same Standard rates as 5.5, in USD per 1M tokens:

| Model | Input | Cache reads | 5-minute writes | 1-hour writes | Output |
|---|---|---|---|---|---|
| Claude Opus 5.6 | $4 | $0.20 | $5 | $8 | $20 |
| Claude Sonnet 5.6 | $2 | $0.10 | $2.50 | $4 | $10 |

Dated snapshots and provider-prefixed IDs resolve to these cards. Source: [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), checked December 22, 2026.

**Opus 5.6 fast mode.** The published $8 input / $40 output rate applies only on Anthropic-managed Google Cloud. Local transcripts do not show where a request ran, so RepoSpend never assigns it: fast turns stay unpriced and the session shows a known subtotal. The rates are bundled as the reference card `claude-opus-5-6-fast-mode-google-cloud`. If your fast turns ran there, add `claude-opus-5-6-fast-mode` in Settings with those rates.

**Sonnet 4.5 and Sonnet 4 above 200K.** Anthropic priced Sonnet 4.5 and Sonnet 4 requests with more than 200,000 input tokens at a legacy long-context rate, for the whole request. Cache reads and writes count toward the 200,000.

| Sonnet 4.5 or 4 request | Input | Cache reads | 5-minute writes | 1-hour writes | Output |
|---|---|---|---|---|---|
| Up to 200K input | $3 | $0.30 | $3.75 | $6 | $15 |
| Above 200K input (`claude-sonnet-4-5-long-context`) | $6 | $0.60 | $7.50 | $12 | $22.50 |

- Applies to `claude-sonnet-4-5` and `claude-sonnet-4`, their dated snapshots and provider-prefixed IDs. Both use the one long-context card. Each request is judged by its own size, never by the session total. Usage without request sizes stays at the lower rate and is flagged.
- Does not apply to GitHub Copilot, which published no such tier, or to Sonnet 4.6 and later, which cost the same at every size.
- These are global rates. Regional endpoints cost 10% more, and local records do not show the endpoint, so RepoSpend never adds that.
- Both models are retired from the Claude API, so `pricing-data.json` marks them `historicalOnly`: they price recorded usage, and the website calculator does not offer them.
- Sources, checked December 26, 2026: the current Claude pricing page no longer lists this tier, so the rates come from its [January 13, 2026 archive](https://web.archive.org/web/20260113151612/https://platform.claude.com/docs/en/about-claude/pricing). [Google Cloud partner pricing](https://cloud.google.com/model-garden/partner-models/pricing) lists regional Sonnet 4.5 rates at exactly 1.1 times these. Google starts its long rate at 200,000 tokens rather than above it; RepoSpend follows Anthropic.

**Dated changes.** Current rates pick up published dated changes to bundled rows on their start date (UTC), without an update. The next one is the January 12, 2027 Gemini 4 cache-write charge on the direct API; GitHub Copilot requests are excluded. Historical pricing goes by each request's date instead, so usage before January 12 stays free of that charge. Rows you saved never switch. A clock set before the review date uses the reviewed rates.

**Overdue reviews.** Settings and `repospend doctor` show a notice when the installed rates were reviewed more than 45 days ago or a promotion recheck is due. The notice is worked out offline.

**What-if cache lifetimes.** A replay keeps the recorded cache writes. When the target card has no rate for the recorded lifetime, RepoSpend uses the shortest published lifetime that lasts at least as long, else the longest one, else the general write rate, else plain input. The simulator lists each substitution and how the baseline and target requests are priced.

### Gemini Helium

`gemini-helium` uses the Gemini API Standard card: $1.50 input, $0.075 cached input and $7.50 output (including thinking) per 1M tokens, with a unified 1,048,576-token window (65,536 output tokens by default, up to the full window). Antigravity records it as `gemini-4-helium`, often with `-low`, `-medium`, `-high` or `-xhigh` effort suffixes; those IDs price exactly on the same card, and Settings edits go to `gemini-helium`. Near matches such as `gemini-helium-lite` stay unknown. The caching guide lists a 4,096-token minimum but no explicit caching, and the January 12, 2027 paid cache-write change names Gemini 4 models only, so RepoSpend assumes no cache-write rate and no dated change for Helium. Recheck both pages if Google clarifies. The pricing drift check now also reads unnumbered Google IDs; Decision, Embedding, Omni, Robotics ER, Nano Banana and Live models are treated as non-coding.

### Models you run yourself

A blank or zero rate means the price is unknown. To count a local model as $0, open **Settings → Pricing** and choose **I run {provider} myself: count it as $0** beside it. RepoSpend offers this only for known local servers such as Ollama, LM Studio, llama.cpp and vLLM, because other providers may bill you. This saves a row such as `ollama/qwen3-coder:30b` with `localZero: true`. For a local server with a custom name, add that row to `~/.repospend/pricing.json` yourself. It applies only to requests recorded with that provider and model. A Codex session that changes provider is priced turn by turn. The same model from another provider keeps its own rate, and OpenAI, Anthropic, Google, OpenRouter and GitHub Copilot can't be set this way. Coverage shows these requests as **Free**. Typing a rate or removing the row undoes the choice.

### Models offered in Cost lab

`latestModels` in `packages/core/src/pricing.ts` lists the newest model of each current family. Update it whenever a model card is added. Cost lab offers this list plus any card you added or changed. Older cards still price recorded and historical usage, and the API still accepts them as `whatIf` targets.

### OpenCode free models

Ten models that OpenCode lists at $0 for input, cache reads and output are priced at $0, but only for OpenCode requests whose recorded provider is `opencode` and whose model ID matches exactly. The same ID from another provider, a routed `provider/model` ID, a near match such as a different suffix or version, and any request with cache writes (no listed rate) stay unknown. A usable rate you set for the exact ID in Settings takes precedence. The list is kept apart from the paid rate table and `docs/pricing-data.json`; the sourced copy is `docs/opencode-free-models.json`, and a core test keeps it in sync with `OPENCODE_FREE_MODELS` in `packages/types`. Cost lab shows these requests as **Free**, Settings shows **Free on OpenCode** instead of a missing price, and sessions carry a **Free model** note.

### December 12, 2026 snapshot (0.2.0)

Rates were rechecked against provider documentation on December 12, 2026. In 0.2.0 the default table was this reviewed snapshot ("current") and did not switch prices from the machine clock; since 0.4.1 published dated changes apply from their start date.

| Change | Rates (USD per 1M: input / cache read / 30m or 5m write / 12h write / output) |
| --- | --- |
| New `gpt-6.3-astra` (released December 11, default in Codex CLI 0.177.3) | $8 / $0.40 / $10 / $20 / $40; above 272K input per request $16 / $0.80 / $20 / $40 / $60. Limits: 922K input, 128K output, 1.05M shared window |
| GPT-5.6 Sol and `gpt-5.6` after the promotion ended November 30 | $5 / $0.50 / $6.25 / $12.50 / $30; above 272K $10 / $1 / $12.50 / $25 / $45 |
| GitHub Copilot GPT-5.6 Sol (`gpt-5.6-sol-copilot`, Copilot requests only) | $4 / $0.40 / $5 (no TTL split) / – / $20; above 272K $8 / $0.80 / $10 / – / $30 |
| GitHub Copilot GPT-5.6 Luna | Direct rates, but the long-context card applies above 200K input on Copilot (272K on the direct API) |
| GitHub Copilot Grok 4.5, 4.6, 4.7 | $2 / $0.50 / – / – / $6; above 200K `grok-4.x-long-context` $4 / $1 / – / – / $12 |
| Gemini 4 Argon and Carbon from December 1 | $4 / $0.20 / – / – / $20 (introductory $2 / $0.10 / $10 through November 30) |

**Copilot cards are selected by source.** Requests recorded by the GitHub Copilot adapter use Copilot's published card where it differs (`gpt-5.6-sol-copilot`, the 200K Luna threshold). Direct API rows for the same model are not changed, so Codex usage of GPT-5.6 Sol is priced at OpenAI's direct rates.

**Optional historical pricing.** The dashboard can recalculate locally with the rates in effect on each request's date. Bundled rows switch by date; rows you edited or added in Settings stay as you saved them. Requests without a recorded time use current rates and are flagged. Dated history covers the GPT-5.6 Sol promotion (through November 30, 2026), Gemini 4 Argon and Carbon introductory rates (through November 30, 2026), and these published future changes:

- From January 12, 2027, direct Gemini API cache writes for Gemini 4 models become paid at 1.25× input with a 5-minute default minimum lifetime; reads stay at 5% of input. GitHub Copilot has not announced a matching fee, so Copilot requests are not charged it. Sources: [Gemini API pricing](https://aistudio.google.com/docs/pricing), [Gemini 4 caching pricing changes](https://aistudio.google.com/docs/caching#gemini-4-caching-pricing-changes).
- From May 17, 2027, GitHub Copilot MAI Code 2 and MAI Code 2 Flash prices double.

GitHub Copilot Gemini 3.6, 3.7 and 3.8 Flash promotional rates run through December 31, 2026; the follow-up rates were not published, so RepoSpend keeps the promotional card and the freshness check asks for a recheck on January 1, 2027.

**Coverage.** Each priced request is labeled `exact` (bundled card for that model), `inherited` (nearest older version or family card), `override` (a row you edited or added), `partial` (priced with an assumption such as short-context rates for an unknown request size) or `unknown` (no usable rate). Cost lab shows the last three as Custom rate, Assumed rate and Unpriced. A model with both priced and unpriced requests reads **Partly priced**, and its cost is the known subtotal. Sessions that record only a token total keep their tokens and count as unpriced.

**Reviewed dataset and checks.** [`pricing-data.json`](pricing-data.json) is the reviewed public copy of the rates shared with the RepoSpend website calculator: source URLs, review date, effective periods, cache-write lifetimes, long-context thresholds and golden workloads with expected totals. Tests in both projects price the same workloads and must match. `node scripts/check-pricing-data.mjs` validates the file in CI; a daily workflow adds `--freshness --drift` to flag a stale review, a due promotion recheck, a published rate that differs from the reviewed one for the same model ID (OpenAI, Claude, Gemini API and GitHub Copilot tables), or a provider pricing page (OpenAI, Claude, Gemini API) listing a coding model without a bundled card. Verified non-coding specialist editions (OpenAI Cyber, Rosalind, Legal and Healthcare configurations; Gemini Live, translation, speech and image models) are excluded by name in the script. A page that cannot be read, or that lists no current model ids, fails the check instead of reporting no drift.

The October 27, 2026 update adds the GPT-6.1 Terra card and OpenAI's 30-minute and 12-hour cache-write rates, and checks Claude Haiku 5.5, Sonnet 5.5, Fable 5.1, Mythos 5.1, and Gemini 4 Argon against provider documentation. The GPT-6.1 Sol card was checked on September 29; the other bundled defaults retain the September 28 snapshot. Defaults use published Standard API prices. Sonnet 5.5 cache reads fell from $0.20 to $0.10 per 1M tokens on October 7; its $2 input, $10 output, $2.50 5-minute writes, and $4 1-hour writes are unchanged. Sonnet 5 retains its $0.20 cache-read rate.

### November 21, 2026 snapshot

OpenAI GPT-6.2 Astra and Sol have separate Standard cards. Values are USD per million tokens. Above 272,000 input tokens, the whole request uses 2× input and cache prices and 1.5× output prices.

| Model | Input | Cache reads | 30m writes | 12h writes | Output |
| --- | ---: | ---: | ---: | ---: | ---: |
| GPT-6.2 Astra | $8 | $0.40 | $10 | $20 | $40 |
| GPT-6.2 Sol | $2 | $0.10 | $2.50 | $5 | $10 |

Claude Fable 5.2 and the restricted-availability Mythos 5.2 use $8 input, $0.20 cache reads, $10 5-minute writes, $16 1-hour writes and $40 output. Transcript-recorded Fast uses twice those rates. OpenAI Fast and Ultrafast modifiers are outside the bundled Standard estimate.

Copilot coverage also includes Gemini 4 Carbon, Neon and Hydrogen, and MAI Code 2 and 2 Flash. Carbon and Argon introductory rates ended November 30; the December 12 snapshot uses the $4 input, $0.20 cached input and $20 output card.

Sources are [OpenAI pricing](https://developers.openai.com/api/docs/pricing), [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), and [GitHub Copilot pricing](https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing).

### Claude Haiku 5.5 and request-length pricing

All rates are USD per 1M tokens, using Anthropic's global Standard API prices:

| Prompt length per request | Input | Cache reads | 5m writes | 1h writes | Output |
| --- | ---: | ---: | ---: | ---: | ---: |
| Up to and including 100,000 tokens | $0.10 | $0.01 | $0.125 | $0.20 | $0.50 |
| Over 100,000 tokens | $0.50 | $0.05 | $0.625 | $1 | $2.50 |

Prompt length includes uncached input, cache reads, and cache writes. The higher rates apply to the whole qualifying request, not just tokens above 100K. Multiple short requests keep the lower rates even when combined session input exceeds 100K. Claude's deduplicated usage events and Copilot chat/inference records are priced individually, then their unrounded costs are summed before rounding the session estimate once.

Settings exposes `claude-haiku-5-5` for the lower tier and `claude-haiku-5-5-long-context` for the higher tier. The latter is a RepoSpend rate card, not a provider model ID; both can be edited separately. The higher-tier card appears with used Haiku models. Editing an inherited Haiku snapshot updates the shared base card and retains automatic tier selection. Use Add model to intentionally create an exact custom snapshot with flat rates; such overrides remain authoritative. Haiku usage without a known request length (including aggregate-only Copilot, Codex, or experimental Cursor totals) stays unpriced unless an explicit custom flat snapshot card or recorded Cursor cost is available. Pricing triage distinguishes missing request lengths from missing rates and exposes any unpriced auxiliary request models. Unknown fast-mode cards remain unpriced.

By default these are current API-equivalent rates applied to the selected usage window. Optional historical pricing only switches rows with a published dated change; the Sonnet reduction has no bundled start date, so it does not claim that pre-October 7 API requests were billed at the new price. Sources: [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing), [October 7 announcement](https://www.anthropic.com/claude-haiku-5-5).

### Gemini 4 Argon and Carbon

`gemini-4-argon` and `gemini-4-carbon`, including Copilot-prefixed/suffixed aliases, use $4 input, $0.20 cached input, and $20 output (including thinking) per 1M tokens from December 1, 2026. The introductory $2 / $0.10 / $10 rates through November 30 are kept for optional historical pricing. There is no cache-write charge in the current snapshot; direct API writes become paid from January 12, 2027 (see above). Bundled rows follow published dated changes from their start date (see the December 22 snapshot); rows you saved do not. Sources: [Gemini API pricing](https://aistudio.google.com/docs/pricing), [Gemini API caching](https://aistudio.google.com/docs/caching).

GPT-6 Astra, Sol, and Luna use OpenAI's Standard short-context rates. Their long-context requests above 272,000 input tokens use different rates, applied per request when local records carry request sizes (Codex per-turn and Copilot per-request usage); aggregate-only usage stays at short-context rates and is flagged with an `assumed_short_context_rates` warning instead of guessing a tier. Fast, batch, and regional processing can also differ from these defaults. RepoSpend keeps the result labeled as an API-equivalent estimate.

The GPT-5.x Standard cards carry the same per-request 272K threshold: GPT-5.6 Sol ($10 input / $1 cache read / $12.50 30m and $25 12h writes / $45 output), GPT-5.6 Terra ($4 / $0.40 / $5 and $10 / $18), GPT-5.6 Luna ($0.40 / $0.04 / $0.50 and $1 / $1.80), GPT-5.5 ($10 / $1 / $45), GPT-5.5 Pro ($60 / $270, no published cache rates), GPT-5.4 ($5 / $0.50 / $22.50), and GPT-5.4 Pro ($60 / $270, no published cache rates) each expose an editable `-long-context` card. GPT-5.4 mini and nano have no published long-context tier and stay flat at every request size. The same semantics apply as GPT-6/6.1: a request over 272,000 input tokens reprices at 2x input/cache rates and 1.5x output rates, an intentional custom flat base card stays flat unless the long-context card is also edited, and unknown request lengths use short-context rates with an assumption warning.

### GPT-6.1 Sol (September 29, 2026)

The explicit `gpt-6.1-sol` card uses $2 input, $0.10 cached input, $2.50 cache writes, and $10 output/reasoning per 1M tokens, verified against [OpenAI's model reference](https://developers.openai.com/api/docs/models/gpt-6.1-sol) on September 29. GPT-6 Sol remains separate at $0.20 for cached input. Case-insensitive and Copilot-prefixed IDs resolve to the same card; terminal snapshot dates preserve the model generation. Snapshot support is defensive parsing, not a claim that OpenAI publishes those snapshot IDs. Custom exact-ID overrides continue to take precedence.

Above 272K input tokens per request, GPT-6.1 Sol's Standard rates become $4 input, $0.20 cached input, $5 cache writes, and $15 output per 1M tokens, selected per request through the `gpt-6.1-sol-long-context` card (a RepoSpend rate card, not a provider model ID). Fast costs twice Standard; Batch and Flex cost half Standard. Requests without a recorded size use short-context rates with an assumption note; sessions whose saved table lacks the long-context card fall back to base rates and are flagged with `missing_long_context_pricing`. See the [GPT-6.1 Sol pricing and Codex tracking guide](https://repospend.com/guides/gpt-6-1-sol-pricing) for a worked example.

### GPT-6.1 Terra (October 26, 2026)

The explicit `gpt-6.1-terra` card uses $1 input, $0.05 cached input, $1.25 30-minute cache writes, $2.50 12-hour cache writes, and $5 output/reasoning per 1M tokens, verified against [OpenAI's model reference](https://developers.openai.com/api/docs/models/gpt-6.1-terra) on October 27. Above 272K input tokens per request the whole request reprices at 2x input/cache rates and 1.5x output rates through the editable `gpt-6.1-terra-long-context` card. Terra does not inherit the older GPT-5.6 Terra rates; custom exact-ID overrides continue to take precedence.

Claude Fable 5.1 and Mythos 5.1 retain their predecessor's base rates but have lower cache-read pricing. Claude Opus 5.5 has its own lower base and cache rates. These model rows use Anthropic's global Standard rates.

OpenAI reduced GPT-5.6 pricing effective July 30, 2026. RepoSpend uses $2 input and $12 output per 1M tokens for Terra, and $0.20 input and $1.20 output for Luna. Cached input remains 90% below the uncached input rate, and cache writes are billed at 1.25x the uncached input rate, so Luna's bundled cache-write rate is $0.25 per 1M tokens.

GPT-5.6 Sol and its `gpt-5.6` alias use $5 input, $0.50 cached input, $6.25 30-minute and $12.50 12-hour cache writes, and $30 output/reasoning per 1M tokens since the promotion ended on November 30, 2026. The promotional $4 / $0.40 / $5 / $20 card is used for optional historical pricing of requests through November 30, and GitHub Copilot requests keep Copilot's own $4 / $20 card. Intentionally saved sparse overrides remain unchanged.

Gemini 3.6, 3.7, and 3.8 Flash use GitHub Copilot promotional rates through December 31, 2026. MAI-Code-1.1-Flash, Grok 4.5–4.7, and Kimi K3 have explicit Copilot reference cards. Grok requests above 200K input tokens reprice the whole request on the editable `grok-4.x-long-context` cards.

Claude transcript `usage.speed: "fast"` selects a fast-mode card per model and speed bucket, preserving accurate estimates for mixed-speed sessions. Opus 5.6 fast turns stay unpriced unless you add a rate (see the December 22 snapshot). Opus 5.5 uses $8 input / $40 output, and Opus 5 uses $10 / $50; caching multipliers apply. Unknown fast cards remain unpriced with a visible warning. [Anthropic's current pricing documentation](https://platform.claude.com/docs/en/about-claude/pricing) states that Opus 4.6 ignores fast speed and uses Standard pricing. Regional and account modifiers are not applied.

The Settings page persists only custom or intentionally edited model rows. This lets future bundled rate updates flow through automatically. Older full pricing files are migrated for the GPT-5.6 Terra and Luna reductions when they still contain the previous bundled rates.

Some GitHub Copilot model rows are hosted or fine-tuned vendor models such as Raptor mini, MAI-Code-1-Flash, and Kimi K2.7 Code. RepoSpend prices those rows from GitHub's public per-token table as API-equivalent estimates, not as a Copilot invoice.

For Claude models, RepoSpend uses Anthropic's cache-write TTL split when local
Claude Code usage reports expose it. Tokens recorded under
`cache_creation.ephemeral_5m_input_tokens` use the 5-minute cache-write rate, and
tokens recorded under `cache_creation.ephemeral_1h_input_tokens` use the 1-hour
cache-write rate. If a source only exposes the older aggregate
`cache_creation_input_tokens` field, RepoSpend prices those writes at the
5-minute rate, Claude's default lifetime, and the session is flagged because
the split is unknown. Earlier versions used the 1-hour rate for unsplit writes.

For OpenAI models, RepoSpend uses the TTL split recorded in
`usage.cache_write_tokens_details` (or the nested
`input_tokens_details.cache_write_tokens_details` shape): `ttl_30m_tokens` use
the 30-minute cache-write rate and `ttl_12h_tokens` use the 12-hour rate. Writes
without a TTL breakdown use the generic cache-write rate, which equals the
30-minute rate on bundled OpenAI cards.

Each model can define:

- input tokens
- 5-minute cache write input tokens (Claude)
- 1-hour cache write input tokens (Claude)
- 30-minute cache write input tokens (OpenAI)
- 12-hour cache write input tokens (OpenAI)
- generic cache write input tokens for sources without a TTL split
- cached input tokens
- output tokens
- reasoning output tokens

RepoSpend prices each bucket once. `inputTokens` is normalized as total input,
including cache reads and cache writes when those are present, so the pricing
formula first subtracts cache sub-buckets from billable input and then applies
their cache-specific rates. This is why RepoSpend token totals can be lower than
tools that add cache reads/writes as separate "total token" columns while still
producing comparable API-equivalent cost.

Reasoning output is also priced once. For Codex records where raw
`output_tokens` includes `reasoning_output_tokens`, RepoSpend subtracts reasoning
from visible output before storing and pricing both buckets. If a comparison tool
shows output inclusive of reasoning and also prices reasoning separately, its
cost will be higher because reasoning is counted twice.

This is a known reason RepoSpend Codex API-equivalent cost can be lower than a
tool whose output bucket remains inclusive of reasoning while also exposing a
separate reasoning bucket. Compare visible output and reasoning separately before
treating a cost delta as a pricing-table problem.

See [token-accounting.md](token-accounting.md) for the detailed comparison model.

This can differ from tools or older `ccusage` versions that price all Claude
cache creation tokens with one cache-write rate. A single-rate calculation can
understate sessions that mostly used Anthropic's 1-hour cache writes or overstate
sessions that mostly used 5-minute cache writes. RepoSpend prices the buckets
recorded in the local Claude transcript instead of forcing every cache write into
one column.

When an exact model id is not present in the pricing table, RepoSpend first tries the closest older version in the same model tier, then conservative family matching for known provider naming patterns. For example, a nearby newer Claude Opus 4.x or GPT 5.x variant can inherit the closest older bundled rate so the dashboard stays useful while public rate cards catch up. Inherited rates are labeled in Settings. Session warnings and `repospend doctor` flag model substitutions.

If RepoSpend cannot resolve a usable rate, it still displays token totals and marks cost as unknown. A session with some priced requests keeps their known subtotal and reports the tokens it leaves out. Unknown pricing does not stop scans, dashboard responses, CLI output, or exports.

If Codex only exposes a raw token total for an older session, RepoSpend also leaves cost unknown. It does not infer an input/output split because that would make the estimate look more precise than the local data supports.

Claude Code local transcripts may include token counts and model names, but they may also omit one or both depending on the local file and client version. RepoSpend leaves Claude cost unknown when the local data is insufficient instead of inventing a token split.

GitHub Copilot local files vary by surface. OTEL exports can include full token
splits and can be priced with the bundled model table. Copilot CLI session-state
files can expose output-token counts without input/cache fields; RepoSpend shows
those output tokens but leaves API-equivalent cost unknown because pricing only
the output side would look more complete than the local data supports.

These costs are not your actual ChatGPT, Codex, Claude, Claude Code, or GitHub Copilot bill. Your real cost may differ because of subscriptions, credits, provider terms, included usage, premium request multipliers, account-level pricing, or other billing factors.
