# OrbitGuard — Agent Instructions

## Product Definition
**OrbitGuard** is an AI procurement control plane for autonomous research. A person approves one
natural-language mission, a total Testnet USDC budget, and NVIDIA inference auth. **Nemotron 3 Ultra**
discovers and chooses Rail402 services through real tool calls; OrbitGuard enforces payment policy and
returns a cited report with an auditable payment trail.

**Tagline:** Give agents a mission. Not a blank cheque.

## MVP Scope
- Single-user Testnet workspace
- Create a mission with a prompt, total USDC budget, and expiry; the budget is the only user-facing
  spending control
- Human approval authorizes the budget and payment policy only — there is no purchase plan, service
  selection, per-request cap, owner note, or per-domain ceremony
- Nemotron runtime discovery and selection of Rail402 Bazaar services via typed tools
  (`discover_available_services`, `inspect_service`, `purchase_service`)
- Guarded x402 buyer client for Rail402 Bazaar services (Stellar Testnet, `exact` scheme)
- Strict Zod tool-argument schemas: the model supplies only `serviceKey` and string parameters; URLs,
  recipients, networks, assets, facilitators, and prices are backend-owned
- Research report with tool calls, validated arguments, purchased/rejected resources, policy reasons,
  receipts/tx references, budget/spend/remaining, limitations, and the model's explanation of gaps
- Atomic, idempotent run claiming; live activity updates for model actions, policy decisions,
  settlements, denials, and report availability
- Honest terminal states: `RUNNING`, `COMPLETED`, `PARTIALLY_COMPLETED`, or `FAILED`
- Dark, accessible, responsive frontend

## Execution Rules
- Always use real Nemotron function calling through `https://integrate.api.nvidia.com/v1` with
  `nvidia/nemotron-3-ultra-550b-a55b`. There is no deterministic or extractive fallback and no silent
  provider substitution. Surface provider errors to the user and mark the mission `FAILED`.
- Denials are returned to the model as structured tool results. Useful partial work marks the mission
  `PARTIALLY_COMPLETED`, never a falsely successful `COMPLETED`.
- `settled`-trust listings are rejected before signing. The backend resolves listing metadata and
  registers allowlist/recipient rows at purchase time.
- `tryStartMission()` claims `APPROVED → RUNNING` atomically; double-clicks and concurrent requests
  receive the same idempotent run response.
- Do not add a model-supplied `payTo`, URL, network, asset, facilitator, or price. Unknown fields,
  unknown tools, and non-string parameters fail as `INVALID_TOOL_ARGUMENTS` before executor invocation.

## Product & Reporting Rules (Pass 2)
- **Prompt isolation:** the user's mission text is stored and displayed verbatim. Internal agent
  instructions, tool descriptions, and policy text live only in the backend system prompt — never
  append or merge them into the user-visible prompt.
- **NVIDIA key UX:** OrbitGuard's configured key is the zero-interaction default. A personal key is a
  secondary expandable option with Validate connection and a clear return-to-default. Never display
  "NVIDIA API — not OpenAI". Show the model as "Nemotron 3 Ultra 550B A55B".
- **Report architecture:** the report body is Nemotron's Markdown answer to the original prompt. The
  backend appends authoritative `## Sources & Payment Receipts` (amounts, statuses, hashes, explorer
  links) from the ledger. The model never supplies transaction hashes. Markdown is text end-to-end:
  never pass report Markdown through `JSON.parse`; the `.md` download is raw UTF-8 text and the JSON
  download is a structured envelope. Keep the `#`-leading-Markdown regression tests green.
- **Outcome registry:** every new outcome code must be registered in
  `apps/api/src/services/outcomes/` with a plain-language explanation, model guidance, safe next
  action, and facts (purchaseCompleted/fundsReserved/signingOccurred/transactionExists). Unknown codes
  must classify safely — never invent a reason. Raw codes stay in audit records/technical views.
- **Purchased data:** settled attempts persist the actual returned payload (size-capped, explicit
  truncation envelope). Display it readably with the raw response available. Denied/failed/uncertain
  attempts must never display a payload.
- **Agent activity:** never emit or render blank "model reasoning" events. Tool calls render as
  readable cards from validated args plus the model's stated rationale — never invent a friendlier
  representation that differs from what executed. Keep smart auto-scroll (never fight an upward
  scroll; provide "Jump to latest").
- **Drafts:** drafts are openable/editable via `/missions/new?draft=<id>`; saving PATCHes the same
  mission ID. Never create a duplicate mission when editing a draft. Never persist NVIDIA keys with
  drafts.
- **Personal wallet:** connect via `@stellar/varial-sdk` behind `apps/web/src/lib/walletProvider.ts`
  (test hook: `window.__orbitguardWalletProvider`). Only public key + network reach the server. The
  wallet API has no automatic network switch: verify Testnet at connect and immediately before every
  signature. Personal-wallet signing must stay behind the policy gate: authorization + reservation
  first, then the session-scoped signing bridge (`apps/api/src/services/wallet/`), SDK signature
  verification, and re-simulation before submission. Reject/timeout → nothing signed, reservation
  released, no automatic retry. Do not claim personal-wallet payments were live-tested unless they
  were.
- **Responsive:** no page may overflow horizontally at 320px; the sidebar keeps the brand + TESTNET
  badge fully visible; the mobile drawer closes on Escape/overlay/nav-selection with focus management.

## Design Thesis
**OrbitGuard should feel like a precision operations console for controlling autonomous purchasing: calm, tactile, technical, trustworthy, minimal, and quietly confident.**

### Strict Anti-Generic UI Rules
- **Dark mode only** — tokens in `apps/web/src/styles/index.css`
- **No cards by default** — use panels, tables, dividers
- **No purple gradients, glassmorphism, glowing orbs, neon borders**
- **No fake metrics, fake activity, fake transaction hashes, fake balances**
- **No emoji as icons** — use Lucide React only
- **Typography:** Instrument Sans (UI), IBM Plex Mono (numbers, hashes, code)
- **One accent color:** `#c6f36a` — primary actions, positive highlights only
- **Motion:** 2-3 intentional transitions max, respect `prefers-reduced-motion`
- **Mobile-first:** 390px no horizontal overflow, sidebar collapses to drawer

## Testnet-Only Restriction
- **Only `stellar:testnet`** — code rejects `stellar:pubnet` at startup and runtime
- **Only Testnet USDC** — 7 decimals, SAC contract from `@x402/stellar`
- **Never use real funds** — dedicated low-balance testnet account only
- **Friendbot + Circle faucet** for setup (manual CAPTCHA step)

## Critical Security Rules

### 1. All Paid Requests Through GuardedPaymentClient
```typescript
// CORRECT - goes through policy enforcement
await executeGuardedPayment({ missionId, requestId, serviceKey, ... });

// FORBIDDEN - bypasses policy
await paymentClient.fetch(url);
```

### 2. Policy Checked BEFORE Signer Invocation
The `checkPaymentPolicy()` function in `services/x402/index.ts` runs **before** any signing.
If policy fails, `PolicyDeniedError` is thrown and the signer is **never called**.

### 3. Browser Code Never Imports Payment Signer
- `createEd25519Signer` only in Node backend (`services/x402/index.ts`)
- Frontend receives public address and balance only
- No secret keys in `VITE_*` variables, localStorage, or browser bundles

### 4. Secrets Server-Side Only
- `STELLAR_SECRET_KEY` in `.env` (gitignored, mode 600)
- `LLM_API_KEY`, when configured as a server default, is also server-side only
- A user-supplied NVIDIA key stays in tab-scoped `sessionStorage`; it is excluded from mission
  creation, never returned by an API, and redacted if an upstream error quotes it
- A connected personal wallet contributes only its PUBLIC key and network to the server session;
  private keys never leave the wallet extension, and no signing request may carry secret material
- Never log, print, persist raw `reasoning_content`, or include secret material in error responses

## Required Test Commands
```bash
pnpm lint          # All packages
pnpm typecheck     # All packages
pnpm test          # Unit tests (no network)
pnpm test:e2e      # Playwright browser tests (mocked API, no payments)
pnpm build         # Production build
pnpm check         # lint + typecheck + test + build
pnpm test:testnet  # Live Testnet integration (opt-in, requires ENABLE_TESTNET_SPEND=true)
```

## Build Status Updates
Update `BUILD_STATUS.md` after each significant change:
- Completed tasks
- Commands run
- Test results
- Known problems
- Next action

## Prior Art Warning
**Do not copy Prism** (https://github.com/samad13/prism) or any other project.
OrbitGuard is a **mission-based procurement workflow**, not an AI wallet.
Differentiation documented in `docs/DIFFERENTIATION.md`.

## x402 Integration
Before changing x402 code:
1. Inspect installed package types: `node_modules/@x402/stellar`
2. Read official guide: https://github.com/stellar/stellar-dev-skill/blob/main/skills/agentic-payments/x402.md
3. Check `@x402/stellar/exact/client` exports
4. Do not mix incompatible v1/v2 packages

## Database & Migrations Rules
- **One source of truth:** `apps/api/src/db/schema.ts` (Drizzle). Never hand-write schema DDL in
  test setup, scripts, helpers, or docs. The historical `src/db/push.ts` is deleted — do not
  recreate it.
- **Schema changes:** edit `schema.ts`, then `pnpm db:generate` (drizzle-kit) to produce a new
  versioned migration in `apps/api/drizzle/` (SQL + journal + snapshots are checked in). Do not
  hand-edit generated migrations except to regenerate them.
- **Applying:** `pnpm db:migrate`. Tracked in `__drizzle_migrations`; never re-applies completed
  migrations. The API server runs the same tracked check at startup.
- **Existing databases:** adoption of pre-migration databases happens only after a structural
  fingerprint match (columns/defaults/uniqueness/indexes/FKs, normalized for representation
  differences). Never blindly stamp migrations as applied; an unmatched schema must refuse.
- **Tests:** initialize isolated databases with the same `migrateDatabase()` mechanism
  (`src/test/setup.ts`); clean up rows only, never schema. Keep `src/db/migrations.test.ts`
  (fresh/legacy/idempotent/refusal/consistency proofs) green.
- **Obsolete structures:** remove fields/tables that exist only for deleted workflows via proper
  migrations (e.g. deterministic-mode `agent_mode`, dropped in `0002`). Never keep a removed
  execution mode alive just to accommodate old rows.

## Repository Structure
```
orbitguard/
├── apps/
│   ├── web/          # React/Vite frontend
│   └── api/          # Node/Fastify backend
├── packages/
│   └── shared/       # Shared types, Zod schemas
├── scripts/          # Testnet setup, checks
├── docs/             # Architecture, differentiation, demo script
├── AGENTS.md         # This file
├── BUILD_STATUS.md   # Build log
└── README.md         # Project documentation
```
