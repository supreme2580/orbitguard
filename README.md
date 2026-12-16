# OrbitGuard

**Give agents a mission. Not a blank cheque.**

OrbitGuard is an AI procurement control plane for paid APIs and autonomous research tasks. A person
approves a research mission and a strict purchasing policy; an AI agent then autonomously buys
approved data services with **Stellar Testnet USDC** via the **x402** protocol and returns a cited
report with an auditable, itemized payment trail.

> **Stellar Hacks — Full Orbit 2026** submission. Testnet only. No real funds, ever.

## What it does

1. **Mission** — you define a research goal, a total budget, a per-request cap, an expiry, a max
   article count, and which services (XLM402 News / Scrape) the agent may call.
2. **Approval** — nothing is bought until you explicitly approve the mission. Approving also pins
   the approved recipient address and (for scraping) the article domains.
3. **Autonomous execution** — the agent fetches headlines, selects articles, extracts content, and
   generates a cited report. Every paid request passes through the guarded payment layer below.
4. **Audit ledger** — every payment attempt is recorded with its policy decision, settlement
   evidence (Horizon transaction), and denial reasons. Nothing is faked: if a payment cannot be
   verified on-chain, it is marked `UNCERTAIN` and the reservation is retained.

## Payment architecture (the security model)

All paid requests go through `executeGuardedPayment()` in `apps/api/src/services/x402/index.ts`,
built on the official x402 v2 SDK (`@x402/fetch`, `@x402/stellar`, `@x402/stellar/exact/client`):

```
Agent → executeGuardedPayment(options)
          │
          ├─ 1. Create payment attempt row (QUOTED)
          ├─ 2. Build a DEDICATED x402Client for this attempt
          │
          ├─ 3. HTTP request → provider returns 402 + x402 challenge
          │
          ├─ 4. onBeforePaymentCreation hook  ← POLICY GATE
          │      • mission exists, APPROVED/RUNNING, not expired
          │      • exact provider origin match (no prefix spoofing)
          │      • network === stellar:testnet, scheme === exact, asset === Testnet USDC SAC
          │      • recipient actively approved for this mission
          │      • amount parsed with strict parseAtomicUSDC (integers only)
          │      • amount ≤ per-request cap AND ≤ remaining budget (after reservations)
          │      • route/service in the mission allowlist; request counts respected
          │      • scrape: article URL must be SSRF-safe AND its domain explicitly approved
          │      Fail → { abort: true } → SDK throws BEFORE the signer is invoked
          │      Pass → atomic budget reservation (QUOTED → RESERVED)
          │
          ├─ 5. onAfterPaymentCreation hook → signing recorded (RESERVED → SIGNING)
          │      Only now is the Stellar signer (Ed25519, server-side key) called.
          │
          ├─ 6. Provider settles; PAYMENT-RESPONSE decoded
          │      SETTLED only when: success === true + non-empty transaction id
          │      + on-chain confirmation via Horizon. Reservation is consumed once.
          │
          └─ Failure semantics:
               • failed BEFORE signing      → reservation released, attempt FAILED
               • failed AFTER signing       → attempt UNCERTAIN, reservation RETAINED,
                                              never auto-retried; reconcilable via /api/activity
```

**Guarantees proven by automated tests** (`apps/api/src/services/x402/x402-gate.test.ts`):

- An over-budget (or otherwise disallowed) request throws `PolicyDeniedError` and the **signer is
  invoked zero times** — the SDK's abort path runs before `createPaymentPayload`.
- Every denial code is covered by 19 policy unit tests, including origin-spoofing, decimal amounts,
  negative amounts, unapproved recipients/domains, and SSRF URLs.

### Security rules

- **Testnet only.** `validateStellarTestnetOnly` rejects `stellar:pubnet` (and everything else) at
  startup and runtime. Unit-tested.
- **Secrets never leave the server.** `STELLAR_SECRET_KEY` lives in the gitignored root `.env`
  (mode 600). The browser only ever receives the public address and balances. No key material in
  `VITE_*` variables or frontend bundles.
- **No fabricated evidence.** Transaction hashes are only stored after Horizon confirms them.
- **Budget can never go negative.** Reservations are atomic, idempotent, and guarded by state
  transitions inside `BEGIN IMMEDIATE` transactions.

## Stack

| Layer     | Tech |
|-----------|------|
| Frontend  | React 18 + Vite + Tailwind (dark, accessible), Zustand, React Router |
| Backend   | Node + Fastify, Drizzle ORM, better-sqlite3 |
| Shared    | TypeScript + Zod schemas, strict atomic USDC helpers |
| Payments  | `@x402/fetch` / `@x402/stellar` v2.34, Stellar Testnet USDC (SAC), Horizon |
| Tests     | Vitest (44 tests), Playwright (e2e, wired) |

## Getting started

```bash
pnpm install
cp .env.example .env        # then run setup to generate the testnet key
pnpm setup:testnet          # generates key, funds via Friendbot, adds USDC trustline
pnpm check-testnet          # verify wallet + XLM402 reachability
pnpm db:push                # create SQLite tables
pnpm dev                    # API :4000 + web :5173
```

### Verify everything

```bash
pnpm check                  # lint + typecheck + test + build (must exit 0)
pnpm test                   # 44 unit tests, no network required
pnpm test:testnet           # live Testnet spend (opt-in: ENABLE_TESTNET_SPEND=true)
```

## Repository layout

```
orbitguard/
├── apps/
│   ├── web/          # React/Vite frontend
│   └── api/          # Node/Fastify backend (payment gate lives here)
├── packages/
│   └── shared/       # Shared types, Zod schemas, atomic USDC helpers
├── scripts/          # workspace scripts
├── Architecture.md   # full architecture document
├── AGENTS.md         # agent instructions (product rules, security rules)
├── BUILD_STATUS.md   # build log: completed work, commands, test results
└── README.md         # this file
```

## Status

- `pnpm check` is green: lint, typecheck, 44 tests, and production build all pass.
- Mission lifecycle (create → approve → execute → audit trail) verified against the running API.
- **Live Testnet purchase** is blocked only by the XLM402 service outage (HTTP 522). The full
  x402 flow is proven with a mocked v2 challenge; once XLM402 recovers, run a mission end-to-end
  and the 4th request will be denied by the exhausted budget (demo requirement).

See `BUILD_STATUS.md` for the detailed build log.