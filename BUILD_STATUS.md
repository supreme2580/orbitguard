# OrbitGuard Build Status

## Project Overview
- **Hackathon:** Stellar Hacks — Full Orbit 2026
- **Network:** Stellar Testnet only (`stellar:pubnet` rejected at startup and runtime)
- **Payment Method:** x402 v2 exact payments using Testnet USDC via the official `@x402/*@2.34.0` SDK
- **External Services:** Rail402 Stellar Testnet Bazaar (discovery + hosted facilitator); paid demo
  seller at `https://demo.rail402.dev`. (Original provider XLM402 returned Cloudflare 522 during
  development — see `docs/evidence/PROVIDER_MIGRATION.md`.)
- **Status:** Rail402 migration complete; live Testnet purchases settled and verified; budget
  enforcement proven on-chain-denied pre-signing; `pnpm check` green.
- **Repository:** https://github.com/supreme2580/orbitguard

## Completed Tasks

### Day 1: Project Scaffold & Core Infrastructure ✅
- [x] pnpm workspace (apps/web, apps/api, packages/shared), strict TypeScript, Tailwind design tokens
- [x] Shared Zod schemas, SQLite + Drizzle schema (missions, services, recipients, domains, payments, events, reports, agent runs)
- [x] Fastify API + React frontend (all pages), Zustand wallet store, API client
- [x] Testnet setup/check scripts; pushed to GitHub

### Day 2: Runtime Fixes & Testnet Funding ✅
- [x] Fixed `withTransaction` (explicit BEGIN IMMEDIATE/COMMIT/ROLLBACK, retry only on lock errors)
- [x] Config loads workspace-root `.env`; tolerates empty vars; dev session-secret fallback
- [x] BigInt → number refactor for USDC base units (Drizzle 0.36 returns `number` for SQLite integers)
- [x] Testnet wallet funded: Friendbot XLM (~9,900) + DEX path-payment swap → ~233.95 USDC, trustline active
  - Public: `GAXK4BYIYE5NN6LCCHPF6H7P7O5XPNDGT4XJESNZVEQVXR56ZREEEJWE` (secret only in `.env`)
  - Trustline tx: `30b9302db59740dd57ca976a497e7c7a96ca9924c3702618a86cc881ae8adb79`
  - Swap tx: `f4a1473de84b8ea98c9894c3ec87cd859745f5f03e41852929c432dd6a8c9fad`
- [x] Mission lifecycle verified end-to-end via curl (create → list → get → approve → activity)

### Day 3: x402 Payment Service Refactor (official SDK) ✅
- [x] Rewrote `apps/api/src/services/x402/index.ts` on the official SDK:
  `x402Client` + `wrapFetchWithPayment` + `decodePaymentResponseHeader` + `createEd25519Signer` + `ExactStellarScheme`
- [x] **Policy gate before signing**: `onBeforePaymentCreation` runs the full DB-backed policy
  (mission status/expiry, exact provider origin, network, scheme, USDC SAC asset, approved recipient,
  strict atomic amount parse, per-request cap, remaining budget, route/service allowlist, request counts,
  fail-closed scrape domain approval, SSRF-safe article URLs). Returning `{ abort: true }` makes the SDK
  throw **before the signer is invoked** — verified by test.
- [x] `onAfterPaymentCreation` records signing so pre-sign failures release the reservation while
  post-sign ambiguity is marked UNCERTAIN (reservation retained, never auto-retried).
- [x] Dedicated `x402Client` per attempt (no shared mutable state); SDK `spendControls` disabled because
  OrbitGuard's own policy is the sole asset/amount authority.
- [x] Atomic reservation/settlement/release state machine:
  QUOTED → RESERVED → SIGNING → SETTLED (+ DENIED / FAILED / UNCERTAIN), all transitions idempotent
  and guarded; no negative reserved balances; settlement requires decoded `PAYMENT-RESPONSE` with
  `success === true`, non-empty transaction id, AND on-chain confirmation via Horizon.
- [x] Strict `parseAtomicUSDC` for x402 amounts (never the human-readable `parseUSDC`); exact URL-origin
  match for the provider (prefix spoofing rejected); `redirect: 'error'` on paid requests.
- [x] Removed hardcoded secret-key fallback from `scripts/swap-xlm-usdc.ts` (secrets come only from `.env`);
  `setup-testnet.ts` no longer prints the full secret.

### Day 3: Test Suite & Toolchain Green ✅
- [x] **CRITICAL security test** (`x402-gate.test.ts`): real `x402Client` + mocked signer/fetch —
  over-budget and unapproved-recipient requests throw `PolicyDeniedError` and the **signer spy has
  zero invocations**; the attempt is recorded DENIED. Allowed requests reach the signer path.
- [x] 19 policy-decision unit tests (`x402-policy.test.ts`) covering every denial code, origin spoofing,
  budget exhaustion, per-request caps, decimal/negative amounts, fail-closed domains, SSRF URLs.
- [x] 15 shared-package tests for `parseAtomicUSDC` / `formatAtomicUSDC` / `toAtomicBigInt` /
  `validateStellarTestnetOnly` (mainnet rejection).
- [x] 4 web wallet-store tests (safe initial state, fetch population, fail-safe on API/network errors).
- [x] 3 mission-route tests. **Total: 44 tests, all passing.**
- [x] Fixed all 57 pre-existing API typecheck errors (NodeNext CJS `import.meta` → `__filename`;
  Stellar SDK v14 API surface: `Keypair.secret()`, flat `TransactionBuilder/Operation/Asset`,
  `ledger_attr` on Horizon tx records, balance-line narrowing; Fastify query typing; declaration-emit
  naming for the SQLite export; etc.). `pnpm typecheck` is clean across all packages.
- [x] Fixed lint across all packages (removed unused imports/dead code, `import type` consistency);
  added missing ESLint configs/deps for `web` and `shared`.
- [x] **`pnpm check` (lint + typecheck + test + build) exits 0.**

### Day 4: Rail402 migration + live Testnet demonstration ✅
- [x] **Provider migration XLM402 → Rail402** (XLM402 returned Cloudflare 522 during development;
  original screenshot preserved at `docs/evidence/xlm402-cloudflare-522.jpg`, history in
  `docs/evidence/PROVIDER_MIGRATION.md`). Provider-agnostic marketplace layer added:
  `apps/api/src/services/providers/` (interface) + `rail402/` (client, schemas, discovery
  normalization). The payment engine imports no provider name.
- [x] Live Bazaar discovery scoped to `stellar:testnet` (pubnet listings can never enter a
  mission); trust levels passed through verbatim; `settled`-only listings require explicit owner
  approval (`TRUST_NOT_APPROVED` / `TRUST_APPROVAL_REQUIRED`).
- [x] Mission model generalized: owner-selected services persisted at creation (disabled), activated
  at approval together with per-seller `(origin, payTo)` recipient approvals; `maxPurchases` cap;
  per-service `maxCalls`; SSRF + domain approval kept for URL-fetching services.
- [x] Agent rewritten as a generic procurement workflow (HTTP GET/POST + MCP `tools/call`) producing
  a cited report with itemized receipts; denials and uncertain settlements fail the mission without
  retrying.
- [x] **Concurrency fix:** `withTransaction` now serializes transactions process-wide — Drizzle's
  better-sqlite3 queries execute at await time, so concurrent hooks could interleave
  `BEGIN IMMEDIATE` on the single connection. Proven by test: two simultaneous purchases reserve
  exactly one unit of budget.
- [x] **Testnet identity rotation** (`pnpm rotate:testnet`): the key exposed in early git history is
  retired; new payer `GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE` funded via
  Friendbot + trustline + XLM→USDC swap.
- [x] **Live Testnet purchases settled and verified** (Rail402 demo seller, 0.001 USDC each;
  see Day 5 for the MCP-tool settlement): ledgers 6285375 / 6285401 / 6285405 / 6286706 / 6286707;
  payer balance moved by exactly the purchased amounts (230.7608648 → 230.7548648 USDC).
- [x] **Budget enforcement proven live:** second purchase on a budget-exhausted mission DENIED with
  `MISSION_BUDGET_EXHAUSTED` before signing (zero signer invocations; ledger entry, no tx hash).
- [x] Frontend: live Bazaar services page (search, trust badges, details), mission creation with
  Bazaar selection + per-service params, approval screen with plan + settled-listing gate, generic
  procurement workflow view, 8 distinct payment-state visuals.
- [x] Test suite grown to **85 tests** (API 66 incl. 24 Rail402 discovery tests, shared 15, web 4).

### Day 5: Submission polish — live MCP purchase, honest balances, evidence rename ✅
- [x] **Genuine live MCP purchase** recorded: Rail402 demo seller's `air_quality` tool over the
  streamable-http transport. Implemented the **official x402 MCP binding**: in-band challenge in
  the tool result, payment in `params._meta["x402/payment"]`, settlement in the result's
  `_meta["x402/payment-response"]` (the HTTP `PAYMENT-SIGNATURE` header is not read by MCP
  sellers — verified empirically before implementing). Settlement `bff4ff0d…` (ledger 6286707)
  and weather `46524e87…` (ledger 6286706) both verified on Horizon; payer balance moved by
  exactly the purchased amounts.
- [x] Lagos City Intelligence Brief now integrates **both** purchased results (weather + air
  quality) with itemized receipts; report budget figures reload post-settlement (were stale).
- [x] **Wallet honesty:** Horizon read failures now surface as `Unavailable` (nullable balances +
  `balancesAvailable`), never as `0.00`; needs-funding/needs-USDC claims are suppressed when the
  balance is unknown. Covered by a new store test.
- [x] Evidence screenshot renamed `.png` → `.jpg` to match its actual JPEG encoding; bytes
  unchanged (SHA-256 `f4c8cb66…`); every doc reference updated.
- [x] Activity ledger: distinct badges for run-event statuses (Success/Pending/Denied/Error/
  Failed/Uncertain) instead of falling back to the "Quoted" payment badge; missing filters added.
- [x] `docs/DEMO_SCRIPT.md`: judge-facing walkthrough with recorded live hashes and an explicit
  mocked-vs-live table.
- [x] Test suite grown to **88 tests** (API 68, shared 15, web 5); `pnpm check` exit 0.

## Commands Run
```bash
pnpm install
pnpm db:push
pnpm check        # lint + typecheck + test + build → EXIT 0
pnpm --filter @orbitguard/api dev   # API on :4000
pnpm rotate:testnet                 # fresh testnet identity (old exposed key retired)
# live demo walkthrough (missions against Rail402): docs/DEMO_SCRIPT.md
```

## Test Results
- **Unit/integration tests:** 88/88 passing (API 68, shared 15, web 5), fully mocked ✅
- **Lint:** 0 errors all packages ✅
- **Typecheck:** 0 errors all packages ✅
- **Build:** API (tsc) + web (tsc + vite) ✅
- **Signer-gate proof:** over-budget / unapproved-recipient / wrong-network / wrong-asset /
  wrong-scheme / spoofed-origin / settled-trust → `PolicyDeniedError`, signer invoked 0 times ✅
- **In-band MCP gate:** in-band challenge allowed → signed+settled; over-budget in-band → denied,
  signer invoked 0 times (simulated fixtures) ✅
- **Concurrency:** two simultaneous purchases → exactly one reserves; reserved balance never
  exceeds budget ✅
- **Live Testnet:** 5 settled purchases verified on-chain (incl. 1 MCP-tool purchase) + 1 pre-sign
  denial ✅

## Known Problems
1. **Horizon transient errors** now surface as `Unavailable` in wallet UI (balances nullable);
   spending decisions never depend on that read (mission budgets govern).
2. **Hosted Bazaar is multi-network by design upstream** (`stellar:pubnet` listings exist); the
   OrbitGuard adapter filters to `stellar:testnet` and policy rejects any other network pre-sign.
3. **Schema DDL is duplicated** in `src/db/schema.ts`, `src/test/setup.ts` and `src/db/push.ts`.
   All three were kept in sync during the migration; generating push/test DDL from the Drizzle
   schema would remove the hazard (future work, not MVP-blocking).

## Next Actions
1. Playwright e2e for the approval → execution → audit-trail flow.
2. Demo video.

## Evidence of Hackathon Work
All code written during the hackathon period. Commit history shows progressive implementation.
Repository: https://github.com/supreme2580/orbitguard