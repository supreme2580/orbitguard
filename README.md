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

## Security architecture

- **Pre-sign authorization gate.** The x402 client's `onBeforePaymentCreation` hook runs OrbitGuard's
  DB-backed policy. Returning `{ abort: true }` makes the SDK throw **before** `createPaymentPayload`
  — the signer cannot be invoked for a denied payment. Proven by automated tests that spy on the
  signer: over-budget, unapproved-recipient, wrong-network, wrong-asset, wrong-scheme, spoofed-origin
  and settled-trust challenges all produce **zero signer invocations**.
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
  mission creation, never returned by an API, and redacted if an upstream error quotes it. No secret
  material in bundles, logs, events, reports, or error responses. Raw `reasoning_content` from the
  provider is dropped before persistence or display.
- **No fabricated evidence.** `SETTLED` requires a decoded `PAYMENT-RESPONSE` with `success: true`,
  a non-empty transaction id, and Horizon confirmation. Transaction hashes are never invented.

## Tech stack

- **Frontend:** React 18, Vite, Tailwind (dark, accessible, single-accent design), Zustand, React Router, Lucide icons.
- **Backend:** Node 22, Fastify, Drizzle ORM, better-sqlite3, Zod.
- **Shared:** TypeScript + Zod schemas, strict atomic-USDC helpers (BigInt-verified base units).
- **Payments:** `@x402/fetch` / `@x402/stellar` / `@x402/core` 2.34.0, `@stellar/stellar-sdk` 17.5.0 (single deduped copy), Stellar Testnet USDC SAC, Horizon.
- **LLM:** NVIDIA Nemotron 3 Ultra (`nvidia/nemotron-3-ultra-550b-a55b`) via `https://integrate.api.nvidia.com/v1`; real function/tool calling only, no deterministic fallback.
- **Tests:** Vitest (mocked, no network), Playwright browser E2E with mocked API, opt-in live Testnet spend suite.

## Architecture

```
orbitguard/
├── apps/
│   ├── web/                 # React frontend (pages: missions, approval, detail, services, activity, settings)
│   └── api/
│       └── src/
│           ├── routes/      # missions, services (Bazaar), activity, health, wallet
│           ├── services/
│           │   ├── x402/    # guarded payment client + policy gate (provider-agnostic)
│           │   ├── providers/rail402/  # Bazaar discovery adapter (client, schemas, normalization)
│           │   ├── policy/  # mission policy, approvals, lifecycle
│           │   ├── agent/   # procurement workflow + report/receipt generation
│           │   └── stellar/ # Horizon lookups, settlement verification, wallet status
│           ├── db/          # Drizzle schema + serialized transactions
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
pnpm db:push               # create SQLite tables
pnpm dev                   # API on :4000, web on :5173 (run `pnpm --filter @orbitguard/web dev` if not using root dev)
```

### Environment variables

| Variable | Purpose | Example (safe) |
|---|---|---|
| `NODE_ENV` | runtime mode | `development` |
| `API_PORT` / `WEB_ORIGIN` | API port / frontend origin | `4000` / `http://localhost:5173` |
| `DATABASE_URL` | SQLite file | `file:./data/orbitguard.sqlite` |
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
pnpm dev            # API :4000 + frontend :5173
pnpm build          # production builds (tsc + vite)
pnpm start          # run built API (node dist/server.js)
```

## Testing

```bash
pnpm test           # 97 unit/integration tests, fully mocked, no network
pnpm test:e2e       # Playwright browser flow with mocked API; no payments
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

## Provider migration evidence

- [docs/evidence/PROVIDER_MIGRATION.md](docs/evidence/PROVIDER_MIGRATION.md) — incident history,
  what was retained vs replaced, verifiability notes.
- [docs/evidence/xlm402-cloudflare-522.jpg](docs/evidence/xlm402-cloudflare-522.jpg) — original
  Cloudflare 522 screenshot (byte-for-byte as captured).

## Hackathon

**Stellar Hacks — Full Orbit 2026.** Repository: <https://github.com/supreme2580/orbitguard>