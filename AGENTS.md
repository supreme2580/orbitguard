# OrbitGuard — Agent Instructions

## Product Definition
**OrbitGuard** is an AI procurement control plane for paid APIs and autonomous research tasks.
It lets a person approve a research mission and a strict purchasing policy, then lets an AI agent autonomously buy approved data services with Stellar Testnet USDC and return a cited report with an auditable payment trail.

**Tagline:** Give agents a mission. Not a blank cheque.

## MVP Scope
- Single-user Testnet workspace
- Mission creation with budget, per-request cap, expiry, max articles
- Human approval of purchase plan before execution
- Guarded x402 buyer client for Rail402 Bazaar services (Stellar Testnet, `exact` scheme)
- Research agent: fetch headlines → select articles → extract → generate report
- Itemized audit ledger with settlement evidence
- Budget exhaustion demonstration (4th request denied)
- Dark, accessible, responsive frontend

## Design Thesis
**OrbitGuard should feel like a precision operations console for controlling autonomous purchasing: calm, tactile, technical, trustworthy, minimal, and quietly confident.**

### Strict Anti-Generic UI Rules
- **Dark mode only** — tokens in `src/styles/index.css`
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
If policy fails, `PolicyDeniedError` is thrown and signer is **never called**.

### 3. Browser Code Never Imports Payment Signer
- `createEd25519Signer` only in Node backend (`services/x402/index.ts`)
- Frontend receives public address and balance only
- No secret keys in `VITE_*` variables, localStorage, or browser bundles

### 4. Secrets Server-Side Only
- `STELLAR_SECRET_KEY` in `.env` (gitignored)
- `.env` permissions 600
- Never logged, printed, or included in error responses

## Required Test Commands
```bash
pnpm lint          # All packages
pnpm typecheck     # All packages
pnpm test          # Unit tests (no network)
pnpm test:e2e      # Playwright browser tests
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
