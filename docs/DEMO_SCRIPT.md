# OrbitGuard — Agentic Demonstration Script

A judge-friendly walkthrough of the current product: the owner approves one natural-language mission
and a total Testnet USDC budget; **Nemotron 3 Ultra** discovers and chooses Rail402 services through
real tool calls; OrbitGuard enforces payment policy and reports what actually happened.

Labels are explicit: **[LIVE]** touches the network and/or Stellar Testnet; **[RECORDED]** refers to
authentic earlier settlements preserved as evidence; **[MOCK]** exists only in automated tests and
never claims real money. The current agentic runtime has been smoke-tested for real Nemotron function
calling; the recorded settlements below were produced by the pre-Nemotron workflow through the same
guarded payment boundary. No new live-paid agentic run is claimed here.

Transaction hashes are real Testnet settlements, verifiable at
`https://stellar.expert/explorer/testnet/tx/<hash>`.

---

## 0. Prerequisites (once, ~2 minutes)

```bash
pnpm install
cp .env.example .env          # then generate a fresh testnet identity:
pnpm rotate:testnet           # Friendbot XLM + USDC trustline + small XLM→USDC swap
pnpm db:migrate
pnpm dev                      # API :4000 + web :5173
```

`rotate:testnet` prints the public key only; the secret stays in `.env` (mode 600).

For inference, either set `LLM_API_KEY` server-side or bring your own NVIDIA key in the browser. A
browser-supplied key is held only in that tab's `sessionStorage`, is excluded from mission creation,
and is never returned by an API.

## 1. Mission creation **[LIVE — API only, no payments]**

Web: *Missions → New mission*. Enter:

- one research prompt (for example, a Lagos city intelligence brief);
- one total budget (start with `0.01` USDC);
- expiry (5–120 minutes);
- NVIDIA auth (server default, or a key pasted for this tab).

The create request contains only `goal`, `totalBudgetUsdc`, and `expiryMinutes`. There is no service
list, per-purchase cap, max article count, owner note, or domain-review setting.

```bash
curl -s localhost:4000/api/services?limit=100   # optional read-only Bazaar reference
curl -s -X POST localhost:4000/api/missions \
  -H 'content-type: application/json' \
  -d '{"goal":"Prepare a Lagos city brief from current weather and air quality, explain any gaps.","totalBudgetUsdc":1,"expiryMinutes":30}'
```

**Show:** the Services page as an optional live catalogue reference, with an explicit empty/error
state when the Bazaar is unavailable. It is not a purchase plan and the user does not configure it.

## 2. Human approval **[LIVE — policy rows created, no signatures]**

*Missions → mission → Approve mission.*

Approval authorizes the **total budget and OrbitGuard's payment policy only**. It does not approve a
fixed plan, seller list, URL, or price. The UI says plainly: *The AI agent will discover and choose
services at runtime; your budget is the only spending control.*

**Show:** the approval screen's permissions summary: testnet-only USDC, `exact` scheme, live
challenge validation before signing, and audit events for every tool call, policy decision, and
settlement.

## 3. Run Nemotron **[LIVE — inference + tool calls, no payment until policy allows]**

*Run mission.* The backend atomically claims `APPROVED → RUNNING`, so a double-click or concurrent
request returns the same run instead of starting a second one. Nemotron then calls real tools:

1. `discover_available_services` — searches the live Rail402 Testnet Bazaar.
2. `inspect_service` — reads listing metadata (route, price, trust, seller).
3. `purchase_service` — supplies **only** a `serviceKey` and string parameters.

Strict Zod schemas reject unknown tools, unknown fields, and non-string arguments as
`INVALID_TOOL_ARGUMENTS` before an executor runs. The model never receives a secret key, signer,
`payTo`, URL, network, asset, facilitator, or price field it can set.

**Show:** *Live Agent Activity* updating every ~2 seconds while running. Each event is labelled by
origin:

- Nemotron tool call plus validated arguments;
- OrbitGuard backend discovery;
- policy decision (allowed or denied, with reason);
- settlement (amount, transaction hash, chain verification);
- report availability.

## 4. Guarded payment **[RECORDED — real Testnet settlements]**

For an accepted purchase, the guarded client:

1. requests the resource → seller answers **402** (HTTP header) or an in-band x402 v2 challenge
   inside the MCP tool result;
2. OrbitGuard policy validates network `stellar:testnet`, scheme `exact`, Circle Testnet USDC SAC,
   approved `(origin, payTo)`, atomic amount from the live challenge, remaining total budget, trust,
   and request limits **before** anything is signed;
3. budget is atomically reserved; the Soroban authorization is signed **server-side**;
4. the retry carries the payment — `PAYMENT-SIGNATURE` for HTTP, or
   `params._meta["x402/payment"]` for MCP;
5. settlement returns in `PAYMENT-RESPONSE` or the MCP result's `_meta["x402/payment-response"]`;
6. OrbitGuard decodes it and confirms the transaction on Horizon before marking `SETTLED`.

Recorded run (2026-12-16, payer `GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE`):

| Service | Transport | Amount | Settlement transaction (ledger) |
|---|---|---|---|
| weather `demo.rail402.dev/weather?city=Lagos` | HTTP | 0.001 USDC | `46524e876028e362cf000ea546bf45fad3db2395e803da5abe7a0e393a813d4f` (6286706) |
| air_quality `demo.rail402.dev/mcp` (MCP tool) | MCP `_meta` | 0.001 USDC | `bff4ff0d4e133a214ee3b3e50d202df5e92a1f9ec2459817168ac376803dfb37` (6286707) |

Earlier recorded HTTP-only runs: `3063bed8…cbda` (6285375), `f9278fe2…ca0bc` (6285401),
`43b4b1d2…7b192` (6285405), `22b95829…5c5`. Payer USDC moved by exactly the purchased amounts
(230.7608648 → 230.7548648 across five settlements) — the facilitator sponsors the network fee.

**Show:** the Activity ledger with `SETTLED` badges, amounts, transaction hashes linking to Stellar
Expert, and the real wallet balance delta.

## 5. Report, receipts, budget, and gaps **[LIVE or RECORDED]**

When Nemotron finishes, the mission ends honestly as one of:

- `COMPLETED` — useful work completed;
- `PARTIALLY_COMPLETED` — at least one settled purchase or useful finding, but some model attempts
  were denied or unavailable;
- `FAILED` — provider error or no usable outcome.

The report records:

- model findings and its own explanation of gaps;
- validated tool calls and arguments;
- the full agent activity trace;
- purchased resources (settled only);
- denied purchase attempts with the OrbitGuard reason;
- itemized receipts and transaction references;
- budget summary: total, spent, reserved, remaining;
- limitations.

Export to Markdown or JSON is available from the mission detail screen.

## 6. Denials and budget exhaustion **[MOCK + RECORDED]**

If the model asks for more than the remaining budget, or requests an unapproved recipient/network/
asset/route/scheme, OrbitGuard denies the attempt **before signing** and returns a structured denial
to the model. The model may try a different resource; useful partial work is reported as
`PARTIALLY_COMPLETED`, not hidden or falsely marked complete.

A recorded earlier mission whose budget covered only one purchase denied its second attempt with
`MISSION_BUDGET_EXHAUSTED`: no signature, no transaction hash, and a ledger entry with the reason.

**[MOCK]** `x402-gate.test.ts` proves zero signer invocations for over-budget, unapproved-recipient,
wrong-network/asset/scheme, spoofed-origin, and settled-trust challenges. `nemotron.test.ts` and
`ai-agent.test.ts` prove tool validation, structured denials, partial completion, and provider-error
failure without a fallback.

## 7. Payment wallet choice (demo vs personal)

The mission page and Settings show which wallet funds purchases:

- **OrbitGuard demo wallet** — the project's Testnet payer; the backend signs automatically after
  approval. The secret never leaves the server.
- **My Stellar wallet** — connect Varial (formerly Freighter). OrbitGuard verifies the wallet's actual
  network is Testnet (the wallet API has no automatic switch, so wrong networks get manual-switch
  instructions), reads balances/trustline from Horizon, and binds only the public key to your session.
  When a purchase is approved by policy, your wallet is asked to sign the exact payment authorization
  OrbitGuard built — recipient, amount, asset, network, and expiry are never frontend-choosable, and
  the signature is verified before submission. Rejecting or timing out means nothing was signed and
  OrbitGuard never retries automatically.

**Honesty note:** the personal-wallet signing flow is covered by mocked-wallet tests and a read-only
live backend smoke test; it has **not** yet been exercised with a real wallet signing a real Testnet
purchase. Do not claim otherwise during the demo.

## 8. Purchased data and the final report

- **Purchased Information** on the mission page shows the actual payload each settled purchase
  returned (readable values + expandable raw response). Denied attempts never show a payload.
- The **final report** is Nemotron's Markdown answer to the original mission prompt, informed by the
  purchased data. The backend appends `## Sources & Payment Receipts` with authoritative amounts,
  statuses, transaction hashes, and explorer links — the model never supplies hashes.
- **Download** produces a verified UTF-8 `.md` file (model answer + receipts appendix); **JSON**
  downloads a structured envelope. Markdown is text end-to-end — a report starting with `#` can never
  trigger a JSON parse error (regression-tested).

## 9. Verification checklist for judges

- `curl localhost:4000/api/health` → healthy marketplace and connected database.
- `curl localhost:4000/api/ai/provider` → NVIDIA provider, model, and budget notice.
- `curl localhost:4000/api/activity?missionId=<id>` → tool, policy, settlement, and denial events.
- Open any recorded hash at Stellar Expert → successful Testnet transaction; payer debited exactly
  the amount.
- `pnpm test` → 117 mocked tests. `pnpm test:e2e` → 48 browser tests (3 projections) with a mocked
  API and mock wallet provider.
- `pnpm check` → lint + typecheck + tests + production build.

## 10. What is mocked, what is real

| Layer | Mocked in tests | Real in current runtime / recorded evidence |
|---|---|---|
| Bazaar discovery | fixture-shaped responses | live `testnet.rail402.dev`, filtered to `stellar:testnet` |
| NVIDIA tool calling | mocked chat-completions responses | real `integrate.api.nvidia.com/v1` function calls |
| 402 challenge / MCP `_meta` | fixture shapes from live captures | live seller responses |
| Signing (demo wallet) | spy, zero real keys | real Ed25519 server-side key |
| Signing (personal wallet) | mock wallet provider via test hook | **not live-tested yet** — signing bridge + verification covered by mocked tests only |
| Settlement + chain verification | simulated hash + mocked lookup | real Horizon confirmations (recorded above) |
| Wallet balance | fixture payload | live Horizon read (`Unavailable` on error); personal-wallet connect smoke-tested live (read-only) |
| Browser E2E | all `/api` routes via `page.route` | Vite app only; no API, no key, no payment |
