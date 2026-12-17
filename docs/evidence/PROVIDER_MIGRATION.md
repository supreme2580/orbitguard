# Provider Migration: XLM402 → Rail402

**Date of migration:** 16 December 2026
**Scope:** external paid-service provider substitution only. No product redesign.

## What happened

OrbitGuard's original planned paid API provider was **XLM402** (`https://xlm402.com`). During
development, requests to that service failed with **Cloudflare HTTP 522 — Connection timed out**:
Cloudflare's edge was reachable and healthy, but the connection between Cloudflare's network and
the XLM402 origin server timed out, so the web page could not be displayed.

Cloudflare reported the incident at:

| Field | Value |
|---|---|
| Provider | `https://xlm402.com` |
| Error | Cloudflare HTTP 522 — Connection timed out |
| Date | December 16, 2026 |
| Time | 16:48:47 UTC |
| Browser | Working |
| Cloudflare (London edge) | Working |
| Host (xlm402.com) | Error |
| Cloudflare Ray ID | `a6af2d0098cbedf4` |

The original screenshot of that Cloudflare error page is preserved **byte-for-byte** at
[`xlm402-cloudflare-522.jpg`](./xlm402-cloudflare-522.jpg). It was captured by the project owner
and copied into this repository without alteration: original pixels, timestamp and Ray ID intact,
no cropping, no re-encoding.

> **Provenance note:** the owner's original attachment was named `image.png` but its bytes are
> JPEG-encoded (a common capture/save artifact). The file is stored here exactly as received —
> original bytes, original pixels, timestamp and Ray ID intact, no cropping, no re-encoding — and
> carries the `.jpg` extension that matches its actual encoding. SHA-256 of the stored bytes:
> `f4c8cb661b71274a0b94603064a7d4d7c0fc9014fe44acf367b11b3354001e30`, identical to the attachment
> as received. Viewers that sniff content (browsers, most image tools) render it correctly.

This screenshot is historical evidence of the outage **at that time**. It is not a claim that
XLM402 remained down for the entire hackathon, and nothing in this repository attributes further
fault to XLM402 beyond the observed incident.

## Why we migrated

The 522 outage prevented reliable live integration and testing of the paid purchase flow:
catalogue fetches, quoted prices and 402 challenges could not be validated against the real
service. Rather than develop against fabricated fixtures indefinitely, the team substituted the
external paid-service marketplace with **Rail402's Stellar Testnet Bazaar**, which was reachable
and verifiably serving at migration time:

- Facilitator + discovery: `https://testnet.rail402.dev` (`/health`, `/ready`, `/supported`,
  `/discovery/resources`, `/discovery/search` all returned HTTP 200 on 2026-12-16).
- Paid demo seller: `https://demo.rail402.dev` (unpaid request returns a valid HTTP 402 x402 v2
  challenge).
- Supported payment: x402 v2, `exact` scheme, `stellar:testnet`, Circle Testnet USDC SAC
  `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (7 decimals) — the same asset
  OrbitGuard already enforced.

Rail402 is an independent project; it is **not** an official Stellar Development Foundation
product. OrbitGuard uses its hosted Testnet facilitator and Bazaar as a public marketplace.

> **Historical note (17 December 2026):** this document records the provider migration only. The
> later agentic refactor superseded the owner-selected purchase plan and settled-listing acceptance:
> approval now authorizes budget/policy only, and `settled`-only listings are rejected before signing.
> The retained payment-boundary facts below remain accurate.

## What was retained (unchanged security architecture)

- Mission architecture, owner approval of the purchase plan, and human authorization gates.
- The pre-sign policy gate: every x402 challenge is validated by OrbitGuard policy **before** the
  Stellar signer is invoked; denied payments cannot reach the signer (proven by automated tests).
- Atomic budget reservation / settlement / release state machine
  (`QUOTED → RESERVED → SIGNING → SETTLED`, plus `DENIED / FAILED / UNCERTAIN`).
- Stellar Testnet only; `stellar:pubnet` rejected at startup and runtime.
- Settlement verification: a payment is `SETTLED` only after a decoded `PAYMENT-RESPONSE` with
  `success: true`, a non-empty transaction id, and on-chain confirmation via Horizon.
- Audit ledger, receipts, and the fail-closed rules for uncertain settlements.

## What was replaced

- The XLM402-specific marketplace adapter, catalogue assumptions and provider configuration were
  replaced by a provider-agnostic marketplace layer
  (`apps/api/src/services/providers/`) with a Rail402 Bazaar adapter
  (`apps/api/src/services/providers/rail402/`).
- Discovery is now dynamic: services come from the live Testnet Bazaar
  (`/discovery/resources`, `/discovery/search`), always scoped to `stellar:testnet`. Pubnet
  listings served by the same hosted catalog can never enter a mission.
- Trust classifications (`settled`, `origin_verified`, `domain_verified`) are displayed verbatim;
  `settled`-only listings require explicit owner approval before purchase.
- The demo mission changed from a news/scrape brief to the "Lagos City Intelligence Brief"
  (current weather from the demo seller).

The payment engine itself was **not** rewritten: it accepts an x402 challenge and enforces
OrbitGuard policy. Another x402-compatible provider could be integrated later by adding one more
adapter without touching payment code.

## Independent verifiability

Successful Rail402 purchases are independently verifiable through Stellar transaction records:
each settled attempt stores the settlement transaction hash, which anyone can confirm on Stellar
Testnet (e.g. `https://stellar.expert/explorer/testnet/tx/<hash>` or Horizon). The facilitator
sponsors the network fee; the buyer's USDC balance decreases by exactly the challenge amount.
Recorded demo transactions are listed in `BUILD_STATUS.md`.