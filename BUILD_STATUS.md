# OrbitGuard Build Status

## Project Overview
- **Hackathon:** Stellar Hacks — Full Orbit 2026
- **Network:** Stellar Testnet only (`stellar:pubnet` rejected at startup and runtime)
- **Payment Method:** x402 v2 exact payments using Testnet USDC via the official `@x402/*@2.34.0` SDK
- **Agent:** NVIDIA Nemotron 3 Ultra (`nvidia/nemotron-3-ultra-550b-a55b`) with real function/tool
  calling; no deterministic mode or silent fallback
- **Marketplace:** Rail402 Stellar Testnet Bazaar (discovery + hosted facilitator); paid demo seller
  at `https://demo.rail402.dev`
- **Status:** Agentic-only procurement flow implemented; payment signer gate, tool validation,
  atomic run claiming, live activity, honest terminal statuses, mocked E2E, and docs updated.
  Pass 2 adds readable agent activity, model-authored Markdown reports with authoritative receipts,
  purchased-payload inspection, a centralized outcome registry, draft editing, full responsive
  coverage, and personal Stellar wallet funding behind the unchanged policy gate. Pass 3 replaces
  the duplicated SQLite DDL with one authoritative Drizzle schema + checked-in versioned
  migrations (safe adoption for old databases), drops obsolete deterministic-mode columns, and
  resets the local dev database to a clean agentic-only workspace (backup kept outside the repo).
  `pnpm check` and `pnpm test:e2e` are green.
- **Repository:** https://github.com/supreme2580/orbitguard

## Completed — Agentic Refactor (2026-12-17)

### Product simplification
- [x] One execution path only: owner creates a prompt + total USDC budget + expiry. The budget is
  the only user-facing spending control.
- [x] Removed from the user flow: purchase plan, manual service selection, per-service parameters,
  per-request cap, max purchases, owner note, settled-listing acceptance, and per-domain ceremony.
- [x] Approval authorizes budget and policy only. Backend-owned internal limits remain
  (`maxPerRequestUnits` equals authorized budget, backend max purchases 10, settled trust disabled).

### Agentic runtime
- [x] `apps/api/src/services/llm/nemotron.ts`: real NVIDIA tool calls through
  `https://integrate.api.nvidia.com/v1`; strict `TOOL_ARG_SCHEMAS`; unknown tools/fields and
  non-string parameters fail as `INVALID_TOOL_ARGUMENTS` before executor invocation.
- [x] `sanitizeMessage()` drops provider `reasoning_content`; raw reasoning is never persisted or
  displayed.
- [x] `apps/api/src/services/agent/ai-agent.ts`: discovery → inspection → purchase tool loop;
  backend resolves listing metadata and registers allowlist/recipient rows at purchase time; model
  supplies only `serviceKey` and string parameters.
- [x] `settled`-trust listings are rejected before signing.
- [x] Structured denials are returned to the model. Useful partial work marks the mission
  `PARTIALLY_COMPLETED`; provider errors mark it `FAILED` with no report/payment.
- [x] Report includes model findings/gap explanation, validated tool calls, activity trace, settled
  purchases, denied attempts with OrbitGuard reason, itemized receipts, budget summary, and
  limitations.

### Lifecycle and API safety
- [x] `tryStartMission()` atomically claims `APPROVED → RUNNING`; duplicate/concurrent run requests
  return an idempotent response instead of starting another run.
- [x] Agentic lifecycle routes in `apps/api/src/routes/missions.ts`: prompt/budget create,
  budget-only approval, atomic run, report/activity routes.
- [x] `/api/ai/validate-key` redacts a supplied key from error messages.
- [x] Preserved x402 boundary: policy before signer, atomic budget reservation, live challenge
  validation, recipient/origin/route/scheme/network/asset/amount/trust checks, settlement
  confirmation, uncertain settlement never retried.

### Frontend and E2E
- [x] `apps/web/src/lib/sessionKey.ts`: tab-scoped NVIDIA key in `sessionStorage` only; excluded from
  mission creation and never returned by an API.
- [x] CreateMission: payload omits the key; validate/run actions send it explicitly.
- [x] MissionDetail: 2s active / 6s idle polling; model, tool, policy, settlement, denial, and report
  activity rendering; receipts/denials table; report download; run with session key.
- [x] Removed stale status configs and manual-service selection UI.
- [x] Mobile sidebar drawer and responsive layout fixes; 390px horizontal-overflow assertion added.
- [x] `apps/web/tests/agentic-mission.spec.ts`: Playwright E2E across Chromium, mobile Chrome, and
  mobile Safari, with every `/api` route mocked via `page.route`. Asserts no key in create payload,
  session key on run, live activity, report rendering, and no horizontal overflow.
- [x] `apps/web/playwright.config.ts` starts only the Vite app; no API or Testnet secret is needed.

### Tests and tooling
- [x] Replaced stale manual-service route tests with agentic route/lifecycle tests.
- [x] Added `nemotron.test.ts`: real mocked tool calls, validated args, no raw reasoning, invalid
  args rejected before executor, provider failure with no fallback.
- [x] Added `ai-agent.test.ts`: mocked discovery/purchase, report receipt/budget fields, over-budget
  denial returned to model, partial completion, provider error → `FAILED` with no report/payment.
- [x] Added shared `formatRelativeTime` tests for future timestamps.
- [x] Removed unused `apps/api/tsconfig.test.json`.
- [x] Installed `@playwright/test` 1.66.0 and Chromium/WebKit browsers.
- [x] Total mocked suite: **97 tests** (API 74, web 5, shared 18).

### Pass 2: Product UX, agent reporting, wallet integration, reliability (2026-12-18) ✅

Focused pass based on real frontend testing and product review.

- [x] **NVIDIA key UX:** OrbitGuard's configured key is the zero-interaction default; personal key is
      a secondary expandable section (masked input, Validate connection, clear return-to-default,
      visible credential source). "NVIDIA API — not OpenAI" phrasing removed everywhere. Model shown
      as "Nemotron 3 Ultra 550B A55B".
- [x] **Prompt isolation:** the internal "explain gaps" sentence was removed from the default prompt
      (it now lives only in the backend system prompt). The approval page renders exactly the user's
      submitted text; backend stores `goal` verbatim.
- [x] **Plain-language approval copy:** "Your spending protection" + Testnet-only/no-auto-retry
      wording replaces the x402 jargon; technical enforcement stays in the backend.
- [x] **Agent activity:** blank `model_reasoning` events eliminated (backend no longer emits them;
      frontend never renders empty ones); tool calls render as readable cards (service, parameters as
      rows, model-stated purpose, collapsed technical details); settlement links fixed to
      stellar.expert.
- [x] **Smart auto-scroll:** follows new events only while near the bottom; upward scrolling is never
      fought; "Jump to latest (N)" control appears when away from the bottom.
- [x] **Markdown report fixed at the root cause:** the frontend was calling `response.json()` on the
      raw `text/markdown` download → `Unexpected token '#'`. Downloads now fetch raw text; the report
      API returns a `{format, content, reportMetadata}` envelope; Markdown is text end-to-end and is
      never JSON-parsed. Regression tests prove a `#`-leading report is stored, returned, rendered,
      and downloaded correctly.
- [x] **Report is the model's answer:** the final report body is Nemotron's Markdown response to the
      user's original prompt (instructed via system prompt + final-answer nudge), with the backend
      appending authoritative `## Sources & Payment Receipts`, denied attempts, budget summary, and
      limitations from real ledger records. The model never supplies hashes/amounts.
- [x] **Purchased Information:** settled attempts persist the actual returned payload
      (`payment_attempts.response_payload`, size-capped with an explicit truncation envelope); the
      mission page renders readable values plus expandable raw response. Denied/failed attempts never
      show a payload.
- [x] **Outcome registry:** `apps/api/src/services/outcomes/` centralizes plain-language meanings for
      every policy denial, tool error, settlement state, wallet failure, inference error, and lifecycle
      failure; structured tool results carry `explanation`/`nextAction`/`facts` so Nemotron explains
      outcomes naturally; unknown codes get a safe generic classification. Raw codes remain in the
      audit record and technical-details views.
- [x] **Drafts:** Mission Control shows "Draft · editable" with an Edit action; `/missions/new?draft=id`
      restores prompt/budget/expiry; saving PATCHes the same mission ID (no duplicates); approval page
      offers Edit while draft.
- [x] **Responsive:** sidebar widened to 248px with truncating brand + non-shrinking TESTNET badge;
      Activity filters wrap at 320px; Settings issuer code breaks; mobile drawer closes on Escape /
      overlay / nav selection with focus management and scroll lock; Playwright verifies zero
      horizontal overflow at 320/360/390/768/1024/1280/1440 + landscape on every page.
- [x] **Personal Stellar wallet:** `@stellar/varial-sdk` (Varial, formerly Freighter — officially
      documented; `@stellar/freighter-api@6` remains compatible) connected behind a small adapter with
      a test-injection hook. Connect verifies the wallet's actual network is TESTNET (no automatic
      switch API exists → manual-switch instructions shown); balances/trustline read server-side from
      Horizon; connection binds only the public key to the server session.
- [x] **Personal wallet actually funds purchases:** `executeGuardedPayment` accepts a wallet payer;
      the policy gate + atomic reservation run BEFORE the wallet is asked to sign; the session-scoped
      signing bridge (`services/wallet/`) hands the exact authorization preimage to the owning browser
      session; the SDK verifies the signature and re-simulates before submission; reject/timeout →
      nothing signed, reservation released, never auto-retried. Wallet network is re-checked in the
      browser immediately before every signature. Demo wallet keeps automatic server-side signing.
- [x] **Payer binding & display:** mission rows carry `paymentWallet`/`paymentWalletAddress`; the run
      request selects the payer; the mission page shows which wallet pays; settlement events record
      the payer.
- [x] **Mission Control fake metric removed:** "Testnet Spend This Week" (backend never returned it)
      replaced with real "Total Missions".
- [x] **Tests:** API 90 (incl. outcome registry, wallet bridge lifecycle, Markdown-report regression,
      report envelope/raw download, payload+denial exposure, personal-run gating), web 9 (wallet
      store incl. mock-provider connect/reject/wrong-network), shared 18. E2E expanded to 48 tests:
      agentic flow, markdown download content verification, drafts, wallet (mock provider), responsive
      viewports, drawer behavior.
- [x] **Local backend journey smoke test** (real API + real DB + real Horizon, read-only): health,
      provider status, create → approve → detail (goal verbatim, payer demo), report 404 before run,
      personal run without wallet → `WALLET_NOT_CONNECTED`, wrong-network connect →
      `WALLET_WRONG_NETWORK`, Testnet connect → live balance read, disconnect.

### Pass 3: Single-source database schema + versioned migrations + clean dev reset (2026-12-19) ✅

- [x] **Duplicated DDL eliminated.** The schema is defined once in `apps/api/src/db/schema.ts`.
      The hand-written `CREATE TABLE`/`ALTER TABLE` copies in `src/test/setup.ts` and
      `src/db/push.ts` are deleted (push.ts removed entirely; `.gitignore` no longer hides
      `apps/api/drizzle/`).
- [x] **Versioned migrations.** `drizzle-kit generate` (existing devDependency drizzle-kit 0.24.2,
      drizzle-orm 0.33.0) produces checked-in SQL + journal + snapshots:
      - `0000_baseline.sql` — generated from the pre-pass-2 schema (the state old databases were
        built with),
      - `0001_add_wallet_and_payload_columns.sql` — `payment_wallet`, `payment_wallet_address`,
        `response_payload`,
      - `0002_drop_legacy_agent_mode.sql` — drops the obsolete deterministic-mode discriminator.
- [x] **Migration runner.** `src/db/migrate.ts` applies migrations with Drizzle's own migrator
      (tracked in `__drizzle_migrations`, never re-applied). `pnpm db:migrate` CLI + automatic
      tracked check at API startup. `pnpm db:generate` added; `pnpm db:push` removed (root + api
      scripts); `db:studio` retained.
- [x] **Safe adoption of pre-migration databases.** Before the first tracked run, an untracked but
      populated database's normalized structural fingerprint (columns/types/defaults/notnull/PK,
      foreign keys, uniqueness tuples, named indexes — normalized for representation differences
      like `DEFAULT 1` vs `DEFAULT true`, inline UNIQUE vs named unique indexes, implicit vs
      explicit PK NOT NULL, type casing) is compared against the in-memory replay of each migration
      state. It is stamped as applied ONLY at the deepest exact match; any other state → refusal
      with diagnostics. Never blind-stamps, never re-runs CREATE TABLE against existing tables.
- [x] **Obsolete deterministic structures removed.** Audit found `agent_runs.agent_mode` and
      `reports.agent_mode` were written as the constant `'ai_assisted'` and never branched on —
      remnants of the deleted deterministic execution mode. Dropped via migration 0002 with all
      code references removed (schema, agent, reports service, shared types, web types, tests).
      `policy_version` and payment-audit fields were audited and kept (still in use).
- [x] **Tests use the same migrations.** `src/test/setup.ts` migrates each file's isolated
      in-memory database through `migrateDatabase()` and cleans up rows only. New
      `src/db/migrations.test.ts` (7 tests) proves: fresh-database structure (tables/columns/indexes/
      FKs, obsolete columns absent), idempotency (second run applies 0, data intact), legacy
      pass-1 fixture upgrade with full data preservation, pass-2 dev-state upgrade, refusal on
      unknown schema, no DDL left in setup/push, and test-DB == fresh-DB fingerprint.
- [x] **Real-database upgrade verified BEFORE any reset** (on a temporary `.backup` copy): all 3
      migrations adopted/verified, every row count unchanged (17 missions, 26 mission_services,
      17 approved_recipients, 19 payment_attempts, 15 agent_runs, 251 run_events, 7 reports), and
      recorded settlement evidence (incl. `46524e87…`/`bff4ff0d…`) intact.
- [x] **Local dev database reset (user-authorized).** Active DB identified as
      `apps/api/data/orbitguard.sqlite` (DATABASE_URL from `.env`, local dev only). Backup created
      OUTSIDE the repo at `~/orbitguard-backups/orbitguard-dev-pre-reset-2026-12-19.sqlite`
      (integrity-checked, 17 missions readable) and never auto-deleted. Active DB files removed,
      recreated from scratch with `pnpm db:migrate` (3 applied, 0 rows).
- [x] **Fresh app state verified.** API + web started against the clean DB: health OK, migration
      check idempotent (0 applied, 3 tracked), Mission Control empty (0 missions), create → PATCH
      (same ID) → approve → run works; run without an NVIDIA key fails honestly and persists
      agent_runs/run_events in the new schema. No old missions, drafts, reports, or activity remain.
- [x] **Docs updated:** README (Database and migrations section, getting-started, tree), AGENTS.md
      (Database & Migrations Rules), Architecture.md (current-implementation item 12),
      DEMO_SCRIPT.md (`pnpm db:migrate`). Historical on-chain evidence in docs untouched.

## Commands Run
```bash
pnpm install
pnpm --filter @orbitguard/web add -D @playwright/test@1.66.0
pnpm --filter @orbitguard/web exec playwright install chromium webkit
pnpm --filter @orbitguard/web add @stellar/varial-sdk@7.0.0 react-markdown@9
pnpm db:push                    # (Pass 2, historical) idempotent column adds
pnpm test           # 117/117 mocked tests, no network
pnpm test:e2e       # 48/48 Playwright tests (3 projections), mocked API + mock wallet, no payments
pnpm check          # lint + typecheck + test + build → EXIT 0
pnpm --filter @orbitguard/api dev   # local journey smoke test (read-only; no payments)

# Pass 3
pnpm db:generate   # drizzle-kit generate → 0000/0001/0002 + journal/snapshots (checked in)
pnpm db:migrate    # tracked migration run (fresh dev DB: 3 applied)
pnpm test           # 124/124 mocked tests (97 API incl. 7 migration tests, 9 web, 18 shared)
pnpm check          # lint + typecheck + test + build → EXIT 0
pnpm test:e2e       # 48/48
sqlite3 apps/api/data/orbitguard.sqlite ".backup ~/orbitguard-backups/orbitguard-dev-pre-reset-2026-12-19.sqlite"
```

## Test Results
- **Unit/integration tests:** 124/124 passing (API 97 incl. 7 database-migration verification
  tests, web 9, shared 18), fully mocked ✅
- **Browser E2E:** 48/48 passing (Chromium, mobile Chrome, mobile Safari) ✅
- **Lint:** 0 errors all packages ✅
- **Typecheck:** 0 errors all packages ✅
- **Build:** API (tsc) + web (tsc + vite) ✅
- **Signer-gate proof:** over-budget / unapproved-recipient / wrong-network / wrong-asset /
  wrong-scheme / spoofed-origin / settled-trust → `PolicyDeniedError`, signer invoked 0 times ✅
- **Tool validation:** invalid/unknown tool arguments rejected before executor; no deterministic
  fallback on provider failure ✅
- **Concurrency:** two simultaneous purchases/runs → one claim; reserved balance never exceeds
  budget ✅
- **Live Testnet (recorded):** 5 settled purchases verified on-chain (incl. 1 MCP-tool purchase) +
  1 pre-sign denial. These predate the Nemotron-only runtime and prove the payment boundary, not a
  completed live agentic run.
- **NVIDIA smoke test:** `nvidia/nemotron-3-ultra-550b-a55b` returned a real function/tool call.
  The user key used for the smoke test must be rotated and was never placed in files/logs/reports.

## Recorded Live Evidence
- Payer: `GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE` (secret only in `.env`)
- Weather HTTP: `46524e876028e362cf000ea546bf45fad3db2395e803da5abe7a0e393a813d4f` (ledger 6286706)
- MCP `air_quality`: `bff4ff0d4e133a214ee3b3e50d202df5e92a1f9ec2459817168ac376803dfb37` (ledger 6286707)
- Earlier: `3063bed8…cbda` (6285375), `f9278fe2…ca0bc` (6285401), `43b4b1d2…7b192` (6285405),
  `22b95829…5c5`
- Verify: `https://stellar.expert/explorer/testnet/tx/<hash>`

## Known Problems
1. **Horizon transient errors** surface as `Unavailable` (balances nullable); spending decisions
   never depend on that read (mission budgets govern).
2. **Hosted Bazaar is multi-network by design upstream** (`stellar:pubnet` listings exist); the
   OrbitGuard adapter filters to `stellar:testnet` and policy rejects any other network pre-sign.
3. ~~**Schema DDL is duplicated**~~ — **RESOLVED (Pass 3):** one authoritative Drizzle schema
   (`src/db/schema.ts`), checked-in generated migrations (`apps/api/drizzle/`), and a tracked
   migration runner. `push.ts` and the duplicated test DDL are deleted; tests migrate the same way
   as the app. See the Pass 3 section.
4. **No live-paid agentic run is claimed yet.** The recorded settlements predate the Nemotron-only
   runtime; current agentic coverage is mocked E2E plus a real Nemotron function-call smoke test.
5. **Personal-wallet payments are not live-tested.** The signing bridge, network verification, and
   policy-before-signing order are covered by mocked tests; no real wallet has signed a real Testnet
   purchase yet. Do not claim otherwise.
6. **Varial/Freighter exposes no `setNetwork` API.** Testnet switching is manual in the extension;
   OrbitGuard verifies the network at connect time and again immediately before each signature.
7. **Demo video** still to be recorded.

## Pass 4 (2026-12-19): environment-independent API build + configurable frontend endpoint

- **Vercel build fix (`bf0da41`):** remote builds failed with `Response` member errors because
  @types/node's global `Response` collapses to `{}` when anything in scope declares a global
  `onmessage`. Added an explicitly typed fetch surface (`apps/api/src/utils/fetch.ts`,
  `orbitFetch`) and migrated every ambient `fetch`/`Response`/`RequestInit` usage (nemotron,
  x402 payment path — type-level only, rail402 client, stellar friendbot); pinned API
  `types: ["node"]`; added fetch-wrapper unit tests. Type-level fix only — no request semantics
  or payment-boundary changes. Local: 132 tests, build, and 48/48 E2E green at that commit.
- **Frontend API endpoint (`this commit`):** `resolveApiBase()` + `VITE_API_BASE_URL`
  (typed via `src/vite-env.d.ts`); unset → same-origin `/api` (dev proxy unchanged);
  committed `apps/web/.env.production` → `https://orbitguard-theta.vercel.app/api`;
  `useWalletStore` reuses the shared `API_BASE`; 4 new resolver tests (web suite now 13).
  Production bundle verified to contain the deployed URL; dev/E2E behavior unchanged (48/48).
- **Deployed API runtime status (honest):** `https://orbitguard-theta.vercel.app/api/*`
  currently returns `500 FUNCTION_INVOCATION_FAILED`. The repo has no serverless entry
  (`server.ts` only calls `app.listen`), `better-sqlite3` is a native module whose build script
  Vercel ignores, SQLite is a local WAL file on an ephemeral filesystem, and mission runs are
  long-lived. The Vercel build now passes, but a serverless runtime for this API needs a
  deliberate architecture decision (serverless handler + external database, or container/VM
  hosting). Do not claim the deployed endpoint works until that is done and verified.

## Next Actions
1. Decide API hosting: container/VM (recommended, works as-is) or serverless redesign
   (handler export + external DB + timeout strategy) — then verify the deployed endpoint live.
2. Record a live agentic run (demo wallet) with a fresh low-budget mission and rotate any temporarily
   used inference key.
3. Live-test the personal-wallet signing flow with a funded Testnet wallet and record the evidence.
4. Record the demo video.

## Pass 5 (2026-12-19): make the Fastify API a real Vercel deployment

- **Root directory confirmed:** the `orbitguard` Vercel project deploys `apps/api` with
  the Fastify preset. Vercel detects `src/server.ts` and wraps the `listen()` server in a
  single function; no hand-written serverless handler is needed.
- **Sole serverless database path:** `apps/api/src/db/index.ts` now uses `/tmp/<db-name>`
  whenever `VERCEL` or `AWS_LAMBDA_FUNCTION_NAME` is set. The configured `./data` path is
  not attempted and the ephemeral warning is gone; tests still use `:memory:`.
- **ESM dependency fix (documented Vercel setting):** Vercel disables `require(esm)` by
  default, so the CJS `@stellar/stellar-sdk` build crashed on ESM-only transitive deps.
  `NODE_OPTIONS=--experimental-require-module` is now a project environment variable for
  Production, Preview and Development, and checked into `apps/api/vercel.json` for
  reproducible setup. The temporary `pnpm patch` shim was removed — no vendored/edited
  third-party code remains.
- **Runtime pinned to a supported version:** `apps/api/package.json` declares
  `engines.node: "24.x"`, overriding the project's discontinued `26.x` setting. Vercel's
  local builder now produces `nodejs24.x` functions.
- **No dev-only logger in the function:** the project's empty `NODE_ENV` variable shadowed
  Vercel's automatic `production` value, so Fastify tried to load `pino-pretty` and the
  function crashed. The empty variable was removed; `config` defaults serverless runs to
  production, and `server.ts` never enables pretty logs on Vercel/Lambda. The startup
  banner now reports the real environment instead of a hardcoded `development`.
- **Vercel build verified locally:** `vercel pull` + `vercel build` from `apps/api`
  succeeds; the function bundle contains the compiled server, better-sqlite3 native
  binaries and all checked-in Drizzle migrations.
- **Verification:** `pnpm check` green (136 unit tests, lint, typecheck, build);
  `pnpm test:e2e` 48/48. `require('@stellar/stellar-sdk')` and `require('@x402/stellar')`
  both load with Vercel's `--no-experimental-require-module` plus the new flag.
  `vercel pull` + `vercel build` from `apps/api` succeeds and `vercel dev` serves
  `/api/health` with no ephemeral-DB warning.
- **Live production verification (`509eccd`):** `https://orbitguard-theta.vercel.app/api/health`,
  `/api/services` and `/api/ai/provider` all return HTTP 200. Runtime logs show the
  production environment, structured Pino logs, 3 tracked migrations and no
  `ERR_REQUIRE_ESM`, `pino-pretty`, or database-path warning.

## Pass 6 (2026-12-19): durable Neon Postgres + CORS + duration check

- **Durable database:** provisioned a free Neon Postgres resource (`orbitguard-db`, region
  `lhr1`) through the Vercel marketplace and connected it to Production and Preview. The API now
  requires a Postgres `DATABASE_URL` on Vercel; the ephemeral `/tmp` SQLite path is removed.
- **One schema, two PostgreSQL runtimes:** `apps/api/src/db/schema.ts` is now Drizzle
  `pg-core`. Production uses `@neondatabase/serverless`; local development and tests use
  `@electric-sql/pglite` (in-memory for tests, `./data/orbitguard.pglite` locally). The old
  better-sqlite3 dependency and SQLite migration history are gone; migrations were regenerated
  for PostgreSQL (`drizzle/0000_peaceful_violations.sql`).
- **Atomicity moved into PostgreSQL:** budget reservation, settlement and reservation release now
  take row locks (`SELECT ... FOR UPDATE`) inside real transactions instead of relying on a
  process-wide SQLite transaction queue. Mission claiming remains a conditional `UPDATE ... WHERE
  status='APPROVED'`. Transient serialization/deadlock errors are retried a bounded number of times.
- **Migration safety:** tracked migrations live in `drizzle.__drizzle_migrations`. A populated
  database without that bookkeeping is refused instead of stamped. Migration tests prove fresh,
  idempotent, refused-untracked and test-database-identical behavior.
- **CORS:** `WEB_ORIGIN` now accepts a comma-separated allowlist. Production currently allows
  `http://localhost:5173`, `https://orbitguard-theta.vercel.app` and the deployment URL provided
  by the user; add the frontend's real origin when it is deployed.
- **Function duration:** the deployed Fastify function runs with `maxDuration: 300`, which is
  already the default and maximum for the current Vercel plan. A `functions` override for the
  zero-config Fastify entrypoint is not supported by the builder, so no redundant config was kept.
  Longer missions would need a plan upgrade or an async/background job design.
- **Verification:** `pnpm check` green (134 unit tests, lint, typecheck, build);
  `pnpm test:e2e` 48/48. Local `vercel build` produces a `nodejs24.x` function containing the
  Neon driver, PGlite, Drizzle and the checked-in PostgreSQL migrations.
- **Live production verification (`8d553fe`):** deployment `dpl_CuaA1AGGdLNQQDNBiNRJwDvJr9ra`
  returns HTTP 200 for `/api/health`, `/api/services` and `/api/ai/provider`; logs show
  `Environment: production`, the allowlisted Web Origins, structured Pino logs and no
  `ERR_REQUIRE_ESM`, `pino-pretty`, or database-path error. The Neon database contains the eight
  application tables and one tracked PostgreSQL migration. A temporary draft mission was created
  and read back through the API to prove durable writes, then removed. CORS allows the configured
  origins and omits `Access-Control-Allow-Origin` for an unlisted origin. The function runs with
  `timeout: 300` on `nodejs24.x`.

## Pass 7 (2026-12-19): deploy the frontend and document the duration caveat

- **Frontend deployed:** created Vercel project `orbitguard-web` and deployed the React/Vite app
  to `https://orbitguard-web-nine.vercel.app` (current production deployment
  `dpl_AaTFaEjHLNYdxJwgmKrsWRs3uPjt`). The production bundle embeds
  `VITE_API_BASE_URL=https://orbitguard-theta.vercel.app/api`. A root `vercel.json` rewrite sends
  non-asset routes to `index.html`, so direct visits to `/missions` and `/missions/new` work.
- **Monorepo build:** the web project installs from the repository root and runs
  `pnpm --filter @orbitguard/shared build && pnpm --filter @orbitguard/web build`, emitting
  `apps/web/dist`.
- **CORS updated:** the API production `WEB_ORIGIN` allowlist now includes the deployed frontend
  origins (`orbitguard-web-nine.vercel.app` and
  `orbitguard-web-victor-omorogbes-projects.vercel.app`) plus local development and the API
  origins. Verified allowed origins receive `Access-Control-Allow-Origin`; an unlisted origin does
  not. The API was redeployed as `dpl_CQWFR5BsyHJJq97oyHa1UQx1F5mn`.
- **README caveat:** documented that the API runs as a single Vercel Function with a 300-second
  maximum on the current plan, so long agentic missions can be cut off unless the plan is upgraded
  or mission execution moves to an async/background job design.

## Evidence of Hackathon Work
All code written during the hackathon period. Commit history shows progressive implementation.
Repository: https://github.com/supreme2580/orbitguard
