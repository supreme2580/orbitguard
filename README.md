# OrbitGuard

**Give agents a mission. Not a blank cheque.**

OrbitGuard is an AI procurement control plane that lets a person approve a natural-language research
mission and a total USDC budget. **Nemotron 3 Ultra** discovers and chooses Rail402 services through
real tool calls; OrbitGuard enforces payment policy before signing and returns a cited report with an
auditable payment trail. No purchase plan, service selection, or per-request cap is exposed to the
owner — the budget is the spending control, and the model has no payment authority.

> **Stellar Hacks — Full Orbit 2026.** Testnet only. No real funds, ever.

![XLM402 Cloudflare 522 error during development](docs/evidence/xlm402-cloudflare-522.jpg)

*Original evidence (Ray ID `a6af2d0098cbedf4`, 2026-12-16 16:48:47 UTC): the original paid-service
provider, XLM402, returned Cloudflare 522 during development, which is why OrbitGuard migrated to
Rail402's Stellar Testnet Bazaar. Full history in [docs/evidence/PROVIDER_MIGRATION.md](docs/evidence/PROVIDER_MIGRATION.md).*

## The problem

Autonomous agents are increasingly asked to *buy* things: API calls, data, compute. Today an agent
with a wallet key is a blank cheque — spending is bounded only by trust in the prompt. What's
missing is a control plane: a human-authorized purchasing policy, enforced **before** money moves,
with receipts a skeptic can verify.

## The solution

1. **Mission** — the owner writes the task, a total Testnet USDC budget, and an expiry. That is the
   entire user-facing spending configuration.
2. **Approval** — nothing runs until the owner authorizes the budget and OrbitGuard's payment policy.
   Approval is not a fixed purchase plan and does not approve a seller list.
3. **Agentic execution** — Nemotron calls `discover_available_services`, `inspect_service`, and
   `purchase_service`. It supplies only a `serviceKey` and string parameters; OrbitGuard resolves the
   URL, recipient, network, asset, scheme, and authoritative amount from backend discovery and the
   live x402 challenge.
4. **Controlled payment** — every purchase goes through the guarded x402 client. Policy runs *before
   the Stellar signer is invoked*; denials and uncertain settlements are never retried by the model.
5. **Deliverable + receipts** — the report records tool calls, validated arguments, purchased and
   rejected resources, policy reasons, budget/spend/remaining, receipts/tx references, limitations,
   and the model's own explanation of gaps.

## How it works

```
Owner ──prompt + total budget──▶ OrbitGuard API
  │
  ├─approves budget/policy only (no plan, no seller list, no per-request cap)
  ▼
Run ──▶ Nemotron tool loop: discover → inspect → purchase
          │ model supplies only serviceKey + string parameters
          ▼
Backend discovery resolves URL · payTo · asset · network · scheme · listed price
          ▼
Seller returns live x402 challenge (HTTP header or MCP _meta)
          ▼
┌──────────────────────────────────────────────────────────┐
│ OrbitGuard pre-sign policy gate                          │
│ mission status/expiry · exact origin · stellar:testnet ·  │
│ exact scheme · USDC SAC · approved recipient · atomic     │
│ amount from challenge · remaining total budget · trust    │
└──────────────────────────────────────────────────────────┘
  DENIED → no signature, structured denial returned to model, audit entry
  ALLOWED → atomic reservation → server-side sign → facilitator settle
          → PAYMENT-RESPONSE → Horizon confirmation → SETTLED
```

## Why Stellar

- **Native USDC:** payments move Circle USDC on Stellar Testnet — no bridge, no fake tokens.
- **x402:** the HTTP-native payment protocol; sellers answer `402` with machine-readable payment
  requirements, buyers answer with a signed authorization. No account abstraction required for the
  buyer to start.
- **Testnet settlement:** every demo payment settles for real on Stellar Testnet; transaction
  hashes are publicly verifiable (Horizon / Stellar Expert).
- **Low-cost programmatic payments:** the hosted facilitator sponsors network fees, so the payer
  balance moves by exactly the purchased amount — easy to audit.
- **Verifiable history:** the audit ledger links each purchase to its on-chain transaction.

## Provider integration

OrbitGuard originally integrated **XLM402** (`https://xlm402.com`). On 2026-12-16 its origin
returned Cloudflare **HTTP 522** (Ray ID `a6af2d0098cbedf4`, screenshot above), which prevented
reliable live integration testing. The team therefore migrated to **Rail402's Stellar Testnet
Bazaar**:

- **Discovery:** `GET https://testnet.rail402.dev/discovery/resources` and `/discovery/search`,
  always scoped to `stellar:testnet` — pubnet listings can never enter a mission.
- **Paid services:** seller origins such as `https://demo.rail402.dev` answer unpaid requests with
  a valid x402 v2 `402` challenge; the buyer pays the **seller's** address (never the facilitator).
- **Settlement:** the hosted facilitator (`https://testnet.rail402.dev`) verifies and settles, and
  sponsors the network fee. x402 v2, `exact` scheme, Circle Testnet USDC SAC
  `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`.
- **Trust:** Bazaar trust levels (`settled`, `origin_verified`, `domain_verified`) are displayed
  verbatim in the optional read-only reference panel. `settled`-only listings are rejected by the
  backend before signing; there is no owner checkbox in the user flow.

Official docs: [rail402.dev](https://rail402.dev/) · [docs.rail402.dev](https://docs.rail402.dev/) ·
buyer quickstart · Bazaar discovery/search pages. The migration did **not** weaken OrbitGuard's
controls: the pre-sign policy gate, budget reservations and settlement verification are unchanged.
See [docs/evidence/PROVIDER_MIGRATION.md](docs/evidence/PROVIDER_MIGRATION.md).

The payment engine is provider-agnostic: it validates whatever x402 challenge a seller presents.
Rail402 lives only in the marketplace adapter
(`apps/api/src/services/providers/rail402/`), behind a `MarketplaceProvider` interface.

## Product experience

- **Mission creation** takes one prompt, one total Testnet USDC budget, and an expiry. By default the
  run uses **OrbitGuard's configured NVIDIA key** with no interaction; a secondary expandable
  "Have your own NVIDIA API key?" section offers a masked input with Validate connection and a clear
  way back to the default. A browser key stays in that tab's `sessionStorage`, is excluded from the
  create payload, and is never returned by an API.
- **The approval page shows exactly the text you wrote.** Internal Nemotron instructions, tool
  descriptions, and backend policy text are never appended to or mixed into the user's mission prompt.
- **Approval copy is plain language** ("Your spending protection"), not x402 implementation jargon.
- **Agent activity is readable:** tool calls render as cards (service, interface, parameters, and the
  model's own stated purpose), never as JSON-escaped strings; blank "model reasoning" events are never
  rendered; the panel auto-follows new events but stops forcing the view when you scroll up, with a
  "Jump to latest" control.
- **Purchased Information** shows the actual data each settled purchase returned (readable key values
  plus an expandable raw response). Denied or failed attempts never display a payload.
- **The final report is Nemotron's Markdown answer to your original request**, informed by the
  purchased data. The backend appends an authoritative `## Sources & Payment Receipts` section (amounts,
  settlement statuses, transaction hashes, explorer links) from the real ledger — the model never
  supplies hashes. Markdown is text end-to-end: a report beginning with `#` can never hit a
  `JSON.parse`. The `.md` download is verified UTF-8 text; the JSON download is a structured envelope.
- **Every outcome has a human-readable meaning.** A centralized registry
  (`apps/api/src/services/outcomes/`) maps every policy denial, tool error, settlement state, wallet
  failure, and inference error to a plain-language explanation and safe next action. Those explanations
  are returned to Nemotron in every structured tool result and rendered in the UI; raw codes remain in
  the audit record and an optional technical-details view. Unknown codes get a safe generic
  classification — never an invented reason.
- **Payment wallet choice.** Missions are funded either by the **OrbitGuard demo wallet** (backend
  server key, automatic signing after approval) or by **your connected Stellar wallet** (Varial,
  formerly Freighter — the officially documented Stellar browser wallet integration via
  `@stellar/varial-sdk`). The selected payer is bound to the mission and displayed on it.

### Personal wallet signing (the security boundary is unchanged)

1. The wallet API exposes **no automatic network switch**: OrbitGuard reads the wallet's actual
   network at connect time, refuses non-Testnet wallets with manual-switch instructions, and re-checks
   the network immediately before every signature.
2. When a personal-wallet mission reaches a purchase, OrbitGuard's policy gate runs and reserves
   budget **first**. Only then does the backend build the exact USDC transfer authorization (bound to
   payTo, amount, asset, network passphrase, expiration) and hand the preimage to your browser via a
   session-scoped signing request.
3. Your wallet signs that exact preimage; the Stellar SDK verifies the signature against the preimage
   hash and re-simulates before the payment is submitted. The frontend can neither manufacture an
   approved transaction nor alter recipient/amount after authorization.
4. Rejection or timeout means nothing was signed and the reservation is released; OrbitGuard never
   retries automatically. Private keys never leave the wallet extension, and no personal-wallet
   signing flow has been tested with real Testnet funds yet (mocked-wallet tests only — see
   `BUILD_STATUS.md`).

## Security architecture

- **Pre-sign authorization gate.** The x402 client's `onBeforePaymentCreation` hook runs OrbitGuard's
  DB-backed policy. Returning `{ abort: true }` makes the SDK throw **before** `createPaymentPayload`
  — the signer cannot be invoked for a denied payment. Proven by automated tests that spy on the
  signer: over-budget, unapproved-recipient, wrong-network, wrong-asset, wrong-scheme, spoofed-origin
  and settled-trust challenges all produce **zero signer invocations**. The same gate protects
  personal-wallet payments: the wallet is only asked to sign after authorization and reservation.
- **Budget reservation lifecycle.** `QUOTED → RESERVED → SIGNING → SETTLED` (plus `DENIED`,
  `FAILED`, `UNCERTAIN`). Reservations are atomic and idempotent inside `BEGIN IMMEDIATE`
  transactions, serialized process-wide so concurrent purchases cannot overspend. Pre-sign failures
  release the reservation; post-sign ambiguity marks `UNCERTAIN` and retains it — never auto-retried.
- **Model has no payment authority.** Nemotron receives bounded tool schemas, mission metadata, and
  a budget snapshot only. Strict Zod validation rejects smuggled URLs, recipients, networks, assets,
  or prices before any tool reaches the backend. The model never sees the signing key or signer.
- **Recipient approval & allowlisting.** Backend discovery resolves a listing at purchase time;
  OrbitGuard then registers the exact allowlist row and `(origin, payTo)` recipient pair before the
  guarded payment re-validates the live challenge. Origin checks are exact-URL-origin comparisons
  (prefix spoofing rejected); paid requests use `redirect: 'error'`.
- **Secrets.** The Ed25519 signing key lives only in the gitignored server `.env` (mode 600). A
  user-supplied NVIDIA key lives only in that browser tab's `sessionStorage`; it is excluded from
  mission creation, never returned by an API, and redacted if an upstream error quotes it. A connected
  personal wallet contributes only its **public** key and network to the server session; private keys
  never leave the extension. No secret material in bundles, logs, events, reports, or error responses.
  Raw `reasoning_content` from the provider is dropped before persistence or display.
- **No fabricated evidence.** `SETTLED` requires a decoded `PAYMENT-RESPONSE` with `success: true`,
  a non-empty transaction id, and Horizon confirmation. Transaction hashes are never invented.

## Tech stack

- **Frontend:** React 18, Vite, Tailwind (dark, accessible, single-accent design), Zustand, React Router, Lucide icons, react-markdown (report rendering).
- **Wallet:** `@stellar/varial-sdk` 7.0.0 (Varial — the current name of the Freighter extension SDK; `@stellar/freighter-api@6` stays compatible). SEP-43 `signAuthEntry`/`signTransaction` shapes match `@stellar/stellar-sdk`'s documented wallet callbacks. No `setNetwork` API exists, so Testnet switching is manual-with-verification.
- **Backend:** Node 22, Fastify, Drizzle ORM, better-sqlite3, Zod.
- **Shared:** TypeScript + Zod schemas, strict atomic-USDC helpers (BigInt-verified base units).
- **Payments:** `@x402/fetch` / `@x402/stellar` / `@x402/core` 2.34.0, `@stellar/stellar-sdk` 17.5.0 (single deduped copy), Stellar Testnet USDC SAC, Horizon.
- **LLM:** NVIDIA Nemotron 3 Ultra (`nvidia/nemotron-3-ultra-550b-a55b`) via `https://integrate.api.nvidia.com/v1`; real function/tool calling only, no deterministic fallback.
- **Tests:** Vitest (117 mocked unit/integration tests, no network), Playwright browser E2E (48 tests across Chromium + 2 mobile projections, fully mocked API, mock wallet provider), opt-in live Testnet spend suite.

## Architecture

```
orbitguard/
├── apps/
│   ├── web/                 # React frontend (pages: missions, approval, detail, services, activity, settings)
│   └── api/
│       ├── drizzle/         # checked-in generated SQL migrations + journal (authoritative history)
│       └── src/
│           ├── routes/      # missions, services (Bazaar), activity, health, wallet (personal + signing bridge)
│           ├── services/
│           │   ├── x402/    # guarded payment client + policy gate (provider-agnostic)
│           │   ├── providers/rail402/  # Bazaar discovery adapter (client, schemas, normalization)
│           │   ├── policy/  # mission policy, approvals, lifecycle
│           │   ├── agent/   # procurement workflow + report/receipt generation
│           │   ├── outcomes/ # centralized human-readable outcome registry
│           │   ├── wallet/  # personal-wallet signing bridge (session-scoped)
│           │   └── stellar/ # Horizon lookups, settlement verification, wallet status
│           ├── db/          # authoritative Drizzle schema, migration runner, serialized transactions
│           └── config/      # env validation, testnet-only enforcement
├── packages/shared/         # Zod schemas, types, atomic USDC helpers
├── docs/evidence/           # XLM402 outage screenshot + provider migration history
├── Architecture.md          # build brief (XLM402-era sections marked historical)
└── BUILD_STATUS.md          # running build log
```

## Getting started

**Prerequisites:** Node 22+, pnpm 9+.

```bash
pnpm install
cp .env.example .env
pnpm rotate:testnet        # or setup:testnet: fresh testnet identity, Friendbot XLM, USDC trustline + swap
pnpm db:migrate            # create/upgrade the local PGlite database from checked-in migrations
pnpm dev                   # API on :4000, web on :5173 (run `pnpm --filter @orbitguard/web dev` if not using root dev)
```

### Database and migrations

- **Authoritative schema:** `apps/api/src/db/schema.ts` (Drizzle ORM PostgreSQL declarations).
  All tables, columns, defaults, foreign keys, indexes, and unique constraints live there —
  nowhere else.
- **Production store:** Neon Postgres. Vercel/serverless requires a Postgres `DATABASE_URL`;
  there is no `/tmp` SQLite fallback and no ephemeral local-file fallback on serverless.
- **Local development/tests:** PGlite, an in-process PostgreSQL. Local development defaults to
  `pglite:./data/orbitguard.pglite`; tests always use an isolated in-memory PGlite instance.
- **Versioned migrations:** generated from schema changes with `pnpm db:generate`
  (`drizzle-kit generate`, dialect `postgresql`) into `apps/api/drizzle/` (SQL files + journal +
  snapshots — checked in).
- **Applying migrations:** `pnpm db:migrate`. Applied versions are tracked in the
  `drizzle.__drizzle_migrations` table; completed migrations never re-run. The API also runs the
  same tracked migration check at startup, so a fresh database works without a manual step.
- **Unknown databases:** a database that contains application tables but no migration bookkeeping
  is refused rather than blindly stamped. Data is never dropped or rewritten by migration.
- **Tests:** initialize isolated in-memory PGlite databases with the *same* checked-in migrations
  (`src/test/setup.ts` calls the same `migrateDatabase()`). No hand-written schema DDL exists in
  test setup or any push script; `src/db/migrations.test.ts` proves fresh, idempotent, and
  refused-untracked databases behave correctly and that the shared test schema is
  migration-identical to a fresh one.

### Environment variables

| Variable | Purpose | Example (safe) |
|---|---|---|
| `NODE_ENV` | runtime mode | `development` |
| `API_PORT` / `WEB_ORIGIN` | API port / allowed frontend origin(s), comma-separated | `4000` / `http://localhost:5173` |
| `DATABASE_URL` | Local PGlite path or Postgres (Neon) URL; serverless requires Postgres | `pglite:./data/orbitguard.pglite` |
| `STELLAR_NETWORK` | network, testnet-only literal | `stellar:testnet` |
| `STELLAR_SECRET_KEY` | **server-only** payer secret | (generate; never commit) |
| `STELLAR_RPC_URL` / `STELLAR_HORIZON_URL` | Soroban RPC / Horizon | `https://soroban-testnet.stellar.org` / `https://horizon-testnet.stellar.org` |
| `RAIL402_TESTNET_BASE_URL` | hosted facilitator + Bazaar | `https://testnet.rail402.dev` |
| `RAIL402_NETWORK` | discovery scope (literal testnet) | `stellar:testnet` |
| `RAIL402_ASSET` | Circle Testnet USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| `RAIL402_DEMO_SELLER_ORIGIN` | demo seller hint | `https://demo.rail402.dev` |
| `LLM_BASE_URL` / `LLM_MODEL` | optional server-default Nemotron endpoint/model | `https://integrate.api.nvidia.com/v1` / `nvidia/nemotron-3-ultra-550b-a55b` |
| `LLM_API_KEY` | optional server-default NVIDIA key; blank = bring-your-own in browser | (never commit) |
| `SESSION_SECRET` | cookie signing (≥32 chars) | (random) |
| `DEMO_ACCESS_PASSWORD` | optional hosted-demo gate | (random) |

No secret value belongs in any example, log or public endpoint. A browser-supplied NVIDIA key is
held only in that tab's `sessionStorage`, is excluded from mission creation, and is never returned by
an API.

## How to run

```bash
pnpm dev            # API :4000 + frontend :5173 (builds @orbitguard/shared first)
pnpm build          # production builds (shared → API tsc → web vite)
pnpm start          # run the built API with plain Node (node dist/src/server.js)
```

`packages/shared` compiles to `packages/shared/dist` (CJS + declarations) and is the
runtime entry for the API — every root script builds it first. If you edit
`packages/shared/src` while a dev server is running, re-run
`pnpm --filter @orbitguard/shared build`.

### Frontend API endpoint

The frontend resolves its API base from the build-time variable
`VITE_API_BASE_URL` (`apps/web/src/lib/api.ts`):

- **Unset (local development):** same-origin `/api` — the Vite dev server
  proxies it to `http://localhost:4000`. No configuration needed.
- **Production builds:** `apps/web/.env.production` (committed; a public URL,
  not a secret) points at the deployed backend:
  `VITE_API_BASE_URL=https://orbitguard-theta.vercel.app/api`.
- **Temporary override** (e.g. developing the local frontend against the
  deployed API):
  `VITE_API_BASE_URL=https://orbitguard-theta.vercel.app/api pnpm --filter @orbitguard/web dev`
- **Deployed frontend:** `https://orbitguard-web-nine.vercel.app` (Vercel project
  `orbitguard-web`). It is built with the production API base above.

The deployed API must allow the frontend's origin via its `WEB_ORIGIN` CORS
setting. The production API currently allows the deployed frontend origins and
local development. Note: cookie-bound flows (personal-wallet session + signing bridge)
require cross-site cookies when the frontend and API are on different sites;
the demo-wallet and all read/public flows work without cookies.

## Testing

```bash
pnpm test           # 134 unit/integration tests, fully mocked, no network
pnpm test:e2e       # 48 Playwright browser tests (3 projections), mocked API + mock wallet; no payments
pnpm check          # lint + typecheck + test + build (must exit 0)
pnpm test:testnet   # OPT-IN live Testnet spend (ENABLE_TESTNET_SPEND=true, tiny cap)
```

Mocked tests and live tests are separate: `pnpm test` never touches the network or a signer key
(the signer path is spied on), while `pnpm test:testnet` requires explicit opt-in, a configured
Testnet account and a very small spending cap.

## Live Testnet demonstration (recorded 2026-12-16)

The settlements below are authentic and use the same guarded payment path. They were recorded by the
pre-Nemotron workflow; the current runtime reaches that path through real Nemotron tool calls and has
been smoke-tested for tool calling, but no new live-paid agentic run is claimed here. Performed against
the live Rail402 demo seller from the rotated payer
`GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE`. Full judge-facing walkthrough in
[docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

1. Mission **"Lagos City Intelligence Brief"** approved → agent purchased
   `https://demo.rail402.dev/weather?city=Lagos` (HTTP, 0.001 USDC, `domain_verified`) **and** the
   `air_quality` MCP tool at `https://demo.rail402.dev/mcp` (streamable-http, 0.001 USDC) via the
   official x402 MCP binding (payment in `params._meta["x402/payment"]`, settlement in the
   result's `_meta["x402/payment-response"]`).
2. Seller returned its challenge; policy validated network, asset, recipient, amount, caps and
   budget **before** signing → atomic reservation → server-side signing → facilitator settlement →
   decoded settlement response → Horizon confirmation → `SETTLED`.
3. Settlement transactions (verified on Stellar Testnet):
   - `3063bed8a5ec3b5bc1ce816b0954e21cf690d4b6b136302c59d2d6813025cbda` (ledger 6285375)
   - `f9278fe278d0e98af305943ddf65f1478b5ee4c80478502b9da6cb04ec3ca0bc` (ledger 6285401)
   - `43b4b1d2f062aaef2ef9309c68244de33f6241dce9509a0d529e5e242787b192` (ledger 6285405)
   - `46524e876028e362cf000ea546bf45fad3db2395e803da5abe7a0e393a813d4f` (ledger 6286706, weather)
   - `bff4ff0d4e133a214ee3b3e50d202df5e92a1f9ec2459817168ac376803dfb37` (ledger 6286707, MCP air quality)
   - Verify: `https://stellar.expert/explorer/testnet/tx/<hash>`
4. Mission **"Budget Enforcement Proof"**: first purchase settled (tx above), second purchase
   **DENIED `MISSION_BUDGET_EXHAUSTED` before signing** — signer invocations: zero; the denial is
   in the audit ledger with no transaction hash.
5. Payer balance moved by exactly the purchased amounts (230.7608648 → 230.7548648 USDC across the
   five settlements), confirming the facilitator-sponsor model end to end. The completed report
   embeds both purchased payloads (Lagos: 21 °C sunny; AQI 71 moderate) plus itemized receipts.

## Known limitations

- **MVP scope:** `exact` scheme only (`upto` is rejected by policy), single-user Testnet workspace,
  no Soroban on-chain spending contract (policy is enforced by the backend before signing — stated
  plainly, not hidden behind on-chain claims).
- **MCP purchases** use the official x402 MCP binding (in-band challenge, `_meta["x402/payment"]`,
  `_meta["x402/payment-response"]`); verified live once (air_quality) — sellers implementing only
  the HTTP transport remain the common case.
- **Horizon transient errors** surface as `Unavailable` (never as a false `0.00`); spending
  decisions never depend on that read (mission budgets govern).
- The hosted Bazaar also serves `stellar:pubnet`; the adapter filters to testnet-only, but the
  catalog itself is multi-network by design upstream.
- The recorded settlements below predate the Nemotron-only runtime; they prove the payment boundary,
  not a completed live agentic run with tool traces.
- **Vercel function duration:** the deployed API runs as a single Vercel Function with a 300-second
  maximum on the current plan. Long agentic missions can be cut off by the platform. Raising this
  requires a Vercel plan upgrade or moving mission execution to an async/background job design.

## Provider migration evidence

- [docs/evidence/PROVIDER_MIGRATION.md](docs/evidence/PROVIDER_MIGRATION.md) — incident history,
  what was retained vs replaced, verifiability notes.
- [docs/evidence/xlm402-cloudflare-522.jpg](docs/evidence/xlm402-cloudflare-522.jpg) — original
  Cloudflare 522 screenshot (byte-for-byte as captured).

## Hackathon

**Stellar Hacks — Full Orbit 2026.** Repository: <https://github.com/supreme2580/orbitguard>