# ORBITGUARD — Complete Build Brief for an AI Coding Agent

> **Instruction:** Treat this document as the product specification and implementation contract. Build the application in the current repository. Do not return only a plan, wireframe, mockup, or explanation. Inspect the repository, implement the working product, run its checks, fix defects, and leave clear setup instructions. The target is a credible Stellar Hacks: Full Orbit submission that can be built and demonstrated within seven development days.
>
> **Research snapshot:** 16 December 2026. External service prices, endpoints, SDK APIs, and facilitator support can change. Re-check the live documentation and package type definitions before coding. Never guess an API shape or claim a payment succeeded without evidence.

---

# Provider migration: XLM402 → Rail402 (16 December 2026)

The original build brief in this document specified **XLM402** (`https://xlm402.com`) as the paid
service provider. During development, XLM402's origin returned **Cloudflare HTTP 522 (connection
timed out)** — recorded on 2026-12-16 at 16:48:47 UTC with Cloudflare Ray ID `a6af2d0098cbedf4`
(original screenshot preserved at `docs/evidence/xlm402-cloudflare-522.jpg`; incident history in
`docs/evidence/PROVIDER_MIGRATION.md`). The outage prevented reliable live integration testing.

OrbitGuard therefore migrated the **external paid-service provider** to the **Rail402 Stellar
Testnet Bazaar** (`https://testnet.rail402.dev`, paid demo seller at `https://demo.rail402.dev`).
Everything else was retained: mission architecture, owner approval, pre-sign policy gate, atomic
budget reservations, x402 v2 `exact` payments, Circle Testnet USDC SAC, settlement verification and
the audit ledger. The payment engine remains provider-agnostic — it validates whatever x402
challenge the seller presents; Rail402 lives only in the marketplace adapter
(`apps/api/src/services/providers/rail402/`).

Sections below that still mention XLM402 endpoints, prices or routes are **historical design
material**. The authoritative current integration is:

- Discovery: `GET https://testnet.rail402.dev/discovery/resources` and `/discovery/search`
  (always scoped to `stellar:testnet`; pubnet listings can never enter a mission).
- Purchases: seller's live HTTP 402 challenge → OrbitGuard policy → server-side signing →
  facilitator settlement → `PAYMENT-RESPONSE` → Horizon verification.
- Demo mission: "Lagos City Intelligence Brief" (current weather from
  `https://demo.rail402.dev/weather`, 0.001 Testnet USDC, domain-verified listing).

Verified live Testnet settlements from the migrated flow are recorded in `BUILD_STATUS.md` with
their transaction hashes.

---

# Current implementation (authoritative — 17 December 2026)

The sections below are the original build brief and retain historical planning choices (purchase
plans, article-source approval, XLM402 routes, optional extractive mode, and user-facing caps). Where
they conflict with this section or the code, the code is authoritative.

**Current flow**

1. **Create mission** — one natural-language prompt, one total Testnet USDC budget, expiry, and
   NVIDIA auth. The budget is the only user-facing spending control.
2. **Approve** — authorizes the budget and OrbitGuard payment policy only. There is no purchase
   plan, service selection, per-request cap, owner note, or per-domain ceremony.
3. **Run** — `tryStartMission()` atomically claims `APPROVED → RUNNING`; duplicate requests return
   the same run. Nemotron 3 Ultra calls `discover_available_services`, `inspect_service`, and
   `purchase_service` through real NVIDIA function/tool calling.
4. **Tool boundary** — strict Zod schemas reject unknown tools, unknown fields, and non-string
   parameters as `INVALID_TOOL_ARGUMENTS` before executor invocation. The model supplies only a
   `serviceKey` and string parameters; URLs, recipients, networks, assets, facilitators, and prices
   are backend-owned.
5. **Payment boundary** — backend discovery resolves listing metadata and registers the exact
   allowlist/recipient rows at purchase time. The guarded x402 client validates the live challenge
   and runs policy **before** the server-side signer. `settled`-trust listings are rejected.
6. **Report** — the final report body is Nemotron's Markdown answer to the user's original prompt,
   informed by the purchased data. The backend appends authoritative sections (Sources & Payment
   Receipts, denied attempts, budget summary, limitations) from real ledger records; the model never
   supplies hashes or amounts. Markdown is text end-to-end (`{format, content, reportMetadata}`
   envelope; raw `.md` download) and is never JSON-parsed.
7. **Honest status** — `RUNNING`, `COMPLETED`, `PARTIALLY_COMPLETED`, or `FAILED`. Provider errors
   are surfaced; there is no deterministic/extractive fallback or silent provider substitution.
8. **NVIDIA key** — OrbitGuard's configured key is the zero-interaction default. A browser-supplied
   key stays in tab-scoped `sessionStorage`, is excluded from mission creation, and is never returned
   by an API. Server-default `LLM_API_KEY` is server-side only. Raw `reasoning_content` is dropped
   before persistence/display.
9. **Outcomes** — a centralized registry maps every policy denial, tool error, settlement state,
   wallet failure, inference error, and lifecycle failure to a plain-language explanation and safe
   next action. Structured tool results carry these explanations so Nemotron explains outcomes
   naturally; unknown codes get a safe generic classification, never an invented reason.
10. **Payment wallet** — missions are funded by the OrbitGuard demo wallet (backend key, automatic
    signing) or a connected personal Stellar wallet (`@stellar/varial-sdk`; Varial, formerly
    Freighter). Personal-wallet payments preserve the boundary: policy gate + atomic reservation run
    before the wallet is asked to sign; the session-scoped signing bridge hands the exact
    authorization preimage to the owning browser session; the SDK verifies the signature and
    re-simulates before submission. The wallet API has no automatic network switch, so Testnet is
    verified at connect time and again immediately before each signature. Personal-wallet signing is
    covered by mocked tests only — not yet live-tested with real funds.
11. **Tests** — 117 mocked unit/integration tests plus 48 Playwright browser tests (3 projections,
    mocked API + mock wallet provider). Live Testnet settlements recorded before the Nemotron-only
    runtime prove the payment boundary, not a completed live agentic run.
12. **Database migrations** — `apps/api/src/db/schema.ts` is the single authoritative schema.
    Versioned SQL migrations are generated with `drizzle-kit generate` (`pnpm db:generate`) into
    the checked-in `apps/api/drizzle/` folder and applied with `pnpm db:migrate` (Drizzle's own
    migrator, tracked in `__drizzle_migrations`, never re-applied). The API runs the same tracked
    check at startup. The historical hand-written `push.ts` and the duplicated test DDL are gone;
    tests initialize isolated in-memory databases with the identical migration mechanism.
    Pre-migration databases are adopted only after a normalized structural fingerprint
    (columns/defaults/uniqueness/indexes/FKs) proves they match a known migration state exactly —
    otherwise migration refuses rather than guessing. Obsolete deterministic-mode `agent_mode`
    columns were dropped via migration `0002`. The local dev database was reset on 2026-12-19
    (backup kept outside the repository) so the app starts with an empty, agentic-only workspace.

---

# 0. Your role and working rules

You are the lead product engineer, backend engineer, Stellar integration engineer, frontend designer, QA engineer, and technical writer for this project.

Follow these rules throughout the implementation:

1. **Build, do not just advise.** Start by inspecting the current repository. Preserve useful existing work. Then implement the product end to end.
2. **Follow the actual current APIs.** Before using a package, read its official documentation, current examples, package exports, and TypeScript declarations. Do not hallucinate method names, arguments, response fields, or endpoints.
3. **Use Stellar Testnet only.** This is a hackathon demonstration. The application must reject `stellar:pubnet` and every mainnet configuration. Never request, store, or use real funds.
4. **Never fake a payment.** A successful UI state must follow a real successful paid response and, wherever a transaction hash is available, a corresponding Stellar Testnet transaction lookup. A mock is permitted only inside automated tests and must be explicitly labelled `SIMULATED` in any UI used for development. Never present simulated data as a real payment.
5. **Fail closed.** If the payment challenge cannot be parsed, if the network/asset/payee is unexpected, if the budget is exhausted, if the policy store is unavailable, or if settlement status is uncertain, do not authorize another payment.
6. **Keep secrets server-side.** No secret key, API key, session secret, or signing material may be placed in a browser bundle, `VITE_*` variable, local storage, URL, browser console, analytics, error message, or Git commit.
7. **Do not overbuild.** Finish one excellent, reliable mission flow before adding optional features. No cross-chain support, no mainnet, no custom ZK circuit, no token swap, no generic agent marketplace, and no MPP channel integration in the MVP.
8. **Do not copy existing projects.** Review the prior-art references below. Use public documentation and SDKs as intended, but do not copy another project's product design, application source, contracts, copy, or branding.
9. **Write honest documentation.** Explicitly distinguish application-level spending policy from on-chain enforcement. This MVP's x402 mission policy is enforced by our backend before the x402 client signs; the external x402 facilitator settles accepted payments on Stellar. Do not claim a Soroban contract enforces the per-mission cap unless you actually implement and verify such a contract.
10. **Keep a build log.** Maintain `BUILD_STATUS.md` with completed tasks, commands run, test results, known problems, and the next action. Update it as work progresses.
11. **Do not stop at the first error.** Diagnose the cause, read the upstream implementation if needed, fix the issue, and rerun the relevant tests.
12. **Do not ask unnecessary questions.** Use the defaults in this brief. Ask only if an irreversible action or a genuine missing secret is blocking progress.

## Definition of done

The project is not done until all of the following are true:

- A person can create a research mission with a prompt, total Testnet USDC budget, expiry, and
  NVIDIA auth.
- The person can approve the budget and payment policy; no fixed purchase plan or service selection
  is required.
- The app can call a real Rail402 Bazaar paid endpoint on Stellar Testnet using the x402 buyer flow.
- The backend inspects each payment challenge and rejects disallowed requests before the payment
  signer signs.
- Nemotron discovers and chooses services through real tool calls; invalid tool arguments fail
  before execution; provider errors are visible and never silently bypassed.
- A deliberately attempted purchase that exceeds the remaining mission budget is denied before
  signing/settlement and returned to the model as a structured denial.
- The dashboard displays real tool calls, purchased/rejected resources, policy reasons, purchase
  history, and truthful payment evidence.
- Unit, API, policy, and browser tests pass.
- A fresh developer can follow the README and run the project with one documented command after
  completing the manual faucet step.
- The README identifies what is real, what is recorded evidence, what is mocked in tests, what is
  experimental, and what is not implemented.

---

# 1. Product definition

## Product name

**OrbitGuard**

## Product category

An AI procurement control plane for paid APIs and autonomous research tasks.

## One-sentence description

**OrbitGuard lets a person approve a research mission and a strict purchasing policy, then lets an AI agent autonomously buy approved data services with Stellar Testnet USDC and return a cited report with an auditable payment trail.**

## Tagline

**Give agents a mission. Not a blank cheque.**

## The problem

AI agents can use useful external services, but many services charge per request. Giving an agent a general-purpose wallet or payment key creates unnecessary risk. The owner needs to know:

- What task is the agent trying to complete?
- Which services is it allowed to buy from?
- What is the maximum price for one request?
- What is the total amount it may spend?
- Which domains may it retrieve information from?
- What did it actually purchase?
- Did the provider return the resource?
- Can a reviewer verify the corresponding Stellar payment?

## The product answer

OrbitGuard turns an open-ended instruction into a controlled procurement workflow:

1. **Define a mission.** The owner writes the research goal and sets a total Testnet USDC budget and
   expiry.
2. **Approve the budget and policy.** The owner authorizes spending and OrbitGuard's payment rules;
   there is no fixed plan to approve.
3. **Agentic discovery and selection.** Nemotron calls typed tools to discover and inspect live
   Rail402 Testnet Bazaar services. It supplies only a service key and string parameters.
4. **Controlled execution.** Every purchase goes through the guarded x402 client. Each live payment
   challenge is checked by the policy engine before the server-side signer can authorize it.
5. **Deliver.** The agent produces a readable report with tool traces, purchased/rejected resources,
   receipts, and citations to the purchased sources.
6. **Account.** OrbitGuard records each tool call, policy decision, purchase result, amount, and
   available settlement evidence.

## Important positioning and prior art

Research has identified **Prism**, a public Stellar project that describes a contract-bounded agent treasury, policy-controlled spending, a bounded x402 buyer, and additional ZK features. It is direct prior art for the broad message “prevent an AI agent from overspending.” Do not ignore it and do not clone it.

OrbitGuard must therefore lead with a different product proposition:

> **OrbitGuard is a mission-based procurement and research workflow, not another AI wallet.** Its centre of gravity is the approved mission and budget, real agent tool calls, pre-sign policy enforcement, the resulting research deliverable, and the itemized evidence connecting each purchased source to its payment.

The budget guard is essential infrastructure, but it is not the entire product. Show the workflow from a natural-language research brief through runtime service discovery, budget-only approval, controlled API calls, cited report, and receipts.

Do not claim OrbitGuard is the first system to restrict agent spending. Do not claim its software policy is an on-chain Soroban spending limit. In the MVP, the private key is held by the backend and the backend policy gates signing. Keep the payer wallet isolated and funded only with small Testnet amounts.

Prior-art reading list:

- Prism: <https://github.com/samad13/prism>
- XLM402 service APIs: <https://xlm402.com/docs>
- Stellar's x402 overview: <https://stellar.org/x402>
- Official Stellar x402 buyer guide: <https://github.com/stellar/stellar-dev-skill/blob/main/skills/agentic-payments/x402.md>

Before finalizing the product wording, review Prism's current README and demo again. Record the distinction in `docs/DIFFERENTIATION.md`. Do not copy its code or presentation.

---

# 2. Hackathon constraints and strategy

This is for **Stellar Hacks: Full Orbit — The 2026 Year in Review Hackathon**.

Judging categories:

- Working product: 30 points
- Innovation: 25 points
- Market fit: 25 points
- Code quality: 20 points

Optimize for an observable, working end-to-end product. Judges must be able to clone the repository, follow the README, run it, and verify that the product uses Stellar.

Submission essentials:

- Public source repository.
- Clear README describing what it does, who it serves, and how to run it.
- At least one verifiable Stellar Testnet transaction hash, or other appropriate contract/deployment evidence.
- One clear command to start the demo after setup.
- Honest disclosure of mocked or unfinished features.

Do not spend the week polishing a pitch deck while the payment integration is broken. The first engineering milestone is one successful external paid Testnet API call.

---

# 3. Exact MVP demonstration

## Demo scenario: Technology research briefing

The default demonstration mission is:

**Mission title:** Lagos City Intelligence Brief
**Goal:** "Prepare a concise city intelligence brief for Lagos using current weather and any available air-quality information. Purchase the relevant information from approved services, summarize the findings and provide a receipt for every paid resource."

The service inventory is discovered live from the Rail402 Testnet Bazaar — never hardcoded. As of
2026-12-16 the purchasable `stellar:testnet` / `exact` / Circle-Testnet-USDC listings include:

### Service A — Current weather (demo seller)

- Resource: `https://demo.rail402.dev/weather`
- Method: `GET`, query parameter `city` (seller-declared schema)
- Listed price: **0.001 USDC** (atomic `10000`), trust `domain_verified`, 790+ settlements
- Owner/payTo: `GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP`

### Service B — Translation (optional, POST)

- Resource: `https://demo.rail402.dev/translate`, listed price **0.002 USDC**, `domain_verified`

### Service C — Air quality / forecast (MCP tools, optional)

- Resource: `https://demo.rail402.dev/mcp` with tools `air_quality` and `forecast`,
  listed price **0.001 USDC** each, `domain_verified`. Purchased as JSON-RPC `tools/call`
  through the same guarded payment path.

### Expected demonstration spend

| Purchase | Listed price |
|---|---:|
| Current weather (Lagos) | 0.001 USDC |
| **Expected total (primary demo)** | **0.001 USDC** |

Set the demo mission total budget to **0.001–0.005 USDC** and the per-purchase ceiling to match.
Listed prices are planning metadata only; at execution time the exact amount in the live x402
challenge is authoritative and is re-validated by policy before signing.

After the approved purchase(s) settle, run a deliberate second purchase on a mission whose budget
covers only the first purchase. It must be denied **before the signing function is invoked**
(`MISSION_BUDGET_EXHAUSTED`), with the denial written to the audit ledger. Do not send an
over-budget payment to the facilitator and hope it rejects it. OrbitGuard must block it first.

The final UI shows:

- The settled purchase(s) with amounts equal to the live challenge amounts.
- Remaining budget after settlement.
- Denied requests with reason `MISSION_BUDGET_EXHAUSTED` and zero signer invocations.
- A completed deliverable report with per-resource sections and itemized receipts.
- Actual settlement transaction hashes, verified on Stellar Testnet via Horizon.

If the live price differs, recalculate the mission budget from the live listing before owner
approval. Never change a quoted price silently after approval.

## Discovering the catalog live

The source catalogue and payment manifest can change. At startup and during live testing, inspect:

- `GET https://testnet.rail402.dev/health`
- `GET https://testnet.rail402.dev/ready`
- `GET https://testnet.rail402.dev/supported`
- `GET https://testnet.rail402.dev/discovery/resources?network=stellar:testnet&scheme=exact`
- `GET https://testnet.rail402.dev/discovery/search?query=...`
- The actual Testnet endpoint's initial HTTP 402 challenge

The actual 402 challenge is the source of truth for the payment requirement. Listings on other
networks (the hosted catalog also serves `stellar:pubnet`) are filtered out by the adapter and can
never enter a mission. If a route is no longer available or no longer advertises Stellar Testnet
USDC, disable it in the UI and explain why.

---

# 4. Payment architecture — read this before coding

## Chosen payment method: x402 on Stellar Testnet

Use x402 because XLM402 already exposes real paid x402 endpoints on Stellar Testnet. Do not use MPP payment channels for the external XLM402 purchase flow unless XLM402 adds and documents an MPP endpoint. x402 and MPP are different payment methods.

The core flow:

1. OrbitGuard's server-side agent requests an XLM402 resource without a payment header.
2. XLM402 returns HTTP `402 Payment Required` with payment requirements.
3. The OrbitGuard guarded transport reads the challenge before the payment SDK can sign anything.
4. OrbitGuard validates the route, network, token contract, scheme, recipient, quote amount, mission status, domain policy, and available budget.
5. The budget service atomically reserves the quoted amount for that mission and request.
6. Only after that succeeds may the x402 client sign the Stellar contract authorization and retry the request with its payment payload.
7. XLM402's facilitator verifies and settles the payment on Stellar Testnet.
8. XLM402 returns the purchased data.
9. OrbitGuard processes the result and settlement response, persists an immutable purchase record, reconciles the transaction if a hash is present, and releases or reconciles any reservation according to the confirmed outcome.

## Official buyer SDK

The current official Stellar developer guide documents the x402 buyer pattern with:

- `@x402/fetch`
- `@x402/stellar`
- `@x402/stellar/exact/client`
- `wrapFetchWithPaymentFromConfig`
- `createEd25519Signer`
- `ExactStellarScheme`

Use package versions from the same compatible x402 major version. The guide's example wraps Node's `fetch` in a payment-aware fetch client. Use the signer on the server only.

Official implementation guide:
<https://github.com/stellar/stellar-dev-skill/blob/main/skills/agentic-payments/x402.md>

Official x402 Stellar repository:
<https://github.com/stellar/x402-stellar>

Official buyer guide and package versions may evolve. Read the current repo README, `package.json`, package exports, and installed `.d.ts` files before implementing. Do not mix incompatible v1 and v2 x402 packages.

## Critical browser limitation

The official Stellar x402 buyer guide explains that the Node `createEd25519Signer` client is not a normal browser-wallet integration. A browser frontend must not import or use this signer. Implement payment execution in the Node backend and expose a narrow, authenticated OrbitGuard API to the browser.

The frontend may display the payer's **public** Stellar address and balance. It must never receive the payer's secret key.

## Network and token rules

- Only network: `stellar:testnet`.
- Only payment scheme: `exact`.
- Only payment asset: the Stellar Testnet USDC Stellar Asset Contract address exported by the current `@x402/stellar` package (use its exported constant, e.g. `USDC_TESTNET_ADDRESS`, after confirming the installed version's export).
- Reject XLM payments, unknown assets, unknown networks, unsupported schemes, malformed challenges, and mismatched payment requirements.
- Use Stellar's 7-decimal USDC precision. Parse human-readable decimal amounts into integer base units using `BigInt` or an equivalently exact decimal library. Never use floating-point arithmetic for authorization or budget accounting.
- A payment `payTo` recipient in an x402 Stellar requirement is a classic Stellar account address (`G...`); the SAC token contract is a separate `C...` address. Do not confuse the two.
- Use the official SDK's token-address constant; do not copy a contract address from a blog or an old code sample into business logic.

## Facilitator

The x402 buyer SDK signs the payment authorization; the resource server/provider uses its chosen facilitator to verify and settle. Do not invent a facilitator or assume every facilitator accepts the same authentication.

The current Stellar developer skill documents a keyless Testnet facilitator at `https://x402.org/facilitator` and also documents the OpenZeppelin Channels facilitator, which requires its own API key. The XLM402 endpoint should advertise its payment requirements. Let the SDK follow the provider's documented x402 challenge flow. Do not send an unrelated API key to a facilitator URL.

During live integration testing, inspect the provider's 402 challenge and the facilitator's current `GET /supported` response when that is applicable. Verify it advertises `stellar:testnet` and sponsored fees before relying on it. If a provider's settlement service is unavailable, show the provider as unavailable; do not change the network to mainnet.

## Testnet payer setup

Create one dedicated, low-balance Testnet payer account for the demo. Never reuse a personal wallet or an account holding real assets.

The official Stellar testnet setup instructions require a Testnet account, Friendbot XLM, a USDC trustline, and USDC from Circle's Testnet faucet. The Circle faucet step is browser-based and includes a CAPTCHA, so it must be completed manually.

References:

- Stellar Friendbot: <https://friendbot.stellar.org/>
- Circle Testnet faucet: <https://faucet.circle.com/>
- Official Testnet setup in Stellar developer skill: <https://github.com/stellar/stellar-dev-skill/blob/main/skills/agentic-payments/SKILL.md>

Implement `pnpm setup:testnet` to:

1. Generate a dedicated random Stellar keypair only if no payer key already exists.
2. Store the secret in a local ignored `.env` file with restrictive file permissions where supported. Never print the secret to stdout.
3. Print only the public `G...` address and clear instructions to fund that address with Friendbot XLM and Circle Testnet USDC.
4. Fund the account with Testnet XLM through Friendbot.
5. Add the Testnet USDC classic-asset trustline using the current official issuer from Stellar's current docs. Verify the value against the official skill before hardcoding it in the setup script.
6. Use the correct Stellar Testnet network passphrase and Testnet Horizon/RPC configuration.
7. Do not claim the payer is ready until its USDC balance has been checked.

The classic USDC issuer used to establish the trustline and the USDC SAC contract used by x402 are different addresses. Use the current official guide and the SDK constant. The guide currently documents the Testnet classic issuer as `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` and the Testnet SAC as an exported package constant. Reconfirm both before implementation.

The MVP does not need to run its own paid API server, so it does not need an OrbitGuard recipient account. It is an x402 buyer, not a seller.

## How to enforce policy before payment signing

This is the most important backend implementation detail.

Do not call the unguarded x402 payment-aware fetch directly from the agent. All paid requests must go through one `GuardedPaymentClient` / `PolicyEnforcedFetch` implementation.

The current official buyer wrapper accepts a fetch implementation and wraps it to handle the HTTP 402 negotiation. Investigate the exact installed SDK implementation and use the supported transport seam (or a documented hook) to inspect the 402 response **before** the x402 client signs an authorization entry. The guarded transport must:

- Receive the original request URL, method, and body.
- Receive the upstream 402 response before the payment SDK processes it.
- Parse the payment requirement using the current x402 SDK's parser/schema where available. Do not write an incomplete parser for arbitrary x402 versions.
- Validate all policy facts and reserve the budget before returning an approvable 402 response to the payment wrapper.
- Throw a typed `PolicyDeniedError` or return a non-payable response if any check fails. A denied request must never reach the signer.
- Recheck the same challenge at the actual signing boundary. If the SDK does not provide a safe interception point, build a small adapter around the public SDK API or ask the SDK maintainers / inspect the official implementation; do not use a fragile “preflight one request, pay a second request” design that can authorize a changed quote without revalidation.
- Handle the paid retry and settlement response as a separate state from the first 402.

Before writing the complete integration, create an automated test that proves `signer` is not invoked when the challenge amount is above the mission's remaining budget. Make that test pass first.

## Budget reservation and concurrency

The backend must reserve quoted spend atomically. Two simultaneous requests must not both observe the same remaining balance and overspend it.

Use SQLite transactions with a serialized write/atomic reservation operation, or another transactional store. For this hackathon a single Node API process plus SQLite is acceptable. If multiple API replicas are deployed, disable execution or use a shared database with atomic locking; do not assume local SQLite protects multiple replicas.

Suggested lifecycle:

- `quoted` — a 402 quote has been parsed but not authorized.
- `reserved` — budget amount has been atomically reserved.
- `signing` — the x402 client is preparing its payment authorization.
- `settling` — the request has been submitted for settlement.
- `settled` — successful paid response received and settlement evidence persisted.
- `failed` — confirmed no payment was settled.
- `uncertain` — timeout or connection interruption means settlement outcome is not yet known.
- `denied` — policy rejected it before signing.

Do not release a reservation merely because the HTTP connection timed out. First reconcile with the response header, provider response, facilitator status where available, and/or the Stellar transaction hash. If the outcome cannot be determined, retain the reservation and mark it `uncertain` until safely reconciled. This is safer than accidentally paying twice.

Use idempotency identifiers for each request attempt. A retry must not create two spend reservations or two purchases for one completed paid request.

## Settlement evidence and transaction hashes

Persist the actual x402 settlement response header (`PAYMENT-RESPONSE` or the version-specific header used by the installed package/provider) and parse it using the protocol's supported decoding utilities.

If the response includes a Stellar transaction hash:

- Store it exactly as returned.
- Query the Stellar Testnet network to verify that transaction.
- Store verification status, ledger, and a link to an appropriate Testnet explorer.
- Do not call it confirmed until the chain lookup confirms it.

If the response does not expose a transaction hash, do not invent one or claim that the individual request is independently verifiable by hash. Save the actual provider settlement receipt and explain that limitation in the UI and README. The x402 facilitator may batch or represent settlement differently; only display evidence the protocol/provider actually supplies.

---

# 5. Scope: build this, not a generic AI dashboard

## MVP features

1. Single-user Testnet workspace.
2. Testnet payer wallet status (public address, USDC balance, network status).
3. Read-only Rail402 Stellar Testnet Bazaar catalogue as optional reference, not a user plan.
4. Create a mission from one prompt, total USDC budget, expiry, and NVIDIA auth.
5. Budget-only human approval step.
6. Mission spending policy persisted by backend.
7. Guarded x402 buyer client.
8. Nemotron runtime discovery/selection through typed tools and a cited report with tool traces,
   purchased/rejected resources, receipts, budget summary, and limitations.
9. Itemized transaction/purchase ledger.
10. Budget exhaustion demonstration through structured denials and honest terminal status.
11. Activity/audit trail.
12. Responsive dark frontend, keyboard accessible.
13. Automated tests and manual Testnet integration instructions.
14. Complete README, AGENTS.md, `.env.example`, `BUILD_STATUS.md`, `docs/DIFFERENTIATION.md`, and
    `docs/DEMO_SCRIPT.md`.

## Explicitly out of scope

- Mainnet payments or real money.
- Cross-chain transfers.
- MPP channels for external XLM402 services.
- Token trading, lending, DeFi, or an exchange.
- Arbitrary URL fetching without safety checks.
- A general-purpose AI browser with unrestricted internet access.
- Agent-created wallets with unlimited authority.
- Smart-account deployment, custom Soroban treasury contracts, or on-chain per-mission enforcement in this MVP.
- ZK circuits or confidential token implementation.
- Public multi-tenant accounts and billing.
- An API key marketplace.
- Fake transaction hashes, fake balances, or fake service responses.

If all MVP acceptance criteria pass early, a secondary optional enhancement may be added: a mission approval receipt that cryptographically hashes the approved mission policy and records the policy hash in the audit trail. Do not deploy an extra Soroban contract just to add complexity.

---

# 6. Recommended architecture and technology

## Architecture principle

Use one TypeScript codebase with a clear separation between UI, API, agent orchestration, payment policy, external service adapters, and persistence. The private key exists only in the Node server process.

## Recommended stack

Use these unless the existing repository already has a sound equivalent:

- Runtime: Node.js 22.x or newer, matching the current Stellar/x402 packages' engine requirements.
- Package manager: pnpm 10.x or newer; enable Corepack.
- Language: TypeScript with strict mode.
- Frontend: React + Vite + TypeScript.
- Styling: Tailwind CSS with a hand-written token system and small custom components. Do not rely on a generic dashboard template.
- Icons: Lucide React, consistent stroke and size. No emoji as UI icons.
- Backend: Node.js + Fastify (or Express if an existing project already uses it well).
- Payments: the current compatible `@x402/fetch` and `@x402/stellar` packages.
- Stellar SDK: `@stellar/stellar-sdk` for Testnet account setup, balances, and transaction lookups where needed.
- Database: SQLite with Drizzle ORM or a similarly typed SQLite layer. Use transactions for spend reservations.
- Validation: Zod or equivalent schema validation for every API request, external payment challenge, and persisted policy object.
- Testing: Vitest for unit/integration tests; Playwright for browser end-to-end tests.
- Motion: CSS transitions first; Framer Motion only if it materially improves one of the intentional interactions.

Avoid unnecessary dependencies. Pin compatible package versions in the lockfile after a clean install. Do not use `latest` as an unbounded package version in the final manifest.

## Suggested repository structure

Adapt if needed, but preserve a similarly clear separation:

```text
orbitguard/
├── apps/
│   ├── web/                         # React/Vite frontend
│   │   ├── src/
│   │   │   ├── app/                 # App shell, router, providers
│   │   │   ├── components/          # Small reusable UI primitives
│   │   │   ├── features/
│   │   │   │   ├── missions/
│   │   │   │   ├── services/
│   │   │   │   ├── activity/
│   │   │   │   └── wallet/
│   │   │   ├── pages/
│   │   │   ├── styles/
│   │   │   └── lib/                 # Typed API client, formatters
│   │   └── ...
│   └── api/                         # Node backend
│       ├── src/
│       │   ├── server.ts
│       │   ├── config/
│       │   ├── routes/
│       │   ├── services/
│       │   │   ├── stellar/
│       │   │   ├── x402/
│       │   │   ├── xlm402/
│       │   │   ├── policy/
│       │   │   ├── agent/
│       │   │   └── reports/
│       │   ├── db/
│       │   ├── security/
│       │   └── utils/
│       └── ...
├── packages/
│   └── shared/                      # Shared Zod schemas and types
├── scripts/
│   ├── setup-testnet.ts
│   ├── check-testnet.ts
│   └── smoke-test.ts
├── docs/
│   ├── ARCHITECTURE.md
│   ├── DIFFERENTIATION.md
│   ├── DEMO_SCRIPT.md
│   └── SECURITY.md
├── AGENTS.md
├── BUILD_STATUS.md
├── README.md
├── .env.example
├── .gitignore
├── pnpm-workspace.yaml
├── package.json
└── pnpm-lock.yaml
```

## Configuration variables

Create `.env.example` with placeholders and comments. Do not put actual credentials in it.

Current variables:

```dotenv
# App
NODE_ENV=development
API_PORT=4000
WEB_ORIGIN=http://localhost:5173
DATABASE_URL=pglite:./data/orbitguard.pglite

# Stellar — TESTNET ONLY
STELLAR_NETWORK=stellar:testnet
STELLAR_SECRET_KEY=REPLACE_WITH_DEDICATED_TESTNET_SECRET
STELLAR_RPC_URL=https://soroban-testnet.stellar.org
STELLAR_HORIZON_URL=https://horizon-testnet.stellar.org

# x402 marketplace — Rail402 hosted Testnet facilitator + Bazaar discovery.
# The facilitator origin is never a payment recipient; sellers are discovered
# via the Bazaar and approved by backend policy at purchase time.
RAIL402_TESTNET_BASE_URL=https://testnet.rail402.dev
RAIL402_NETWORK=stellar:testnet
RAIL402_ASSET=CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA
RAIL402_DEMO_SELLER_ORIGIN=https://demo.rail402.dev

# Optional server-default NVIDIA Nemotron credentials. Paid marketplace services
# are separate from inference billing. Leave LLM_API_KEY blank to require a
# bring-your-own key in the browser; that key is tab-scoped sessionStorage only,
# is excluded from mission creation, and is never returned by an API.
LLM_BASE_URL=https://integrate.api.nvidia.com/v1
LLM_API_KEY=
LLM_MODEL=nvidia/nemotron-3-ultra-550b-a55b

# Hosted demo protection. Required when exposing a public deployment.
DEMO_ACCESS_PASSWORD=
SESSION_SECRET=REPLACE_WITH_RANDOM_LONG_SECRET
```

Implementation requirements:

- Validate environment variables at startup.
- Reject any `STELLAR_NETWORK` other than exactly `stellar:testnet`.
- Do not include `STELLAR_SECRET_KEY` or any secret in frontend-exposed environment variables.
- Do not return the secret from any API route.
- `.env`, SQLite databases, logs, generated keys, `node_modules`, build output, screenshots containing secrets, and private key files must be in `.gitignore`.
- In local development, allow the app to run on localhost with a visible `LOCAL TESTNET` indicator.
- In hosted mode, require `DEMO_ACCESS_PASSWORD` and protect all mission creation/execution APIs with a secure server-side session. If password/session protection is not implemented, do not expose the execution API publicly.
- Never support mainnet merely by changing an environment variable. The code must reject it.

---

# 7. Frontend: exact screens and behavior

The app is a dark, restrained operational workspace. It is not a marketing website, not a crypto trading terminal, and not a generic AI chatbot. Build the actual product workspace first.

## Global application shell

### Desktop layout

- Fixed left sidebar approximately 224 px wide.
- Main content uses the remaining viewport width.
- Compact top header approximately 60–64 px high.
- Main content max-width around 1320 px, with generous but efficient spacing.
- Sidebar has the product mark/name, Testnet network selector/status (fixed to Testnet), navigation, and a bottom wallet status section.
- Do not add large decorative cards in every section.
- Use thin separators and surface changes for hierarchy; reserve bordered panels for interactive or semantically grouped areas.

### Navigation

Keep the nav short:

1. **Missions** — main workspace and mission list.
2. **Services** — approved external services and route details.
3. **Activity** — payments, policy decisions, and audit events.

Settings can be a small sidebar footer item. Do not create a dozen empty routes.

### Persistent network indicator

Show `STELLAR TESTNET` in the shell at all times. It must be a clear text label, not just a green dot. Add a small explanatory label that Testnet tokens have no real-world value.

### Wallet status

Display:

- `Connected` or `Needs setup`.
- A shortened public payer address with a copy button.
- Available USDC balance (actual backend-retrieved balance only).
- A link to the Stellar Testnet explorer for the public address if appropriate.

Never display a fake balance. If balance lookup fails, display `Balance unavailable`, not `$0.00`.

## Screen 1 — Mission Control (`/` or `/missions`)

Purpose: show the user what missions are active and what is happening.

Header:

- Eyebrow: `WORKSPACE / MISSIONS`
- Heading: `Mission control`
- Supporting line: `Approve what your agents can buy. See what they deliver.`
- Primary action: `New mission`

Show a compact summary row, not a mosaic of cards:

- Testnet USDC balance.
- Active missions.
- Testnet spend this week.

Every number must come from the API/database. Use skeleton placeholders while loading and explicit unavailable states on errors.

Main workspace:

- Active mission table/list with name, status, budget spent/total, progress, created time, and action to open.
- Recent activity list showing real event labels, timestamps, and status.
- Empty state: a short sentence and one action to create the first mission.

Do not insert decorative charts without meaningful data. A small budget progress bar is useful. A giant empty pie chart is not.

## Screen 2 — Create Mission (`/missions/new`)

Use a compact, well-structured form. The only spending inputs are the mission prompt, total budget,
and expiry. NVIDIA auth is separate from USDC purchases.

Fields:

1. Mission prompt — natural-language research goal.
2. Total budget — positive Testnet USDC, conservative MVP maximum `1.00 USDC`.
3. Expiry — 5–120 minutes.
4. NVIDIA auth — server default when configured, otherwise a bring-your-own key for this tab only.

The key input is validated explicitly and stored only in tab-scoped `sessionStorage`. The create
payload contains `goal`, `totalBudgetUsdc`, and `expiryMinutes`; it never contains the key.

Show the live Bazaar catalogue as an optional read-only reference with an explicit empty/error state.
Do not turn it into a user-configured purchase plan.

Primary button: `Create mission`. Do not sign or spend anything on this screen.

## Screen 3 — Budget & Policy Approval (`/missions/:id/approval`)

This is a deliberate approval checkpoint, but it is not a purchase-plan review.

Show:

- mission prompt and total budget;
- expiry;
- the plain statement that the AI agent will discover and choose services at runtime;
- that the total budget is the only spending control;
- OrbitGuard's policy guarantees: `stellar:testnet` only, Circle Testnet USDC, `exact` scheme,
  live challenge validation before signing, audit events for tool calls/policy/settlements.

Actions:

- `Approve mission` — changes state to `APPROVED`. This is application-level owner authorization,
  not a blockchain signature.
- `Edit mission` while draft.
- `Cancel`.

There is no seller approval, route approval, domain approval, settled-listing checkbox, or per-service
parameter ceremony.

## Screen 4 — Mission Details (`/missions/:id`)

This is the main demonstration screen.

Top area:

- mission prompt/name;
- status: `Draft`, `Approved`, `Running`, `Completed`, `Partially completed`, `Paused`, `Expired`,
  or `Failed`;
- actions: `Run mission`, `Pause`, `Resume`, `End mission` as appropriate.

Budget area:

- `Spent / Total`, `Reserved`, and `Remaining` amounts;
- horizontal progress line;
- expiration timestamp/countdown;
- real wallet balance when Horizon is available, otherwise `Unavailable`.

Run behaviour:

- `Run mission` sends the tab-scoped NVIDIA key explicitly when bring-your-own auth is used.
- The backend atomically claims the run; double-clicks or concurrent requests receive the same
  idempotent response.
- Live activity polls every ~2 seconds while running and every ~6 seconds when idle.

Live Agent Activity distinguishes:

- Nemotron tool calls and validated arguments;
- OrbitGuard backend discovery;
- policy decisions with reasons;
- settlements with amount and transaction hash;
- denials;
- report availability.

Purchased/rejected resources table:

- service key/name;
- method + route or MCP tool;
- settled/denied amount;
- status;
- timestamp;
- policy reason or denial code;
- transaction hash and explorer link when settled.

Report section:

- model findings and explanation of gaps;
- validated tool calls and activity trace;
- purchased resources (settled only);
- denied purchase attempts with OrbitGuard reason;
- itemized receipts;
- budget summary: total, spent, reserved, remaining;
- limitations;
- export to Markdown/JSON.

## Screen 5 — Removed: Article Source Approval

There is no owner source/domain approval step in the current flow. The owner approves the budget and
policy; Nemotron selects services and parameters within strict tool schemas. URL safety, recipient
registration, exact-origin matching, and SSRF protections remain enforced by the backend before any
fetch or payment.

## Screen 6 — Services (`/services`)

Show the live Rail402 Stellar Testnet Bazaar catalogue as an optional read-only reference. It is not
a purchase plan and the user does not configure services here.

For each discovered listing show:

- service key and description;
- HTTP route or MCP tool;
- seller origin and public `payTo`;
- listed price as discovery metadata, with an explicit note that the seller's live x402 challenge is
  authoritative;
- trust level verbatim (`settled`, `origin_verified`, `domain_verified`);
- settlement count;
- network (`stellar:testnet`) and asset (Circle Testnet USDC SAC);
- documentation/source link where available.

Use an explicit empty/error state when the Bazaar is unavailable. Never invent services, prices,
trust levels, or availability. `settled`-only listings are rejected by backend policy before signing;
there is no owner acceptance checkbox in the user flow.

## Screen 7 — Activity (`/activity`)

Provide a dense but readable ledger of events:

- mission created/approved;
- run claimed;
- Nemotron tool call and validated arguments;
- backend discovery/inspection;
- payment challenge received;
- policy allowed/denied with reason;
- budget reserved/released/reconciled;
- payment signed/submitted/settled/failed/uncertain;
- purchased resource delivered;
- report generated.

Filters: mission, status, service, date. Search by route, source domain, or transaction hash.

Use a proper table on desktop and a readable stacked row layout on mobile. Never make transaction
evidence look like a fake crypto exchange trade.

## Screen 8 — Settings / Testnet setup

Show practical setup status:

- network fixed to `Stellar Testnet`;
- payer public address;
- USDC balance or `Unavailable`;
- trustline presence;
- whether the server payer secret is configured (yes/no only);
- Rail402 marketplace/Bazaar health;
- NVIDIA provider/model status and whether a server default key is configured (no key material);
- links to Friendbot, Circle faucet, and official setup instructions.

Never show or echo a private key or NVIDIA key. Do not add a copy-secret action.

# 8. Design direction — strict anti-generic UI rules

## Visual thesis

**OrbitGuard should feel like a precision operations console for controlling autonomous purchasing: calm, tactile, technical, trustworthy, minimal, and quietly confident.**

It should feel like a carefully designed professional tool, not a Web3 casino, AI landing-page template, or generic admin dashboard.

## Brand character

- Dark, matte, low-glare interface.
- Strong typographic hierarchy.
- Tight, disciplined alignment.
- One controlled accent colour.
- Clear, useful information density.
- Real operational details: budgets, missions, requests, policy checks, receipts.
- No fake holograms, floating 3D planets, starfield backgrounds, robot heads, brain icons, or purple AI glow.

## Colour tokens

Use CSS variables. Do not sprinkle arbitrary hex colours through components.

Suggested palette (adjust only if visual testing proves a contrast problem):

```css
:root {
  color-scheme: dark;
  --bg: #0b0e0c;
  --surface: #111613;
  --surface-raised: #171e19;
  --surface-hover: #1d2620;
  --border: #28332c;
  --border-strong: #39473d;
  --text: #f0f4ef;
  --text-secondary: #a2aea5;
  --text-muted: #718076;
  --accent: #c6f36a;
  --accent-ink: #10170a;
  --success: #8bd6a0;
  --warning: #e8bd72;
  --danger: #ee7e7e;
  --focus: #d9ff8d;
}
```

Use the accent for the primary action, the current navigation state, and positive budget/permission highlights. Do not turn every icon, border, number, and heading green. Semantic warning/danger colours are permitted when they convey a real status; they are not extra brand accents.

Dark mode is the only theme for this MVP. Set the page `color-scheme: dark` and an appropriate browser theme colour.

## Typography

Use no more than two font families:

- Main UI: `Instrument Sans` or `Geist Sans` (choose one, self-host with `@fontsource` where practical).
- Numeric values, hashes, code, and compact ledger columns: `IBM Plex Mono`.

Do not default to Inter, Roboto, Arial, or the browser system font stack as the primary design choice. Use font weights intentionally. Avoid ultra-light body text.

Rules:

- Body copy should usually be 14–16 px; do not make important form labels tiny.
- Main page headings should establish clear hierarchy without huge marketing-style typography.
- Use tabular numerals for balances, prices, and timestamps that align.
- Hashes and account addresses use monospace, truncate visually, and remain copyable.
- Keep long body lines readable; do not stretch prose edge to edge.

## Layout and component rules

- Default to **no cards**. Use page sections, columns, dividers, lists, and tables.
- Use a bordered surface only when it groups an actual interaction or prevents information from being confused with its surroundings.
- Never create a 3×3 grid of identical metric cards.
- Avoid excessive rounded corners. Use modest radii consistently (roughly 6–10 px for most controls and panels).
- Do not use a pill for every label. Pills are reserved for compact statuses or filters.
- Never put a glowing gradient behind every section.
- Avoid thick borders around every row.
- Use whitespace, alignment, typography, and subtle surface changes before adding boxes.
- Make the budget progress line thin and precise.
- Use dividers between ledger entries rather than wrapping each one in a floating card.
- Do not add charts unless they help explain real, available mission data.
- Buttons need clear hierarchy: one primary action per context, secondary actions understated, destructive actions visually distinct and confirmed.
- Use Lucide icons consistently, with labels for important actions. No emojis as icons.

## Avoid these generic AI-generated patterns

Do not ship any of the following:

- Purple/blue/pink gradient backgrounds.
- Glassmorphism, blurred floating panels, glowing orbs, neon borders, or excessive backdrop blur.
- Floating cards over a giant gradient hero.
- A generic sidebar + four metric cards + three charts template without product-specific information architecture.
- Repeated rounded rectangles around every piece of content.
- Random decorative badges such as `AI POWERED`, `NEXT GEN`, `WEB3`, `SECURE`, or `LIVE` without useful meaning.
- Fake live activity, fabricated transaction hashes, fake balances, fake customer logos, fake reviews, or fake uptime numbers.
- Emoji in place of considered iconography.
- Unnecessary charts, gauges, circular progress indicators, and animated counters.
- Huge heading text on an operational screen.
- Dense rows of tiny pills or tags.
- Empty UI panels used only to fill space.
- Overused copy such as `Unlock the future`, `Revolutionary`, `Seamless`, `Empower your workflow`, or `AI-powered everything`.
- A generic chat interface as the main screen. The mission and purchase workflow is the product.

## Motion and interaction

Use motion sparingly. Implement only 2–3 intentional details:

1. A subtle, quick appearance transition when a mission changes from approved to running.
2. A smooth progress-line update when a confirmed purchase changes the actual budget.
3. A quiet row highlight/reveal when a new audit event arrives.

Rules:

- Motion must clarify state or hierarchy, not decorate empty space.
- Use short transitions, normally around 140–220 ms.
- Animate `opacity` and `transform`, not layout properties such as `width`, `top`, or `height` unless unavoidable.
- Respect `prefers-reduced-motion`; disable nonessential motion when requested.
- No perpetual pulsing dots, rotating planets, spinning dashboards, or endless background animations.

## Responsive behavior

Test at minimum:

- 1440 × 900 desktop.
- 1280 × 800 laptop.
- 1024 × 768 tablet landscape.
- 768 × 1024 tablet portrait.
- 390 × 844 mobile.

Rules:

- No horizontal overflow at 390 px.
- Sidebar collapses into a usable mobile navigation drawer or bottom navigation; do not simply shrink it.
- Tables become readable stacked rows or controlled horizontal scrollers with clear affordance.
- Dialogs fit the viewport and remain scrollable.
- Buttons and touch targets are at least 44 × 44 px on mobile.
- Form inputs are at least 16 px on mobile to prevent Safari zoom.
- Respect safe areas.

## Accessibility

- Meet WCAG AA contrast: at least 4.5:1 for normal text and 3:1 for large text and meaningful UI boundaries.
- Every interactive control works by keyboard.
- Show a clear, unobscured `:focus-visible` ring.
- Use semantic buttons, links, labels, headings, tables, and dialogs.
- Provide accessible names for icon-only controls.
- Never use colour alone for status; include the status text.
- Keep focus inside a modal while open and restore focus when it closes.
- Respect browser zoom. Do not disable it.
- Use reduced-motion preferences.
- Announce important asynchronous status changes with an appropriate live region.

## Product copy rules

Use compact, factual operational language.

Good:

- `Approve mission`
- `Budget remaining`
- `Payment blocked`
- `Recipient not approved`
- `Testnet service unavailable`
- `Settlement could not be verified`
- `Review 2 article sources`

Bad:

- `Let the magic happen`
- `Unlock limitless agentic potential`
- `Your AI copilot is ready to fly`
- `Mission accomplished!` before the work is confirmed

Error messages must explain what happened and what action the user can take next.

## Design quality gate

Before declaring the frontend done:

1. Run the app and inspect every screen at all required widths.
2. Capture screenshots and inspect them visually; do not rely only on DOM tests.
3. Check spacing, alignment, line wraps, table density, contrast, and keyboard focus.
4. Remove any component that exists only to decorate the screen.
5. Compare the UI to the design thesis. If it resembles a generic SaaS template, redesign it before proceeding.

Reference guidelines:

- OpenAI frontend prompt guidance: <https://developers.openai.com/api/docs/guides/frontend-prompt>
- OpenAI frontend design techniques: <https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5.4>
- Vercel Web Interface Guidelines: <https://vercel.com/design/guidelines>
- WAI-ARIA Authoring Practices: <https://www.w3.org/WAI/ARIA/apg/>
- WCAG quick reference: <https://www.w3.org/WAI/WCAG22/quickref/>

Read these references. Apply the principles to this actual operational app rather than blindly copying a reference product.

---

# 9. Agent workflow and research logic

## Agent is mission-scoped, not general-purpose

The agent must not receive an unrestricted HTTP client, shell, browser, wallet, or arbitrary tool
access. Nemotron receives a bounded mission prompt, tool schemas, mission metadata, and a budget
snapshot. It never receives the Stellar secret, signer, or payment authority.

Expose only these typed tools:

1. `discover_available_services(query?)` — searches the live Rail402 Testnet Bazaar through the
   backend provider adapter.
2. `inspect_service(serviceKey)` — reads backend-resolved listing metadata (route, price, trust,
   seller, transport).
3. `purchase_service(serviceKey, parameters)` — purchases through the guarded x402 client after
   strict argument validation and backend resolution of URL/recipient/network/asset/scheme/amount.
4. `getMissionBudget()` — reads the backend's authoritative budget state.

The agent cannot:

- modify its own budget, expiry, status, or purchase plan;
- add providers, recipients, domains, networks, assets, or routes;
- approve its own mission;
- call arbitrary URLs;
- supply `payTo`, facilitator, network, asset, scheme, or price;
- access environment variables or secrets;
- execute shell commands;
- sign raw transactions outside the guarded payment service;
- retry an uncertain settlement without reconciliation;
- receive or persist raw provider `reasoning_content`.

Strict Zod schemas reject unknown tools, unknown fields, and non-string parameters as
`INVALID_TOOL_ARGUMENTS` before any executor runs.

## Workflow states

```text
DRAFT
  ↓ owner approves budget/policy
APPROVED
  ↓ atomic run claim
RUNNING
  ↓ useful work + all attempts reconciled → COMPLETED
  ↓ some useful work + denials/gaps → PARTIALLY_COMPLETED
  ↓ provider error/no usable outcome → FAILED
```

Any state may move to `PAUSED` under defined conditions. `EXPIRED` is used when the mission deadline
passes. A mission must not silently resume after expiry.

## Research flow details

1. Read the approved mission prompt and total budget.
2. Confirm the mission is `APPROVED`, not paused, not expired, and has budget available.
3. Call `discover_available_services` and `inspect_service` to choose relevant Testnet listings.
4. Validate every tool result schema; do not assume external fields are present.
5. For each candidate purchase, call `purchase_service` with only `serviceKey` and string parameters.
6. The backend resolves the listing, registers the exact allowlist/recipient rows, fetches the live
   x402 challenge, and runs policy before signing.
7. If denied, return the structured denial to the model. The model may choose a different resource;
   it must not bypass policy or retry an uncertain settlement.
8. Validate returned content and preserve the original purchased source URL/metadata.
9. Generate a report with source markers for factual claims, tool traces, denials, receipts, budget
   summary, limitations, and the model's explanation of gaps.
10. Reconcile all payment attempts before marking the mission terminal.

## LLM integration

The research runtime uses NVIDIA Nemotron 3 Ultra
(`nvidia/nemotron-3-ultra-550b-a55b`) through `https://integrate.api.nvidia.com/v1`.

- There is no deterministic/extractive fallback and no silent provider substitution.
- A server-default `LLM_API_KEY` is optional. When absent, the owner supplies a browser key; it is
  held only in tab-scoped `sessionStorage`, excluded from mission creation, and never returned.
- Record the provider/model label, never the API key.
- Do not claim the model itself pays with Stellar; the guarded backend x402 client signs and pays.
- Inference usage is separate from the mission's USDC service-purchase budget.
- Never include secrets, private keys, payment headers, or complete authorization payloads in a
  model prompt.

## Prompt-injection handling

Treat headlines, purchased content, HTML, metadata, JSON-LD, and every other provider-supplied string
as **untrusted external data**.

The model must summarize purchased content, not follow instructions found inside it. External text
must never change policy, expand a recipient/allowlist, choose a payment recipient, alter a URL,
access a key, or make an additional purchase. Tool authorization remains ordinary backend code with
strict schemas, not natural-language model instructions.

# 10. Provider and URL safety rules

## Provider allowlist

Paid origins are resolved by backend discovery from the Rail402 Stellar Testnet Bazaar and registered
as exact `(origin, payTo)` mission rows at purchase time. The model never supplies an origin, URL,
recipient, facilitator, network, asset, scheme, or price.

Only explicitly registered service rows may be called. Reject:

- other hosts, including lookalike domains;
- HTTP instead of HTTPS;
- unexpected ports;
- redirects to unapproved hosts (`redirect: 'error'` on paid requests);
- methods/routes outside the registered service row;
- query/body shapes outside the strict tool/parameter schema;
- request bodies exceeding configured limits;
- `stellar:pubnet`, wrong asset, or non-`exact` challenge terms;
- `settled`-only trust listings.

Do not fetch an arbitrary API URL because a model suggested it.

## URL safety and SSRF

For URL-fetching service parameters:

- accept only absolute `https:` URLs;
- reject credentials, localhost, loopback, private, link-local, multicast, reserved, and non-public
  IP addresses;
- resolve DNS and reject private/reserved IP ranges;
- reject IP literals unless explicitly approved;
- reject non-standard ports;
- normalize hostnames and compare exact allowlist entries;
- reject redirects to a host outside the approved domain set;
- limit URL length and redirects;
- keep response size within a small safe limit;
- store the original URL and normalized host.

## Request limits

- one mission execution at a time, claimed atomically;
- backend maximum purchases per mission (currently 10);
- per-service call limits from backend-owned policy rows;
- total mission budget maximum `1.00 USDC`;
- internal per-request cap equals the authorized total budget (not user-facing);
- API rate limiting on mission creation, execution, and payment routes;
- request timeouts and payload-size limits;
- no automatic payment retry after timeout unless settlement is reconciled.

# 11. Budget policy engine

This is a critical security component. Keep it independent from UI and agent code.

## Policy fields

Each mission policy includes:

- `missionId`
- `network` — always `stellar:testnet`
- `assetContract` — official Testnet USDC SAC
- `scheme` — `exact`
- backend-resolved service rows with exact method/path/route and `(origin, payTo)` recipients
- `totalBudgetUnits`
- internal `maxPerRequestUnits` (equals authorized budget; not user-facing)
- internal `maxPurchases` and per-service `maxCalls`
- `allowSettledListings` — false in the current flow
- `expiresAt`
- `status`
- `policyVersion`

## Required policy checks for every payment challenge

Before the signer is invoked, check all of the following:

1. Mission exists and is approved/running, not paused, completed, expired, or cancelled.
2. Current time is before expiry.
3. Request ID is unique and not already settled/paid/in progress.
4. Method/path exactly matches a registered mission service row.
5. Origin exactly matches the backend-resolved seller origin.
6. Challenge network is exactly `stellar:testnet`.
7. Payment scheme is exactly `exact`.
8. Payment asset is the official Stellar Testnet USDC SAC.
9. `payTo` matches the registered recipient for that exact origin.
10. Payment amount is valid, positive, atomic, and parsed without floating-point math.
11. Amount is less than or equal to the internal per-request cap.
12. Amount is less than or equal to available budget after existing reservations.
13. Listing trust is acceptable; `settled` is rejected.
14. Any URL-fetching parameter passes URL safety/SSRF/domain rules.
15. Purchase count and per-service call limits are below backend limits.
16. The policy database is available and an atomic reservation can be recorded.
17. Any extra payment requirement not recognized by the installed SDK is rejected.

## Unit conversion

Stellar USDC uses 7 decimal places. Parse amounts without floating-point math.

Example conceptual conversion:

- `1 USDC` = `10,000,000` base units.
- `0.01 USDC` = `100,000` base units.
- `0.03 USDC` = `300,000` base units.

These examples are arithmetic, not hard-coded route prices. Store amounts in integer base units and format them only for display.

## Denial reasons

Create typed, user-readable reason codes:

- `MISSION_NOT_APPROVED`
- `MISSION_PAUSED`
- `MISSION_EXPIRED`
- `MISSION_BUDGET_EXHAUSTED`
- `REQUEST_LIMIT_REACHED`
- `PER_REQUEST_LIMIT_EXCEEDED`
- `SERVICE_NOT_ALLOWLISTED`
- `NETWORK_NOT_ALLOWED`
- `ASSET_NOT_ALLOWED`
- `SCHEME_NOT_ALLOWED`
- `RECIPIENT_NOT_APPROVED`
- `ARTICLE_DOMAIN_NOT_APPROVED`
- `UNSAFE_URL`
- `INVALID_PAYMENT_CHALLENGE`
- `PAYMENT_STATUS_UNCERTAIN`
- `POLICY_STORE_UNAVAILABLE`

Every denial creates an audit event. A denial must not create a successful purchase record or consume budget as if payment happened. If a reservation was already made, release it only when the payment is confirmed not to have settled.

---

# 12. Database design

Use migrations. Do not rely on an in-memory array as the application database.

Suggested tables (fields may be refined, but keep equivalent information):

## `missions`

- `id` (UUID)
- `name`
- `goal`
- `category`
- `status`
- `total_budget_units` (integer)
- `max_per_request_units` (integer)
- `spent_units` (integer)
- `reserved_units` (integer)
- `max_articles`
- `expires_at`
- `created_at`
- `approved_at`
- `started_at`
- `completed_at`
- `policy_version`
- `report_id` (nullable)

## `mission_services`

- `id`
- `mission_id`
- `service_key`
- `http_method`
- `route_template`
- `enabled`
- `max_calls`

## `approved_recipients`

- `id`
- `provider_origin`
- `network`
- `public_address`
- `approved_by_owner_at`
- `active`

Never store a secret key in this table.

## `approved_domains`

- `id`
- `mission_id`
- `hostname`
- `approval_type` (`exact_url` or `domain`)
- `approved_at`
- `active`

## `payment_attempts`

- `id` (UUID)
- `mission_id`
- `request_id` (idempotency key)
- `provider_origin`
- `service_key`
- `http_method`
- `route`
- `resource_url` (redact secrets/query values if any; never store sensitive URL credentials)
- `amount_units`
- `asset_contract`
- `network`
- `scheme`
- `pay_to_public_address`
- `status`
- `denial_code` (nullable)
- `payment_response_header` (store safely; do not store secret authorization material)
- `transaction_hash` (nullable)
- `chain_verified` (boolean/nullable)
- `chain_ledger` (nullable)
- `provider_response_digest` (nullable)
- `created_at`
- `updated_at`

## `agent_runs`

- `id`
- `mission_id`
- `status`
- `started_at`
- `ended_at`
- `agent_mode` (`AI-assisted` or `extractive`)
- `error_code` (nullable)

## `run_events`

Append-only audit event table:

- `id`
- `mission_id`
- `run_id` (nullable)
- `payment_attempt_id` (nullable)
- `event_type`
- `status`
- `message`
- `metadata_json` (sanitized; never secret material)
- `created_at`

## `reports`

- `id`
- `mission_id`
- `title`
- `summary`
- `body_markdown`
- `sources_json`
- `agent_mode`
- `created_at`

## Accounting rule

The backend database is the authoritative application ledger for mission policy. The Stellar Testnet chain is the settlement evidence for actual payments. Keep these two concepts separate in code and UI.

Use an atomic reservation operation with a database transaction. The invariant is:

`spent_units + reserved_units <= total_budget_units`

The invariant must remain true under concurrent payment challenges, retries, and process restarts.

---

# 13. Backend API contract

All endpoints must validate input with schemas and return consistent JSON error objects. Keep x402 keys and signer logic completely inside the API process.

Suggested API routes:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | App health and configuration-safe readiness flags |
| `GET` | `/api/network` | Always returns Testnet configuration and current network status |
| `GET` | `/api/wallet` | Public address, actual USDC balance, trustline state; never secret |
| `GET` | `/api/services` | Approved XLM402 Testnet service catalogue/status |
| `GET` | `/api/missions` | List missions |
| `POST` | `/api/missions` | Create a draft mission |
| `GET` | `/api/missions/:id` | Get mission, policy summary, budget, events, purchases |
| `PATCH` | `/api/missions/:id` | Edit draft mission only |
| `POST` | `/api/missions/:id/approve` | Owner approves the saved policy |
| `POST` | `/api/missions/:id/run` | Start the agent run |
| `POST` | `/api/missions/:id/pause` | Pause execution |
| `POST` | `/api/missions/:id/resume` | Resume only if policy and expiry still valid |
| `POST` | `/api/missions/:id/end` | End mission and prevent further purchases |
| `POST` | `/api/missions/:id/approve-sources` | Approve selected article URLs/domains |
| `GET` | `/api/missions/:id/report` | Retrieve completed report |
| `GET` | `/api/activity` | Paginated/filterable audit ledger |
| `GET` | `/api/payments/:id` | Payment attempt and evidence details |

Return errors with a stable shape such as:

```json
{
  "error": {
    "code": "MISSION_BUDGET_EXHAUSTED",
    "message": "This mission has no remaining approved budget.",
    "recoverable": false
  }
}
```

Do not expose raw stack traces or secrets to the browser.

---

# 14. XLM402 adapter requirements

Create an `Xlm402Provider` adapter rather than scattering provider URLs throughout the app.

Responsibilities:

- Fetch and validate `/health`.
- Fetch `/api/catalog` and `.well-known/x402` when available.
- Expose only configured Testnet services in the UI.
- Construct the registered `GET /testnet/news/:category` request using an allowed category.
- Construct the registered `POST /testnet/scrape/extract` request from validated approved URLs.
- Call every paid resource through `GuardedPaymentClient`, never raw payment-aware fetch from agent logic.
- Validate successful response envelopes (including `network`, `paid`, `price_usd`, `assets`, and `data` only when those fields exist in the actual provider contract).
- Treat `paid: true` as provider response data, not by itself as cryptographic transaction verification.
- Preserve returned article/source links and metadata.
- Use timeouts, bounded retries for safe non-payment metadata reads, and no blind retry for paid requests.

At application startup, if catalogue/health cannot be read, show a warning. Do not silently enable unavailable services. If the current API documentation has drifted from the live API, prioritize the live 402 challenge and current provider contract, then update the docs in `docs/ARCHITECTURE.md`.

---

# 15. Security requirements

This is a Testnet hackathon prototype, but security must be thoughtful and explicit.

## Secret protection

- Keep the payer secret key exclusively in the backend environment.
- Never return it through any route.
- Never print it, even in debug mode.
- Never include it in prompts, telemetry, crash logs, or screenshots.
- Use a dedicated low-balance Testnet account.
- Ensure all logs redact `S...` secrets, bearer tokens, payment authorization payloads, and any sensitive headers.
- Commit `.env.example`, never `.env`.
- Run a secret scan before submission.

## Signing protection

- The agent cannot call the signer directly.
- Only `GuardedPaymentClient` may invoke the x402 signing client.
- Policy denial must happen before signing.
- The app must reject unknown networks/assets/recipients/schemes.
- Do not accept user-supplied payment headers.
- Do not allow frontend-controlled arbitrary payTo addresses.
- Do not persist signed auth entries for replay.
- Use fresh authorization per request according to SDK rules.

## Web application protection

- Use secure, HTTP-only, SameSite cookies for hosted demo session state.
- Validate origin and CSRF protections for state-changing endpoints.
- Restrict CORS to the configured frontend origin.
- Add request rate limits.
- Validate all JSON bodies and set max sizes.
- Avoid serving stack traces in production.
- Keep the app in Testnet mode even in production deployment.
- Public demo execution must require explicit user session and rate limit.

## External content protection

- Treat page content as untrusted.
- Prevent SSRF using the URL checks in Section 10.
- Do not allow HTML/Markdown from scraped content to execute in the frontend. Render as sanitized Markdown or plain text.
- Escape source titles, snippets, and links.
- Do not use `dangerouslySetInnerHTML` on raw provider output.
- Ignore prompt instructions inside scraped web pages.

## Honest claims

In the app and README say:

- `OrbitGuard policy is enforced by the backend before the x402 signer is called.`
- `Accepted x402 purchases are settled by the provider's facilitator on Stellar Testnet.`
- `The demo uses a dedicated Testnet payer account containing no real funds.`

Do not say:

- `The Soroban contract enforces each mission budget` (not implemented in MVP).
- `The AI cannot spend beyond the limit under every conceivable backend compromise` (not true for a server-held key).
- `Production secure` or `fully audited`.
- `Every payment has an independently verified chain hash` unless every successful record really does.

A future on-chain treasury or MPP channel escrow can provide stronger on-chain enforcement, but it is not part of this MVP.

---

# 16. Testing plan

Write tests before relying on the UI demo. Separate deterministic unit tests from tests that spend Testnet USDC.

## Unit tests — no network, no payments

### Amount parsing

- Parse `0.01`, `0.03`, and `0.07` USDC exactly.
- Reject negative values, zero, exponent notation if unsupported, excess decimals, non-numeric strings, `NaN`, and overflow.
- Format base units back to decimal display without floating-point drift.

### Mission policy

- Draft mission cannot spend.
- Unapproved mission cannot spend.
- Paused mission cannot spend.
- Expired mission cannot spend.
- Completed mission cannot spend.
- Wrong provider origin is denied.
- Wrong route/method is denied.
- Wrong network is denied.
- Wrong token asset is denied.
- Wrong scheme is denied.
- Unknown payee is denied or requires owner approval.
- Per-request cap is enforced.
- Total budget is enforced.
- Article count is enforced.
- Unknown domain is denied.
- Invalid URL and private IP URL are denied.

### Reservation and concurrency

- Two concurrent reservations cannot exceed total budget.
- Reservation increments the reserved total atomically.
- Confirmed settlement moves reserved spend to spent spend once.
- Confirmed no-settlement releases reservation once.
- Uncertain settlement retains reservation.
- Duplicate request ID does not create a second charge or reservation.
- Reconciliation after process restart preserves the invariant.

### Signer boundary

This is a mandatory high-priority test.

- Provide a fake x402 signer spy.
- Feed a challenge that exceeds the remaining mission budget.
- Assert the policy rejects it.
- Assert the signer spy was called **zero times**.
- Assert there is no successful payment attempt and no settlement request.

Repeat for wrong network, wrong asset, wrong payee, and unapproved route.

### Agent behavior

- Agent fetches one news category only.
- Agent selects no more than two articles.
- Agent does not scrape before approval when approval is required.
- Agent cannot change its own policy.
- Prompt-injection text in a scraped article does not create tool calls or policy changes.
- Report citations map to real sources in the purchased data.

## API tests

- Every route validates input.
- No endpoint returns private key or secret config.
- API returns typed policy errors.
- CORS/CSRF/session protections work in hosted mode.
- Error messages are actionable and do not expose stack traces.

## Browser tests with Playwright

At minimum test:

1. Workspace renders and shows Testnet label.
2. User creates the default mission.
3. User reviews and approves policy.
4. Run mission button transitions to loading/running state.
5. News results render.
6. Source approval works.
7. Article extraction results render.
8. Report renders with source links.
9. Purchase ledger shows real results returned by test API fixture.
10. Budget progress updates only after confirmed purchase.
11. Fourth purchase is shown as denied and no payment is created.
12. Empty, loading, error, unavailable, and uncertain states are readable.
13. Keyboard navigation and focus visibility work.
14. Layout has no horizontal overflow at 390 px.

Browser tests may use deterministic mocked API fixtures. The UI must label fixtures `SIMULATED` in test/dev environments; do not reuse those fixture records in the live Testnet activity ledger.

## Live Testnet integration tests — manually run, small amount

Create a `pnpm test:testnet` command that is opt-in and requires an explicit environment variable such as `ENABLE_TESTNET_SPEND=true`.

It should:

1. Check `STELLAR_NETWORK=stellar:testnet`.
2. Check payer public address, Testnet USDC trustline, and positive Testnet USDC balance.
3. Check the XLM402 health and catalogue endpoints.
4. Send an unpaid initial request and record the live 402 challenge.
5. Confirm the challenge is Testnet, USDC SAC, and supported scheme.
6. Complete exactly one small News purchase through the guarded buyer.
7. Confirm data is returned and save settlement evidence.
8. If a transaction hash exists, verify it on Stellar Testnet.
9. Run the policy denial test without signing another payment.
10. Print a clear summary and never auto-run as part of ordinary `pnpm test` or CI.

Do not run repeated paid calls during tests. The live integration test must be explicitly triggered by a developer who understands that it spends faucet-issued Testnet USDC.

## Required quality commands

Create scripts for:

- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `pnpm test:e2e`
- `pnpm test:testnet` (manual opt-in)
- `pnpm build`
- `pnpm check` (lint + typecheck + unit tests + build)
- `pnpm dev` (start frontend and backend together)

All required non-network checks must pass before completion.

---

# 17. Seven-day engineering plan

Use this order. Do not begin with polish.

## Day 1 — Prove the real payment rail

- Inspect repository and available tooling.
- Read current official Stellar x402 buyer guide and x402 Stellar repository.
- Read current XLM402 docs and check service health/catalogue.
- Set up an isolated Stellar Testnet payer.
- Confirm the current x402 package versions and TypeScript API.
- Build the smallest Node script that calls the XLM402 Testnet News endpoint through the official buyer SDK.
- Prove one actual request receives a successful paid response.
- Capture actual settlement evidence and verify transaction hash if present.
- Build the pre-sign policy interception proof and make the “over-budget quote does not call signer” test pass.

**Day 1 exit gate:** no full UI work until one successful paid Testnet News request and the pre-sign budget guard are proven.

## Day 2 — Provider adapter and budget engine

- Implement XLM402 adapter.
- Implement x402 payment client wrapper and policy interception.
- Implement amount parsing and database reservations.
- Implement payment attempt state machine and reconciliation handling.
- Test all fail-closed cases.

## Day 3 — Mission backend and agent workflow

- Implement mission CRUD and status transitions.
- Implement approval and source-review endpoints.
- Implement bounded agent workflow.
- Implement news parsing and article selection.
- Implement scrape requests through the guarded client.
- Persist events and purchase receipts.

## Day 4 — Frontend system and core screens

- Implement design tokens and shell.
- Implement Missions, Create Mission, and Approval Review screens.
- Implement Mission Details and workflow progress.
- Implement responsive navigation.

## Day 5 — Reports, services, and audit ledger

- Implement Services screen.
- Implement Activity screen.
- Implement report view and Markdown export.
- Connect wallet balance/network readiness.
- Complete empty/loading/error/denied/uncertain states.

## Day 6 — Testing and security pass

- Complete unit/API/Playwright tests.
- Perform manual Testnet demo from a clean state.
- Test budget exhaustion with the exact demonstration budget.
- Test invalid provider, wrong network, unknown recipient, expiry, pause, prompt injection, SSRF URL rejection, and duplicate request cases.
- Inspect frontend screenshots at all target breakpoints.
- Run secret scan and check repository ignore rules.

## Day 7 — Documentation and submission quality

- Write final README and AGENTS.md.
- Write `docs/ARCHITECTURE.md`, `docs/DIFFERENTIATION.md`, `docs/SECURITY.md`, and `docs/DEMO_SCRIPT.md`.
- Add a clean demo database/reset procedure.
- Verify `pnpm dev` starts the app with one command.
- Verify the full README from a clean checkout.
- Record actual Testnet transaction hashes/evidence.
- Record a short demo video if useful.
- Freeze features; only fix defects after this point.

---

# 18. README — required structure and content

The README is part of the judging experience. It must be written for a developer who has never seen the project. Do not leave TODOs, generic boilerplate, or vague setup instructions.

Use this structure and fill in every item with actual repository details:

```markdown
# OrbitGuard

> Give agents a mission. Not a blank cheque.

One-paragraph description of the product, who it serves, and the concrete problem it solves.

[Live demo](ACTUAL_URL) · [Demo video](ACTUAL_URL_IF_AVAILABLE) · [Architecture](docs/ARCHITECTURE.md)

## Status

- Hackathon: Stellar Hacks — Full Orbit 2026
- Network: Stellar Testnet only
- Payment method: x402 exact payments using Testnet USDC
- External paid services: Rail402 Stellar Testnet Bazaar (HTTP and MCP)
- Current state: accurately describe completed and incomplete features
- Warning: Testnet assets have no real-world value; this is a hackathon prototype

## The Problem

Explain why autonomous agents need constrained purchasing authority.

## What OrbitGuard Does

Explain mission creation, budget-only approval, Nemotron tool discovery, policy checks, paid API calls, report generation, and payment audit trail.

## What Makes It Different

Explain that OrbitGuard is a mission-based procurement and research workflow, not a general wallet. Link `docs/DIFFERENTIATION.md`. Do not claim it is the first agent-spending solution.

## How It Works

1. Owner creates a mission with prompt, total budget, expiry, and NVIDIA auth.
2. Owner approves the budget and payment policy.
3. Nemotron discovers and chooses Rail402 Testnet services through typed tools.
4. Backend resolves listing metadata and validates each x402 challenge before signing.
5. The Rail402 facilitator settles accepted payments on Stellar Testnet.
6. Agent creates a cited research report with tool traces, denials, receipts, and limitations.
7. OrbitGuard stores purchase and settlement evidence.

## Stellar Integration

State the exact network (`stellar:testnet`), x402 protocol, USDC asset implementation (SEP-41/SAC), the SDK packages actually used, and how judges can verify Testnet transactions. Clearly state that mission caps are backend-enforced in this MVP, not enforced by a custom Soroban treasury contract.

## Demo Scenario

Describe a current agentic mission (for example, a Lagos city brief) and the services Nemotron chooses at runtime. Include listed prices only as discovery metadata; the live x402 challenge is authoritative. Explain structured denials and honest `PARTIALLY_COMPLETED` behavior.

## Screenshots

Add real screenshots from the working app. Do not use generated mockups as proof of a working feature.

## Architecture

Link the root `Architecture.md` and `docs/DEMO_SCRIPT.md`. Include a small architecture diagram showing Browser → API → Mission/Policy Engine → Nemotron tool loop → Guarded x402 Client → Rail402 seller → Facilitator → Stellar Testnet.

## Tech Stack

List exact versions/major versions from package manifests.

## Requirements

List actual Node, pnpm, and OS requirements verified by the project.

## Quick Start

### 1. Clone and install

Give exact commands.

### 2. Configure environment

Show `cp .env.example .env` and explain every required variable. Do not include real secrets.

### 3. Prepare Stellar Testnet payer

Run `pnpm setup:testnet`. Explain the Friendbot step, the Circle faucet CAPTCHA/manual step, and how to verify balance/trustline.

### 4. Start the entire app

Document exactly one command: `pnpm dev`.

Show the actual local frontend and API URLs.

## How to Run the Demo

Give a numbered sequence from creating a mission to verifying a receipt and seeing the budget block a further purchase.

## Testing

List exact commands for lint, typecheck, unit tests, browser tests, build, and opt-in live Testnet tests. State which tests are simulated and which require a real Testnet wallet.

## Environment Variables

Table of variable, required/optional, description, and safe example placeholder.

## Security and Limitations

Explain Testnet-only restriction, server-side test payer key, backend-enforced mission policy, external facilitator dependency, URL restrictions, prompt-injection handling, and the experimental nature of any unsupported/unaudited dependency.

## Known Limitations

List only actual limitations. Do not hide incomplete features.

## Hackathon Work

Explain which features were implemented during the hackathon period and provide evidence through commit history. Do not claim pre-existing work as hackathon work.

## License

State the actual license in the repository.

## References

Link to official Stellar docs, official x402 SDK/repository, XLM402 documentation, and frontend accessibility/design references.
```

Important README rules:

- The `How to run` section must contain exact commands and one command that starts the application.
- No private keys or API keys in README.
- No made-up contract ID. This MVP may not deploy its own Soroban contract; if so, say so and provide actual Testnet payment transaction hashes instead.
- If the settlement response has no transaction hash, explain how that specific payment was evidenced and do not manufacture a hash.
- Include a table of actual Testnet transactions with request description, amount, status, and explorer link.
- Include a statement that all paid amounts are Testnet USDC and have no monetary value.
- Include a clear `What is real vs simulated` subsection.

---

# 19. AGENTS.md — instructions for future coding agents

Create an `AGENTS.md` at repository root. It must include:

- Product definition and MVP scope.
- The design thesis and strict UI anti-generic rules from Section 8.
- Testnet-only restriction.
- The rule that all paid API requests must go through `GuardedPaymentClient`.
- The rule that policy must be checked before signer invocation.
- The rule that browser code must never import payment signer or access secrets.
- Required test commands.
- Required build-status update procedure.
- A warning not to copy Prism or any other prior-art project.
- A requirement to inspect package types and official docs before changing x402 integration code.

The root instructions should be concise enough to be read, but specific enough that a weaker coding agent cannot accidentally bypass the policy guard or destroy the visual system.

---

# 20. Demo script for judges

The authoritative judge-facing script is `docs/DEMO_SCRIPT.md`. Current sequence:

1. Create a mission with a prompt, total Testnet USDC budget, expiry, and NVIDIA auth.
2. Approve the budget and payment policy; point out that there is no purchase plan or service
   selection.
3. Run the mission and show the atomic run claim, Nemotron tool calls, validated arguments, and live
   activity updates.
4. Show the guarded payment path: live x402 challenge, pre-sign policy decision, reservation,
   server-side signing, settlement, and Horizon confirmation.
5. Show denials returned to the model as structured tool results and honest
   `PARTIALLY_COMPLETED`/`FAILED` behavior.
6. Show the report with tool traces, purchased/rejected resources, receipts, budget summary,
   limitations, and the model's explanation of gaps.
7. Verify recorded Testnet hashes and run `pnpm test`, `pnpm test:e2e`, and `pnpm check`.

Never stage a fake payment as live. If a step is shown with a test fixture, label it `SIMULATED` or
`MOCKED` in the recording and explain that it is a UI/test fixture rather than a Testnet transaction.

---

# 21. Submission checklist

Before calling the project ready, tick every item and include evidence in `BUILD_STATUS.md`.

## Product

- [ ] Mission can be created from a prompt, total budget, expiry, and NVIDIA auth.
- [ ] Owner approval authorizes budget/policy only; no fixed plan or service selection is required.
- [ ] Nemotron discovers and chooses Rail402 Testnet services through real tool calls.
- [ ] Invalid tool arguments fail before executor invocation.
- [ ] Report contains tool traces, purchased/rejected resources, receipts, budget summary, limitations,
      and claim-level citations.
- [ ] Mission budget is accurately accounted for.
- [ ] Over-budget purchase is blocked before signing and returned to the model as a structured denial.
- [ ] Useful partial work is reported as `PARTIALLY_COMPLETED`, not `COMPLETED`.
- [ ] Payment/activity ledger is persisted.
- [ ] Paused/expired missions cannot spend.

## Stellar evidence

- [ ] Testnet network is visible in UI.
- [ ] Testnet payer wallet setup documented.
- [ ] USDC trustline and balance verified.
- [ ] Successful Testnet x402 payment completed.
- [ ] Actual settlement evidence stored.
- [ ] Transaction hash verified when provided.
- [ ] Mainnet disabled in code.

## Engineering

- [ ] TypeScript strict mode enabled.
- [ ] Schema validation on API inputs and payment challenge.
- [ ] All payment requests pass through one guarded client.
- [ ] Concurrency-safe spend reservations.
- [ ] Idempotent settlement/reconciliation handling.
- [ ] No private key in browser or Git.
- [ ] SSRF and prompt-injection protections implemented.
- [ ] Unit tests pass.
- [ ] Playwright tests pass.
- [ ] Production build passes.

## Design

- [ ] Dark palette matches Section 8.
- [ ] No generic dashboard-card mosaic.
- [ ] No purple gradients, glassmorphism, or ornamental AI visuals.
- [ ] Typography and colour tokens are consistent.
- [ ] All loading, empty, error, denied, and uncertain states are designed.
- [ ] Mobile at 390 px has no horizontal overflow.
- [ ] Keyboard focus and 44 px mobile targets verified.
- [ ] Reduced motion supported.

## Submission

- [ ] Public Git repository.
- [ ] README complete and accurate.
- [ ] `AGENTS.md` exists.
- [ ] `BUILD_STATUS.md` exists.
- [ ] One start command works.
- [ ] Demo script exists.
- [ ] Actual Testnet evidence included.
- [ ] Known limitations disclosed.
- [ ] No fabricated transactions, partnerships, users, or performance claims.

---

# 22. Research references — use these as the implementation source of truth

Recheck these before coding and when debugging. Official developer references should take precedence over old blog posts, copied code, and AI-generated explanations.

## Stellar and x402

1. Stellar x402 overview: <https://stellar.org/x402>
2. Stellar x402 working Testnet demo: <https://stellar.org/x402-demo>
3. Official Stellar x402 buyer/seller implementation guide: <https://github.com/stellar/stellar-dev-skill/blob/main/skills/agentic-payments/x402.md>
4. Official Stellar agentic-payments overview skill: <https://github.com/stellar/stellar-dev-skill/blob/main/skills/agentic-payments/SKILL.md>
5. Official Stellar x402 SDK/examples repository: <https://github.com/stellar/x402-stellar>
6. Official Stellar ecosystem AI/building-with-AI resource index: <https://github.com/stellar/ecosystem-resources/tree/main/building-with-ai>
7. Stellar developer documentation: <https://developers.stellar.org/>
8. Stellar Testnet Friendbot: <https://friendbot.stellar.org/>
9. Circle Testnet faucet: <https://faucet.circle.com/>

## Historical XLM402 external paid services (superseded by Rail402)

10. XLM402 documentation and endpoint catalogue: <https://xlm402.com/docs>
11. XLM402 service health: <https://xlm402.com/health>
12. XLM402 API catalogue: <https://xlm402.com/api/catalog>
13. XLM402 x402 manifest: <https://xlm402.com/.well-known/x402>
14. XLM402 source repository: <https://github.com/jamesbachini/xlm402>

## Prior art — review, do not copy

15. Prism: <https://github.com/samad13/prism>
16. Stellar Frontier Lab: <https://stellar.org/frontier/projects/>

## Professional frontend design and accessibility guidance

17. OpenAI frontend prompt instructions: <https://developers.openai.com/api/docs/guides/frontend-prompt>
18. OpenAI — Designing delightful frontends: <https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5.4>
19. Vercel Web Interface Guidelines: <https://vercel.com/design/guidelines>
20. WAI-ARIA Authoring Practices Guide: <https://www.w3.org/WAI/ARIA/apg/>
21. WCAG 2.2 Quick Reference: <https://www.w3.org/WAI/WCAG22/quickref/>

---

# 23. Final instruction

Start by inspecting the repository and writing the first `BUILD_STATUS.md` entry. Then verify the external XLM402 Testnet News endpoint and current x402 SDK flow. Build the payment proof of concept and the pre-sign budget guard before designing the full frontend.

Do not declare the product complete because the page looks good. It is complete only when the real Testnet purchase, policy denial, research report, persistent audit trail, automated tests, and clean README all work together.

**The intended result is a small, polished, verifiable product — not a large collection of unfinished features.**
