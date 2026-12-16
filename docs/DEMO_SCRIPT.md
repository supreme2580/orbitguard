# OrbitGuard — Live Demonstration Script

A deterministic, judge-friendly walkthrough of the full procurement loop against the **live**
Rail402 Stellar Testnet Bazaar. Every step below was performed on 2026-12-16; the transaction
hashes quoted are real Testnet settlements (verifiable at
`https://stellar.expert/explorer/testnet/tx/<hash>`), not fixtures.

Mocked vs live is labelled at every step: **[LIVE]** touches the network and/or Stellar Testnet;
**[MOCK]** exists only in the automated test suite and never claims real money.

---

## 0. Prerequisites (once, ~2 minutes)

```bash
pnpm install
cp .env.example .env          # then generate a fresh testnet identity:
pnpm rotate:testnet           # Friendbot XLM + USDC trustline + small XLM→USDC swap
pnpm db:push
pnpm dev                      # API :4000 + web :5173
```

`rotate:testnet` prints the public key only; the secret stays in `.env` (mode 600).

## 1. Mission creation **[LIVE — API only, no payments]**

Web: *Missions → New mission*. Or via API:

```bash
curl -s localhost:4000/api/services?limit=100 | head -c 400   # live Bazaar catalog
curl -s -X POST localhost:4000/api/missions -H 'content-type: application/json' -d @mission.json
```

`mission.json` carries: goal ("Lagos City Intelligence Brief…"), total budget (0.002 USDC),
per-purchase cap, max purchases, and the **selected services discovered from the live Bazaar**
(weather + air_quality, with `params: {"city": "Lagos"}`).

**Show:** the Services page listing real Bazaar listings with price, seller, trust badge
(`domain verified`), settlement counts — and the empty/error state if the facilitator is down
(never invented services).

## 2. Purchasing plan **[LIVE — read-only]**

**Show:** the mission's plan preview: each selected service, its listed price, the seller address,
the trust level, and the caps. The UI states plainly that the **seller's live 402 challenge is the
authoritative amount** and that listings are discovery metadata only.

## 3. Human approval **[LIVE — policy rows created, no signatures]**

*Missions → mission → Review purchase plan → Approve.*

**Show:** approval activates the service allowlist and creates the seller `(origin, payTo)`
approvals. Point out the settled-listing gate: a listing whose Bazaar trust is only `settled`
cannot be approved without ticking the explicit owner-acceptance checkbox (the API refuses
otherwise with `TRUST_APPROVAL_REQUIRED`). **[MOCK]** `TRUST_NOT_APPROVED` denial is unit-tested.

## 4. Actual payment **[LIVE — real Stellar Testnet settlement]**

*Run mission.* For each approved service the guarded client:

1. requests the resource → seller answers **402** (HTTP transport) or an **in-band x402 v2
   challenge** inside the MCP tool result (streamable-http transport);
2. OrbitGuard policy validates the challenge (network `stellar:testnet`, scheme `exact`,
   Circle Testnet USDC SAC, approved recipient, atomic amount, caps, remaining budget, trust)
   **before** anything is signed;
3. budget is atomically reserved; the Soroban authorization is signed **server-side**;
4. the retry carries the payment — `PAYMENT-SIGNATURE` header for HTTP, or
   `params._meta["x402/payment"]` for the MCP transport (official x402 MCP binding);
5. settlement returns in `PAYMENT-RESPONSE` (HTTP) or the result's
   `_meta["x402/payment-response"]` (MCP);
6. OrbitGuard decodes it and confirms the transaction on Horizon before marking `SETTLED`.

Recorded run (2026-12-16, payer `GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE`):

| Service | Transport | Amount | Settlement transaction (ledger) |
|---|---|---|---|
| weather `demo.rail402.dev/weather?city=Lagos` | HTTP | 0.001 USDC | `46524e876028e362cf000ea546bf45fad3db2395e803da5abe7a0e393a813d4f` (6286706) |
| air_quality `demo.rail402.dev/mcp` (MCP tool) | MCP `_meta` | 0.001 USDC | `bff4ff0d4e133a214ee3b3e50d202df5e92a1f9ec2459817168ac376803dfb37` (6286707) |

Earlier recorded HTTP-only runs: `3063bed8…cbda` (6285375), `f9278fe2…ca0bc` (6285401),
`43b4b1d2…7b192` (6285405), `22b95829…5c5` (see ledger). Payer USDC moved by exactly the
purchased amounts (230.7608648 → 230.7548648 across five settlements) — the facilitator sponsors
the network fee, so no other balance changes.

**Show:** the Activity ledger: `SETTLED` badges, amounts, transaction hashes linking to Stellar
Expert; the wallet balance delta.

## 5. Completed research report + receipt **[LIVE — produced from purchased data]**

The mission report embeds each purchased payload (e.g. Lagos: 21 °C sunny; AQI 71 moderate) with a
per-resource section, then an **itemized receipts table** (service, amount, payment attempt,
transaction hash) and the budget summary. Downloadable as Markdown/JSON.

## 6. Over-budget purchase denied before signing **[LIVE — denial, zero signatures]**

Create a second mission whose budget equals exactly one purchase but select two services
(recorded mission "Budget Enforcement Proof"). On run:

1. first purchase settles normally;
2. the second purchase's challenge passes origin/scheme/asset/recipient checks but fails the
   **remaining-budget** check → `PolicyDeniedError (MISSION_BUDGET_EXHAUSTED)`;
3. the SDK aborts **before** `createPaymentPayload`: the signer is never invoked;
4. the attempt is recorded `DENIED` with the denial code and **no transaction hash**; the audit
   ledger shows it; the mission is marked FAILED without retrying.

**Show:** Activity row `Denied / MISSION_BUDGET_EXHAUSTED`, no explorer link (correctly absent),
and the mission state. **[MOCK]** the zero-signer guarantee is additionally proven by
`x402-gate.test.ts` (signer spy assertion) for over-budget, unapproved-recipient, wrong
network/asset/scheme, spoofed-origin and settled-trust challenges.

## 7. Verification checklist for judges

- `curl localhost:4000/api/health` → marketplace healthy, database connected.
- `curl localhost:4000/api/activity?missionId=<id>` → ledger with SETTLED/DENIED rows + hashes.
- Open any hash at `https://stellar.expert/explorer/testnet/tx/<hash>` → successful Testnet
  transaction; payer debited exactly the amount.
- `pnpm test` → 88 mocked tests (no network, no signer). `pnpm check` → lint + typecheck + tests
  + production build.

## 8. What is mocked, what is real

| Layer | Mocked in tests | Real in demo |
|---|---|---|
| Bazaar discovery | fixture-shaped responses | live `testnet.rail402.dev` |
| 402 challenge / MCP `_meta` payment | fixture shapes from live captures | live seller responses |
| Signing | spy, zero real keys | real Ed25519 server-side key |
| Settlement + chain verification | simulated hash + mocked lookup | real Horizon confirmations |
| Wallet balance | fixture payload | live Horizon read (Unavailable on error) |