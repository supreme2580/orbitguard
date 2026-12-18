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
  coverage, and personal Stellar wallet funding behind the unchanged policy gate.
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

## Commands Run
```bash
pnpm install
pnpm --filter @orbitguard/web add -D @playwright/test@1.66.0
pnpm --filter @orbitguard/web exec playwright install chromium webkit
pnpm --filter @orbitguard/web add @stellar/varial-sdk@7.0.0 react-markdown@9
pnpm db:push                    # idempotent: adds payment_wallet(+address), response_payload columns
pnpm test           # 117/117 mocked tests, no network
pnpm test:e2e       # 48/48 Playwright tests (3 projections), mocked API + mock wallet, no payments
pnpm check          # lint + typecheck + test + build → EXIT 0
pnpm --filter @orbitguard/api dev   # local journey smoke test (read-only; no payments)
```

## Test Results
- **Unit/integration tests:** 117/117 passing (API 90, web 9, shared 18), fully mocked ✅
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
3. **Schema DDL is duplicated** in `src/db/schema.ts`, `src/test/setup.ts` and `src/db/push.ts`.
   Generating push/test DDL from the Drizzle schema would remove the hazard (future work, not
   MVP-blocking).
4. **No live-paid agentic run is claimed yet.** The recorded settlements predate the Nemotron-only
   runtime; current agentic coverage is mocked E2E plus a real Nemotron function-call smoke test.
5. **Personal-wallet payments are not live-tested.** The signing bridge, network verification, and
   policy-before-signing order are covered by mocked tests; no real wallet has signed a real Testnet
   purchase yet. Do not claim otherwise.
6. **Varial/Freighter exposes no `setNetwork` API.** Testnet switching is manual in the extension;
   OrbitGuard verifies the network at connect time and again immediately before each signature.
7. **Demo video** still to be recorded.

## Next Actions
1. Record a live agentic run (demo wallet) with a fresh low-budget mission and rotate any temporarily
   used inference key.
2. Live-test the personal-wallet signing flow with a funded Testnet wallet and record the evidence.
3. Record the demo video.
4. Generate Drizzle push/test DDL from the schema to remove duplicated DDL.

## Evidence of Hackathon Work
All code written during the hackathon period. Commit history shows progressive implementation.
Repository: https://github.com/supreme2580/orbitguard
