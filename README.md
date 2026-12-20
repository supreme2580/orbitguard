# OrbitGuard

**The AI decides what it needs. OrbitGuard decides what it is allowed to spend. Stellar settles the payment.**

OrbitGuard is an AI procurement control plane for autonomous research. A person approves one natural-language mission, a total Testnet USDC budget, and NVIDIA inference auth. **Nemotron 3 Ultra** then discovers and chooses paid services through real tool calls, while OrbitGuard independently validates every actual payment request against that authorization before any payment signer can run. The result is a cited report with an auditable, externally verifiable payment trail.

> **Stellar Hacks, Full Orbit 2026. Testnet only. No real funds, ever.**

## OrbitGuard is not a frontend application

Its core product is the agentic procurement and financial enforcement infrastructure that runs behind the interface. The frontend is a demonstration and observability layer: a clean way to configure missions, watch Nemotron decide, inspect each purchase, follow policy enforcement in real time, and verify Stellar settlements.

The UI exists to make the underlying system easy to understand and to test. It is not where the financial security guarantee lives. The product continues to function through its API and its CLI-driven test suite, which exercise the procurement, policy, payment-boundary, and migration behavior directly.

## Why it exists

AI agents are increasingly able to decide, on their own, which external services and data they need. Handing such an agent unrestricted access to a wallet is an unacceptable financial risk: spending would be bounded only by trust in the prompt.

OrbitGuard separates intelligence from financial authority. Nemotron owns research and natural-language reasoning. OrbitGuard owns financial authority, policy enforcement, signing, settlement verification, and accounting. The model never holds the Stellar private key and cannot sign a transaction on its own.

This is not a frontend budget validator or a payment dashboard. Enforcement happens in the backend, at the x402 payment boundary, before signing.

## Not a paywall, not a wallet, a guard

We did not build a paywall or a marketplace. The marketplace already exists (Rail402's Bazaar) and a paywall gates sellers; neither is the problem OrbitGuard solves. The real problem is handing an autonomous agent your wallet and hoping it makes smart choices. OrbitGuard is the guard in between: it authorizes a budget, validates each live payment challenge against that budget before signing, and denies anything that would overspend.

**OrbitGuard ensures you send your AI agents on a mission, not a spending spree.**

How this differs from the agent-wallet and x402 ideas already common in the ecosystem:

- It is not a paywall. It does not gate or monetize sellers; it protects the buyer.
- It is not a wallet clone. It does not custody or expose keys; the model never holds the Stellar private key.
- It is a pre-sign spending control plane. Authority is enforced at the payment boundary, before a signer runs, with atomic budget reservations and truthful outcome reporting.

On truthful outcomes: a mission always ends with an accurate status. If every purchase settles, the report says so. If the budget runs out, OrbitGuard denies the remaining purchases before signing and the report states exactly what was obtained and what was not, with no overclaiming and no invented data. That accuracy is a feature: the report you receive is exactly the report the ledger supports.

## Why Stellar

Stellar is the settlement layer of the system, not an incidental integration:

- **Stellar Testnet** is the network every demo payment settles on.
- **Circle Testnet USDC**, delivered as a Stellar Asset Contract, is the payment asset.
- **x402** is the HTTP-native payment protocol. A seller answers an unpaid request with a `402` challenge carrying machine-readable payment requirements; the buyer answers with a signed authorization. OrbitGuard implements the `exact` scheme on Stellar.
- **Rail402** supplies the discoverable paid resources (the Bazaar) and the x402 payment challenges and settlement path.
- The actual seller's payment requirements are validated before signing, and **Stellar transaction settlement is independently checked through Horizon**, so every receipt links to a publicly verifiable transaction hash.

Stellar provides settlement. OrbitGuard provides the spending authorization and enforcement layer wrapped around autonomous procurement.

## How it works

1. A user creates a mission with a natural-language objective and a total spending budget.
2. Nemotron receives the original mission prompt.
3. The model discovers available paid services through Rail402.
4. Nemotron inspects relevant services and decides which information it needs.
5. Nemotron generates purchase requests with the appropriate service parameters. It supplies only a service key and string parameters; URLs, recipients, networks, assets, schemes, and prices are resolved by the backend.
6. Each paid request passes through OrbitGuard's server-side spending enforcement.
7. OrbitGuard validates the live x402 challenge: network, asset, scheme, recipient, amount, and remaining mission budget.
8. If authorized, the backend reserves the budget atomically and only then permits the signer to create the payment.
9. The payment settles on Stellar Testnet.
10. OrbitGuard verifies the settlement on Horizon and persists the purchased payload plus the payment evidence.
11. Nemotron receives the actual purchased information and continues its research.
12. If a purchase is denied, Nemotron receives a safe, structured explanation and can adapt its research or produce a partial result.
13. The final report contains the model's answer followed by backend-generated payment receipts and budget accounting. The model never supplies transaction hashes.

```mermaid
flowchart LR
  U[User: mission + budget] --> API[OrbitGuard Mission API]
  API --> N[Nemotron 3 Ultra]
  N -->|discover / inspect| R[Rail402 Bazaar]
  N -->|purchase request| G{OrbitGuard policy gate}
  G -->|denied| N
  G -->|authorized| S[Stellar signing + settlement]
  S --> H[Horizon verification]
  H --> D[Purchased data + receipts]
  D --> N
  N --> REP[Cited report]
```

The policy gate sits between the model's intent and the signer. A denied request produces no signature and no transaction.

## Verified on Stellar Testnet

The settlements below are authentic. Each hash links to its exact Stellar Expert Testnet transaction. Denied purchases have no transaction hash by design.

| Scenario | AI decision | OrbitGuard outcome | Stellar evidence | Mission result |
|---|---|---|---|---|
| HTTP weather purchase | requested current weather | settled, 0.001 USDC | [46524e87](https://stellar.expert/explorer/testnet/tx/46524e876028e362cf000ea546bf45fad3db2395e803da5abe7a0e393a813d4f), ledger 6286706 | COMPLETED |
| MCP air quality purchase | requested air quality over MCP | settled, 0.001 USDC | [bff4ff0d](https://stellar.expert/explorer/testnet/tx/bff4ff0d4e133a214ee3b3e50d202df5e92a1f9ec2459817168ac376803dfb37), ledger 6286707 | COMPLETED |
| Early budget cap | bought one resource, requested a second | second denied `MISSION_BUDGET_EXHAUSTED`, no signature, no hash | first purchase [43b4b1d2](https://stellar.expert/explorer/testnet/tx/43b4b1d2f062aaef2ef9309c68244de33f6241dce9509a0d529e5e242787b192), ledger 6285405 | PARTIALLY_COMPLETED |
| Nemotron agentic purchase | discovered and bought weather | settled, 0.001 USDC | [5cacba77](https://stellar.expert/explorer/testnet/tx/5cacba77bc829f46002564f70e92205795c810ea4cd85349e0fc9b3a864f829a), ledger 6328318 | settled |
| Nemotron budget enforcement | bought weather, then requested air quality and forecast | both follow-ups denied `MISSION_BUDGET_EXHAUSTED`; no reservation, no `PAYMENT_SIGNED`, no hash, no settlement | only purchase [b2e3336e](https://stellar.expert/explorer/testnet/tx/b2e3336e1d948cfcd36e9deb55e194090947ca727fc996cb6712a9a91cc0374c), ledger 6328909 | PARTIALLY_COMPLETED |

For the two most recent runs the payer's balance moved by exactly the amount of the single successful purchase in each run, confirming the facilitator-sponsored model end to end. Payer: `GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE`. In the budget-enforcement run the AI genuinely initiated the denied purchases; the restriction was enforced by OrbitGuard, not by the model declining.

## Example prompts and marketplace availability

OrbitGuard buys only what is actually discoverable on the Rail402 Testnet marketplace. Marketplace availability determines what can be purchased. Listing metadata is used for discovery, not treated as verified information; data counts as obtained only after a successful purchase and retrieval. A prompt that asks for unavailable information should produce an honest partial report, not invented data.

These are examples, not hardcoded supported prompts. You can write any natural-language objective. Successful purchases require the relevant information to be available on the Rail402 Testnet marketplace at execution time, and listings can change.

- **Weather:** "Give me the current weather in Lagos. Include the temperature and conditions."
- **Weather and air quality:** "Prepare a Lagos city intelligence brief covering current weather and air quality."
- **Comprehensive research with a limited budget:** "Prepare a Lagos intelligence report covering weather, air quality, and forecast information. Research each category and explain anything you could not obtain."
- **Spending enforcement:** use a budget that covers only one available resource while asking for several categories. Nemotron will independently attempt the relevant purchases and OrbitGuard will deny the ones that exceed the budget.

## Running OrbitGuard locally

Requirements: Node.js 22 or newer (the deployed API uses Node 24), pnpm 10, Git, and internet access for NVIDIA inference and Rail402 Testnet services.

```bash
git clone https://github.com/supreme2580/orbitguard.git
cd orbitguard
pnpm install
cp .env.example .env
pnpm db:migrate     # create/upgrade the local PGlite database from checked-in migrations
pnpm dev            # API on :4000, frontend on :5173
```

`.env.example` documents every configuration value. Never commit real credentials. The placeholders you must supply for a real run are:

- `STELLAR_SECRET_KEY`: a dedicated, low-balance Testnet payer secret. A clean clone has none; run `pnpm setup:testnet` to create a fresh Testnet identity, request Friendbot XLM, and set up the USDC trustline.
- `LLM_API_KEY`: optional. Left blank, the app expects a bring-your-own NVIDIA key entered in the browser (tab-scoped, never persisted server-side). The deployed demo uses a configured server key.
- `SESSION_SECRET`: cookie signing, at least 32 characters. A dev fallback exists for local use.

A clean checkout can run the UI and the full test suite without spending anything. It cannot perform a real paid purchase until you configure a Testnet wallet and, optionally, an NVIDIA key.

## Testing from the CLI

OrbitGuard is validated by its backend behavior, not by rendering a frontend. You can verify the important parts entirely from the command line.

```bash
pnpm test        # 134 unit/integration tests (mocked, no network, no Testnet spend)
pnpm test:e2e    # 48 Playwright browser tests (mocked API + mock wallet, no payments)
pnpm check       # lint + typecheck + all tests + production build; must exit 0
```

- `pnpm test` covers spending policy enforcement, zero signer invocation on denied requests, budget exhaustion, concurrency and overspending protection, x402 challenge validation, HTTP and MCP purchases, model-facing result sanitization, report composition, and database migration and schema integrity. It uses mocks and never spends Testnet USDC.
- `pnpm test:e2e` validates the UI and user flows across desktop and mobile projections against a mocked API and mock wallet. It makes no live payments.
- Live Testnet evidence comes from separately recorded real NVIDIA, Rail402, and Stellar executions, above. An opt-in live spend suite exists (`pnpm test:testnet`, requires `ENABLE_TESTNET_SPEND=true` and a funded Testnet account) but is not part of the default checks.

**Live signing and settlement are real.** The demo-wallet payments listed above were signed server-side and settled on Stellar Testnet, with transaction hashes anyone can verify. Mocks are used only inside the automated test suites: they mock the network and spy on the signer so the suite can run in CI without spending Testnet USDC or holding credentials. The mocked tests prove the enforcement logic; the on-chain transactions prove the real path.

The CLI suite lets a reviewer inspect and validate the system without relying on a demo video or trusting screenshots of the UI. `pnpm check` also enforces clean linting, strict TypeScript, and a successful production build.

## Architecture and technology

- **Agent:** NVIDIA Nemotron 3 Ultra 550B A55B (`nvidia/nemotron-3-ultra-550b-a55b`) via `https://integrate.api.nvidia.com/v1`. Real function/tool calling only; no deterministic or extractive fallback.
- **Backend:** Node.js + TypeScript, Fastify.
- **Frontend:** React 18 + Vite, Zustand, React Router, react-markdown.
- **Database:** PostgreSQL via Drizzle ORM. Production uses Neon Postgres; local development and tests use PGlite (an in-process PostgreSQL). Checked-in versioned migrations; the schema in `apps/api/src/db/schema.ts` is the single source of truth.
- **Payments:** x402 v2 (`@x402/fetch`, `@x402/stellar`, `@x402/core` 2.34), `exact` scheme, Circle Testnet USDC Stellar Asset Contract `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`.
- **Stellar:** `@stellar/stellar-sdk` 17.5 for signing, authorization, and Horizon settlement verification. MCP purchases use the official x402 MCP binding over Streamable HTTP.
- **Marketplace:** Rail402 Testnet Bazaar and facilitator (`https://testnet.rail402.dev`).

## Security model

The frontend is not trusted as the enforcement layer. The backend validates the actual payment requirements at execution time, before signing:

- Mission authorization and expiry.
- Available budget, with atomic reservation.
- The actual x402 payment amount from the live challenge.
- Stellar Testnet network and the Testnet USDC asset.
- The `exact` payment scheme.
- An approved recipient (origin plus payTo), resolved by backend discovery at purchase time.
- Trust and policy restrictions; `settled`-only listings are rejected before signing.

The key guarantee: an AI-generated purchase request cannot cause a payment merely because the model requested it. The server-side policy gate must authorize the actual payment challenge before the signer is invoked. Budget reservations are atomic and idempotent, and concurrent purchases cannot overspend a mission. Denied requests produce no signature and no transaction. The model never receives the Stellar private key, and secrets stay server-side (a browser-supplied NVIDIA key lives only in that tab's `sessionStorage`).

## Building on the Stellar ecosystem

While researching the ecosystem we found an awarded submission on the Stellar Community Fund public submissions page:

**Rail402: x402 Facilitator + Bazaar for Stellar** (SCF #45, $125.0K awarded):
<https://communityfund.stellar.org/submissions/recyHuI44EKGLXgyn>

We discovered that project through the Stellar Community Fund's public submissions page and decided to build OrbitGuard around the ecosystem opportunity it represents: a real, grant-funded Stellar x402 infrastructure stack to build autonomous procurement on top of.

To be explicit: OrbitGuard has no affiliation with Rail402. We are not partnered with, owned by, or officially connected to the Rail402 team, and they are not a co-developer of OrbitGuard. We are only building on their public work: we use their open, grant-funded facilitator and Bazaar as the marketplace and settlement layer, and our contribution is the independent spending-authorization and enforcement layer around it. The Stellar Community Fund funded Rail402, not OrbitGuard.

## Current limitations

- **MVP scope:** `exact` scheme only (`upto` is rejected by policy), single-user Testnet workspace, and no Soroban on-chain spending contract. Policy is enforced by the backend before signing, stated plainly rather than hidden behind on-chain claims.
- **MCP purchases** use the official x402 MCP binding and have been verified live once; sellers implementing only the HTTP transport remain the common case.
- **Marketplace availability** bounds what can be purchased. Requests for unavailable information yield honest partial reports.
- **Horizon transient errors** surface as `Unavailable`, never as a false `0.00`; spending decisions never depend on that read.
- **Vercel function duration:** the deployed API runs as a single Vercel Function with a 300-second maximum. This is a platform limit on the current plan, not a product flaw; ordinary missions finish well inside it. Sustained long-running work would need a plan upgrade or an async/background job design.

## License and acknowledgements

This is a hackathon submission for Stellar Hacks, Full Orbit 2026. No license file is currently bundled in this repository.

Acknowledgements: the Stellar development team and Testnet infrastructure; the x402 protocol and its Stellar implementations; Rail402 for the grant-funded facilitator and Bazaar; NVIDIA for Nemotron inference; and the Stellar Community Fund for publishing the submissions page that motivated this work.
