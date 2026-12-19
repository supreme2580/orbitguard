/**
 * OrbitGuard x402 Payment Service
 *
 * Enforces application-level spending policy BEFORE the Stellar signer is ever
 * invoked, using the official x402 v2 SDK client lifecycle hooks.
 *
 * Security model (the product's central promise):
 *   1. A dedicated x402Client is built per payment attempt (no shared mutable state).
 *   2. `onBeforePaymentCreation` runs our DB-backed policy. If ANY check fails it
 *      returns { abort: true }, which makes the SDK throw BEFORE calling the
 *      scheme's createPaymentPayload (the signer). The signer is never invoked.
 *   3. `onAfterPaymentCreation` records that signing succeeded, so we can tell
 *      "failed before signing" (release reservation) from "failed after signing"
 *      (UNCERTAIN, retain reservation).
 *   4. A payment is only marked SETTLED after a successful HTTP response, a
 *      decoded PAYMENT-RESPONSE with success === true, a non-empty transaction
 *      id, AND on-chain confirmation of that transaction.
 *
 * Amounts: x402 v2 Stellar `amount` is an ATOMIC integer string (USDC 7 decimals).
 * It is parsed with the strict BigInt helper `parseAtomicUSDC` and never passed
 * through the human-readable `parseUSDC`.
 */

import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme } from '@x402/stellar/exact/client';
import {
  x402Client,
  decodePaymentResponseHeader,
} from '@x402/fetch';
import type { PaymentRequired } from '@x402/fetch';
import {
  encodePaymentSignatureHeader,
  decodePaymentRequiredHeader,
} from '@x402/core/http';
import type { PaymentRequirements } from '@x402/fetch';

// SettleResponse is not re-exported by @x402/fetch and @x402/core is not a direct
// dependency, so derive its shape from the decoder's return type.
type SettleResponse = ReturnType<typeof decodePaymentResponseHeader>;
import { config } from '../../config';
import { db, withTransaction, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq, and, ne, count } from 'drizzle-orm';
import type {
  DenialReason,
  PaymentChallenge} from '@orbitguard/shared';
import {
  parseAtomicUSDC,
  formatAtomicUSDC,
  toAtomicBigInt,
  STELLAR_TESTNET_NETWORK,
  X402_SCHEME_EXACT,
} from '@orbitguard/shared';
import { getTestnetUSDCSAC, lookupTransaction } from '../stellar';
import {
  orbitFetch,
  type FetchLikeInit,
  type FetchLikeResponse,
} from '../../utils/fetch';

// Re-export for callers that import PaymentChallenge type from here historically
export type { PaymentChallenge };

// ============================================================================
// Types
// ============================================================================

export interface PolicyCheckResult {
  allowed: boolean;
  denialCode?: DenialReason;
  message: string;
  /** Atomic USDC amount (base units) parsed from the challenge, when valid. */
  amountUnits?: bigint;
  payTo?: string;
}

export interface PaymentExecutionResult {
  success: boolean;
  paymentAttemptId: string;
  responseData?: unknown;
  settlementHeader?: string;
  transactionHash?: string;
  denialCode?: DenialReason;
  error?: string;
}

export interface GuardedFetchOptions {
  missionId: string;
  requestId: string;
  serviceKey: string;
  httpMethod: string;
  /** Optional human-readable label (path); the authoritative URL is resourceUrl. */
  route?: string;
  /** Canonical full HTTPS URL of the paid resource (challenge re-verifies origin). */
  resourceUrl: string;
  /** Resource kind: 'http' JSON APIs, or 'mcp' streamable-http tool endpoints. */
  resourceType?: 'http' | 'mcp';
  /**
   * Destination URL for services that fetch owner-supplied URLs (the paid
   * request still goes to the seller). Validated SSRF-safe and required to be
   * owner-domain-approved when the service sets requiresUrlApproval.
   */
  destinationUrl?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /**
   * Optional personal-wallet payer. When present, the x402 authorization entry
   * is signed by the user's connected browser wallet instead of the backend
   * demo key. The policy gate still runs and reserves budget BEFORE this
   * signer is ever constructed or invoked, and the wallet only signs the exact
   * preimage OrbitGuard built from the approved challenge.
   */
  walletPayer?: {
    address: string;
    signAuthEntry: (
      authEntry: string,
      opts?: { networkPassphrase?: string; address?: string }
    ) => Promise<{ signedAuthEntry: string; signerAddress?: string }>;
  };
}

/**
 * PolicyDeniedError - thrown when policy rejects a payment BEFORE signing.
 */
export class PolicyDeniedError extends Error {
  public readonly code: DenialReason;
  public readonly paymentAttemptId: string;

  constructor(code: DenialReason, message: string, paymentAttemptId: string) {
    super(message);
    this.name = 'PolicyDeniedError';
    this.code = code;
    this.paymentAttemptId = paymentAttemptId;
  }
}

/**
 * PaymentStatusUncertainError - thrown when the payment was signed/transmitted
 * but its settlement outcome cannot be established. The reservation is RETAINED.
 */
export class PaymentStatusUncertainError extends Error {
  public readonly paymentAttemptId: string;

  constructor(message: string, paymentAttemptId: string) {
    super(message);
    this.name = 'PaymentStatusUncertainError';
    this.paymentAttemptId = paymentAttemptId;
  }
}

// ============================================================================
// URL / origin validation (Task 5)
// ============================================================================

/** Exact-origin check: parse the URL and compare origin, never string prefix. */
/** Origin of an HTTPS URL, or null when unparseable / not HTTPS. */
function originOf(urlString: string): string | null {
  try {
    const url = new URL(urlString);
    if (url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Path portion of an HTTPS URL (for audit labels), or '' when unparseable. */
function pathOf(urlString: string): string {
  try {
    return new URL(urlString).pathname;
  } catch {
    return '';
  }
}

/**
 * True when two URLs point at the same resource: identical HTTPS origin and
 * identical path (query strings and fragments are ignored).
 */
function sameResource(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    if (ua.protocol !== 'https:' || ub.protocol !== 'https:') return false;
    return ua.origin === ub.origin && ua.pathname === ub.pathname;
  } catch {
    return false;
  }
}

/** SSRF-safe destination URL validation. Fails closed. */
function validateDestinationUrl(urlString: string): { valid: boolean; reason?: string } {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return { valid: false, reason: 'Invalid URL format' };
  }

  if (url.protocol !== 'https:') {
    return { valid: false, reason: 'Only HTTPS URLs allowed' };
  }
  if (url.username || url.password) {
    return { valid: false, reason: 'URL credentials not allowed' };
  }
  if (url.port && url.port !== '443') {
    return { valid: false, reason: 'Non-standard ports not allowed' };
  }

  const host = url.hostname.toLowerCase();

  // Reject IP literals outright (avoids DNS-rebinding surprises for this MVP).
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    return { valid: false, reason: 'IP literal hostnames not allowed' };
  }

  // Reject obvious private/reserved names.
  const blocked = [
    /^localhost$/i,
    /\.localhost$/i,
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^172\.(1[6-9]|2\d|3[0-1])\./,
    /^169\.254\./,
    /^0\./,
    /^::1$/,
    /^fc00:/i,
    /^fe80:/i,
  ];
  if (blocked.some((r) => r.test(host))) {
    return { valid: false, reason: 'Private/reserved IP addresses not allowed' };
  }

  return { valid: true };
}

// ============================================================================
// Policy evaluation (Task 2) — pure DB checks against the selected requirements
// ============================================================================

async function evaluatePolicy(
  missionId: string,
  requirements: PaymentRequirements,
  paymentRequired: { resource?: { url?: string } } | undefined,
  options: GuardedFetchOptions,
  paymentAttemptId: string
): Promise<PolicyCheckResult> {
  const deny = (denialCode: DenialReason, message: string): PolicyCheckResult => ({
    allowed: false,
    denialCode,
    message,
  });

  // 1. Mission exists
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  if (!mission) return deny('MISSION_NOT_APPROVED', 'Mission not found');

  // 2. Mission status
  if (mission.status !== 'APPROVED' && mission.status !== 'RUNNING') {
    return deny('MISSION_NOT_APPROVED', `Mission status ${mission.status} cannot spend`);
  }

  // 3. Expiry
  if (new Date(mission.expiresAt).getTime() <= Date.now()) {
    return deny('MISSION_EXPIRED', 'Mission has expired');
  }

  // 4. Idempotency: block a requestId that already settled or is in flight
  const dupe = await db.query.paymentAttempts.findFirst({
    where: and(
      eq(schema.paymentAttempts.requestId, options.requestId),
      ne(schema.paymentAttempts.id, paymentAttemptId)
    ),
  });
  if (
    dupe &&
    ['RESERVED', 'SIGNING', 'SETTLING', 'SETTLED', 'UNCERTAIN'].includes(dupe.status)
  ) {
    return deny('REQUEST_LIMIT_REACHED', 'Request already paid or in progress');
  }

  // 5. Resource origin — must be HTTPS. The exact origin is then matched
  // against the mission's approved recipients (check 9). No marketplace or
  // provider is trusted by name: approval is per (origin, payTo) pair.
  const resourceUrl = paymentRequired?.resource?.url ?? options.resourceUrl;
  if (!resourceUrl) return deny('SERVICE_NOT_ALLOWLISTED', 'Missing resource URL');
  let resourceOrigin: string;
  try {
    const parsedResource = new URL(resourceUrl);
    if (parsedResource.protocol !== 'https:') {
      return deny('UNSAFE_URL', 'Only HTTPS resource URLs allowed');
    }
    resourceOrigin = parsedResource.origin;
  } catch {
    return deny('UNSAFE_URL', 'Malformed resource URL');
  }

  // 6. Network
  if (requirements.network !== STELLAR_TESTNET_NETWORK) {
    return deny('NETWORK_NOT_ALLOWED', `Only ${STELLAR_TESTNET_NETWORK} allowed`);
  }

  // 7. Scheme
  if (requirements.scheme !== X402_SCHEME_EXACT) {
    return deny('SCHEME_NOT_ALLOWED', `Only ${X402_SCHEME_EXACT} scheme allowed`);
  }

  // 8. Asset (USDC SAC)
  const usdcSac = await getTestnetUSDCSAC();
  if (requirements.asset !== usdcSac) {
    return deny('ASSET_NOT_ALLOWED', 'Invalid payment asset');
  }

  // 9. Recipient actively approved for THIS exact origin + address.
  //    Discovery metadata never approves anything: only the owner approval
  //    flow (approveRecipient) creates these rows.
  const recipient = await db.query.approvedRecipients.findFirst({
    where: and(
      eq(schema.approvedRecipients.missionId, missionId),
      eq(schema.approvedRecipients.providerOrigin, resourceOrigin),
      eq(schema.approvedRecipients.network, STELLAR_TESTNET_NETWORK),
      eq(schema.approvedRecipients.publicAddress, requirements.payTo),
      eq(schema.approvedRecipients.active, true)
    ),
  });
  if (!recipient) {
    return deny('RECIPIENT_NOT_APPROVED', 'Recipient not approved for this mission');
  }

  // 10. Amount: strict atomic integer parse
  let amountUnits: bigint;
  try {
    amountUnits = parseAtomicUSDC(requirements.amount);
  } catch {
    return deny('INVALID_PAYMENT_CHALLENGE', 'Invalid or non-atomic amount');
  }
  if (amountUnits <= 0n) {
    return deny('INVALID_PAYMENT_CHALLENGE', 'Amount must be positive');
  }
  if (amountUnits > BigInt(Number.MAX_SAFE_INTEGER)) {
    return deny('INVALID_PAYMENT_CHALLENGE', 'Amount too large');
  }

  // 11. Per-request limit
  if (amountUnits > toAtomicBigInt(mission.maxPerRequestUnits)) {
    return deny('PER_REQUEST_LIMIT_EXCEEDED', 'Amount exceeds per-request cap');
  }

  // 12. Remaining mission budget
  const available =
    toAtomicBigInt(mission.totalBudgetUnits) -
    toAtomicBigInt(mission.spentUnits) -
    toAtomicBigInt(mission.reservedUnits);
  if (amountUnits > available) {
    // Metadata only: record the seller's quoted amount and recipient on the
    // denied audit row so receipts show what WAS requested. The denial still
    // happens before signing — nothing is reserved and no funds move.
    return {
      allowed: false,
      denialCode: 'MISSION_BUDGET_EXHAUSTED',
      message: 'Insufficient mission budget',
      amountUnits,
      payTo: requirements.payTo,
    };
  }

  // 13. Route/method allowlist — the mission's selected service must cover
  //      this exact resource (origin + path) and method.
  const allowedService = await db.query.missionServices.findFirst({
    where: and(
      eq(schema.missionServices.missionId, missionId),
      eq(schema.missionServices.serviceKey, options.serviceKey),
      eq(schema.missionServices.httpMethod, options.httpMethod),
      eq(schema.missionServices.enabled, true)
    ),
  });
  if (!allowedService) {
    return deny('SERVICE_NOT_ALLOWLISTED', 'Service not allowed for this mission');
  }
  if (!sameResource(allowedService.routeTemplate, resourceUrl)) {
    return deny('SERVICE_NOT_ALLOWLISTED', 'Resource URL not in the mission allowlist');
  }

  // 13b. Trust policy: the current agentic flow never accepts `settled` (weakest)
  //      listings. origin_verified / domain_verified pass; there is no owner
  //      acceptance checkbox in the user flow.
  if (allowedService.trust === 'settled' && !mission.allowSettledListings) {
    return deny('TRUST_NOT_APPROVED', 'Listing trust "settled" is not accepted by policy');
  }

  // 14. Request count limits: global mission cap + per-service maxCalls
  const settledRow = await db
    .select({ count: count() })
    .from(schema.paymentAttempts)
    .where(and(eq(schema.paymentAttempts.missionId, missionId), eq(schema.paymentAttempts.status, 'SETTLED')));
  if ((settledRow[0]?.count ?? 0) >= mission.maxPurchases) {
    return deny('REQUEST_LIMIT_REACHED', 'Maximum purchases reached for this mission');
  }
  const serviceSettledRow = await db
    .select({ count: count() })
    .from(schema.paymentAttempts)
    .where(
      and(
        eq(schema.paymentAttempts.missionId, missionId),
        eq(schema.paymentAttempts.serviceKey, options.serviceKey),
        eq(schema.paymentAttempts.status, 'SETTLED')
      )
    );
  if ((serviceSettledRow[0]?.count ?? 0) >= allowedService.maxCalls) {
    return deny('REQUEST_LIMIT_REACHED', 'Per-service call limit reached');
  }

  // 15. URL-fetching services: SSRF-safe destination + explicit domain
  //     approval (FAIL CLOSED). Applies to providers whose requests fetch
  //     owner-supplied URLs; marketplace API calls do not set this flag.
  if (allowedService.requiresUrlApproval) {
    if (!options.destinationUrl) {
      return deny('UNSAFE_URL', 'URL-fetching service request missing destination URL');
    }

    // SSRF validation
    const urlCheck = validateDestinationUrl(options.destinationUrl);
    if (!urlCheck.valid) {
      return deny('UNSAFE_URL', urlCheck.reason ?? 'Unsafe destination URL');
    }

    // Explicit active hostname approval required — no approval means rejection.
    const hostname = new URL(options.destinationUrl).hostname.toLowerCase();
    const domainApproval = await db.query.approvedDomains.findFirst({
      where: and(
        eq(schema.approvedDomains.missionId, missionId),
        eq(schema.approvedDomains.hostname, hostname),
        eq(schema.approvedDomains.active, true)
      ),
    });
    if (!domainApproval) {
      return deny('ARTICLE_DOMAIN_NOT_APPROVED', `Domain ${hostname} not approved`);
    }
  }

  return { allowed: true, message: 'Policy checks passed', amountUnits, payTo: requirements.payTo };
}

// ============================================================================
// x402 challenge extraction (HTTP 402 header + in-band MCP transports)
// ============================================================================

/** Read a response body once, tolerating empty or invalid bodies. */
async function readBodyText(response: FetchLikeResponse): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

export interface ExtractedChallenge {
  paymentRequired: PaymentRequired;
  source: 'header' | 'inband';
}

/**
 * Extract the x402 payment challenge from a response.
 *
 * - HTTP 402 + PAYMENT-REQUIRED header: the standard transport.
 * - In-band: some MCP streamable-http sellers embed the x402 v2 PaymentRequired
 *   object inside the JSON-RPC result (HTTP 200 + SSE) instead of returning 402.
 *   Recognising it keeps OrbitGuard in control: the challenge is still validated
 *   by policy BEFORE signing, and an unrecognised body can never be mistaken for
 *   purchased data.
 */
function extractChallenge(response: FetchLikeResponse, bodyText: string): ExtractedChallenge | null {
  if (response.status === 402) {
    const header =
      response.headers.get('PAYMENT-REQUIRED') || response.headers.get('X-PAYMENT');
    if (!header) return null;
    try {
      return { paymentRequired: decodePaymentRequiredHeader(header), source: 'header' };
    } catch {
      return null;
    }
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('json') && !contentType.includes('event-stream')) {
    return null;
  }
  for (const candidate of challengeCandidates(bodyText, contentType)) {
    const found = asInBandChallenge(candidate);
    if (found) return { paymentRequired: found, source: 'inband' };
  }
  return null;
}

/** Yield JSON objects found in a (possibly SSE) body, including nested JSON-RPC parts. */
function* challengeCandidates(bodyText: string, contentType: string): Generator<unknown> {
  if (!bodyText) return;
  if (contentType.includes('event-stream')) {
    for (const line of bodyText.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      try {
        yield* deepCandidates(JSON.parse(trimmed.slice(5).trim()));
      } catch {
        // non-JSON frame
      }
    }
    return;
  }
  try {
    yield* deepCandidates(JSON.parse(bodyText));
  } catch {
    // non-JSON body
  }
}

function* deepCandidates(value: unknown): Generator<unknown> {
  if (!value || typeof value !== 'object') return;
  yield value;
  const obj = value as Record<string, unknown>;
  yield obj.structuredContent;
  const result = obj.result as Record<string, unknown> | undefined;
  if (result && typeof result === 'object') {
    yield result.structuredContent;
    const content = result.content;
    if (Array.isArray(content)) {
      for (const part of content) {
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          try {
            yield JSON.parse((part as { text: string }).text);
          } catch {
            // plain-text part
          }
        }
      }
    }
  }
}

function asInBandChallenge(value: unknown): PaymentRequired | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  if (
    obj.x402Version === 2 &&
    Array.isArray(obj.accepts) &&
    obj.accepts.length > 0 &&
    obj.resource &&
    typeof obj.resource === 'object'
  ) {
    return value as PaymentRequired;
  }
  return null;
}

/** Extract the paid tool result / JSON body from a (possibly SSE) response. */
function extractResultData(bodyText: string, contentType: string): unknown {
  if (!bodyText) return null;
  if (!contentType.includes('event-stream')) {
    try {
      return JSON.parse(bodyText);
    } catch {
      return null;
    }
  }
  let last: unknown = null;
  for (const line of bodyText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    try {
      const frame = JSON.parse(trimmed.slice(5).trim()) as {
        result?: Record<string, unknown>;
      };
      const result = frame.result;
      if (result && typeof result === 'object') {
        const content = result.content;
        if (Array.isArray(content)) {
          for (const part of content) {
            if (
              part &&
              typeof part === 'object' &&
              typeof (part as { text?: unknown }).text === 'string'
            ) {
              const text = (part as { text: string }).text;
              try {
                last = JSON.parse(text);
              } catch {
                last = text;
              }
            }
          }
        }
        if (last === null && result.structuredContent) {
          last = result.structuredContent;
        }
      } else {
        last = frame;
      }
    } catch {
      // non-JSON frame
    }
  }
  return last;
}

/** Inject the signed payment into a JSON-RPC tools/call per the x402 MCP transport. */
function withMcpPaymentMeta(body: unknown, paymentPayload: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const obj = body as Record<string, unknown>;
  const params = (
    obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
      ? obj.params
      : {}
  ) as Record<string, unknown>;
  const meta = (
    params._meta && typeof params._meta === 'object' && !Array.isArray(params._meta)
      ? params._meta
      : {}
  ) as Record<string, unknown>;
  meta['x402/payment'] = paymentPayload;
  params._meta = meta;
  return { ...obj, params };
}

/**
 * Extract settlement from an MCP tool result's `_meta["x402/payment-response"]`.
 * Accepts either the base64 header encoding or a plain SettleResponse object.
 */
function extractInBandSettle(bodyText: string, contentType: string): SettleResponse | null {
  for (const candidate of challengeCandidates(bodyText, contentType)) {
    const value = candidate as Record<string, unknown> | null;
    if (!value || typeof value !== 'object') continue;
    const result = value.result as Record<string, unknown> | undefined;
    const meta = (result?._meta ?? value._meta) as Record<string, unknown> | undefined;
    if (!meta) continue;
    const raw = meta['x402/payment-response'];
    if (raw === undefined || raw === null) continue;
    if (typeof raw === 'string') {
      try {
        return decodePaymentResponseHeader(raw) as SettleResponse;
      } catch {
        // not the base64 encoding; try object form below
      }
      continue;
    }
    if (typeof raw === 'object' && typeof (raw as Record<string, unknown>).success === 'boolean') {
      return raw as SettleResponse;
    }
  }
  return null;
}

// ============================================================================
// Budget reservation / settlement (Task 3, Task 6) — atomic + idempotent
// ============================================================================

/**
 * Atomically reserve budget and transition the attempt QUOTED -> RESERVED.
 * Returns false if the attempt is not in QUOTED state (idempotent) or the
 * mission lacks budget. Never allows a negative reserved balance.
 */
async function reserveBudgetAtomic(
  paymentAttemptId: string,
  missionId: string,
  amountUnits: bigint,
  payTo: string
): Promise<boolean> {
  return withTransaction(async (tx) => {
    // Row locks make the read-modify-write safe across concurrent Vercel
    // instances, not just within one process.
    const [attempt] = await tx
      .select({ id: schema.paymentAttempts.id, status: schema.paymentAttempts.status })
      .from(schema.paymentAttempts)
      .where(eq(schema.paymentAttempts.id, paymentAttemptId))
      .for('update');
    if (!attempt || attempt.status !== 'QUOTED') return false;

    const [mission] = await tx
      .select({
        id: schema.missions.id,
        totalBudgetUnits: schema.missions.totalBudgetUnits,
        spentUnits: schema.missions.spentUnits,
        reservedUnits: schema.missions.reservedUnits,
      })
      .from(schema.missions)
      .where(eq(schema.missions.id, missionId))
      .for('update');
    if (!mission) return false;

    const available =
      toAtomicBigInt(mission.totalBudgetUnits) -
      toAtomicBigInt(mission.spentUnits) -
      toAtomicBigInt(mission.reservedUnits);
    if (amountUnits > available) return false;

    const amountNumber = Number(amountUnits);

    await tx
      .update(schema.missions)
      .set({ reservedUnits: mission.reservedUnits + amountNumber })
      .where(eq(schema.missions.id, missionId));

    // The WHERE status='QUOTED' guard is belt-and-braces: the attempt row is
    // already locked for this transaction.
    await tx
      .update(schema.paymentAttempts)
      .set({
        status: 'RESERVED',
        amountUnits: amountNumber,
        payToPublicAddress: payTo,
        updatedAt: nowISO(),
      })
      .where(and(eq(schema.paymentAttempts.id, paymentAttemptId), eq(schema.paymentAttempts.status, 'QUOTED')));

    return true;
  });
}

/** Consume a reservation exactly once: RESERVED/SIGNING/SETTLING/UNCERTAIN -> SETTLED. */
export async function confirmSettlement(
  paymentAttemptId: string,
  missionId: string,
  amountUnits: number,
  transactionHash: string | null,
  chainEvidence?: { confirmed: boolean; successful: boolean; ledger: number } | null
): Promise<void> {
  await withTransaction(async (tx) => {
    const [attempt] = await tx
      .select({ id: schema.paymentAttempts.id, status: schema.paymentAttempts.status })
      .from(schema.paymentAttempts)
      .where(eq(schema.paymentAttempts.id, paymentAttemptId))
      .for('update');
    if (!attempt) return;
    if (attempt.status === 'SETTLED') return; // idempotent: never double-consume

    const [mission] = await tx
      .select({
        id: schema.missions.id,
        spentUnits: schema.missions.spentUnits,
        reservedUnits: schema.missions.reservedUnits,
      })
      .from(schema.missions)
      .where(eq(schema.missions.id, missionId))
      .for('update');
    if (!mission) return;

    await tx
      .update(schema.missions)
      .set({
        spentUnits: mission.spentUnits + amountUnits,
        reservedUnits: Math.max(0, mission.reservedUnits - amountUnits),
      })
      .where(eq(schema.missions.id, missionId));

    await tx
      .update(schema.paymentAttempts)
      .set({
        status: 'SETTLED',
        transactionHash: transactionHash ?? null,
        chainVerified: chainEvidence ? chainEvidence.confirmed && chainEvidence.successful : null,
        chainLedger: chainEvidence?.ledger ?? null,
        updatedAt: nowISO(),
      })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
  });
}

/**
 * Release a held reservation exactly once (idempotent) and mark the attempt
 * FAILED. Applies to states that can still hold a reservation without a
 * settled payment: RESERVED (pre-sign failure), SIGNING (seller rejected the
 * signature — settlement never happened) and UNCERTAIN (reconciled as
 * conclusively unsuccessful).
 */
export async function releaseReservation(
  paymentAttemptId: string,
  missionId: string
): Promise<void> {
  await withTransaction(async (tx) => {
    const [attempt] = await tx
      .select({
        id: schema.paymentAttempts.id,
        status: schema.paymentAttempts.status,
        amountUnits: schema.paymentAttempts.amountUnits,
      })
      .from(schema.paymentAttempts)
      .where(eq(schema.paymentAttempts.id, paymentAttemptId))
      .for('update');
    if (!attempt) return;
    // Only these states can hold a reservation without a settled payment.
    if (
      attempt.status !== 'RESERVED' &&
      attempt.status !== 'SIGNING' &&
      attempt.status !== 'UNCERTAIN'
    ) {
      return;
    }

    const [mission] = await tx
      .select({
        id: schema.missions.id,
        reservedUnits: schema.missions.reservedUnits,
      })
      .from(schema.missions)
      .where(eq(schema.missions.id, missionId))
      .for('update');
    if (mission) {
      await tx
        .update(schema.missions)
        .set({ reservedUnits: Math.max(0, mission.reservedUnits - attempt.amountUnits) })
        .where(eq(schema.missions.id, missionId));
    }

    await tx
      .update(schema.paymentAttempts)
      .set({ status: 'FAILED', updatedAt: nowISO() })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
  });
}

/** Mark uncertain and RETAIN the reservation (outcome unknown, may have spent). */
export async function markUncertain(paymentAttemptId: string): Promise<void> {
  await db
    .update(schema.paymentAttempts)
    .set({ status: 'UNCERTAIN', updatedAt: nowISO() })
    .where(eq(schema.paymentAttempts.id, paymentAttemptId));
}

/** Mark denied (policy rejected before signing). No reservation was made. */
async function markDenied(
  paymentAttemptId: string,
  denialCode: DenialReason,
  amountUnits: bigint | undefined,
  payTo: string | undefined
): Promise<void> {
  await db
    .update(schema.paymentAttempts)
    .set({
      status: 'DENIED',
      denialCode,
      amountUnits: amountUnits != null ? Number(amountUnits) : undefined,
      payToPublicAddress: payTo ?? undefined,
      updatedAt: nowISO(),
    })
    .where(eq(schema.paymentAttempts.id, paymentAttemptId));
}

// ============================================================================
// Guarded payment execution (Tasks 1, 2, 6, 7, 8)
// ============================================================================

export async function executeGuardedPayment(
  options: GuardedFetchOptions
): Promise<PaymentExecutionResult> {
  const paymentAttemptId = generateId();

  // Per-attempt closure state (Task 8: no shared mutable state across requests)
  let signed = false; // set by onAfterPaymentCreation (signing succeeded)
  let reserved = false; // set after a successful reservation
  let reservedAmount: bigint | undefined;
  let denial: PolicyCheckResult | undefined;

  // Create the attempt row up-front (QUOTED).
  await db.insert(schema.paymentAttempts).values({
    id: paymentAttemptId,
    missionId: options.missionId,
    requestId: options.requestId,
    providerOrigin: originOf(options.resourceUrl) ?? '',
    serviceKey: options.serviceKey,
    httpMethod: options.httpMethod,
    route: options.route ?? pathOf(options.resourceUrl),
    resourceUrl: options.resourceUrl,
    amountUnits: 0,
    assetContract: await getTestnetUSDCSAC(),
    network: STELLAR_TESTNET_NETWORK,
    scheme: X402_SCHEME_EXACT,
    payToPublicAddress: '',
    status: 'QUOTED',
    createdAt: nowISO(),
    updatedAt: nowISO(),
  });

  await logEvent({
    missionId: options.missionId,
    paymentAttemptId,
    eventType: 'PAYMENT_ATTEMPT_CREATED',
    status: 'QUOTED',
    message: `Payment attempt created for ${options.serviceKey} ${options.route}`,
  });

  // Build a DEDICATED client for this attempt (Task 8). Demo mode signs with
  // the backend key; personal-wallet mode delegates to the user's browser
  // wallet via the signing bridge. In BOTH cases the policy gate above has
  // already run and reserved budget before any signer exists in the flow.
  const signer = options.walletPayer
    ? {
        address: options.walletPayer.address,
        signAuthEntry: options.walletPayer.signAuthEntry,
      }
    : createEd25519Signer(config.stellarSecretKey, STELLAR_TESTNET_NETWORK);
  const scheme = new ExactStellarScheme(signer, {
    url: config.stellarRpcUrl,
    horizonUrl: config.stellarHorizonUrl,
  });

  const client = new x402Client();
  client.register(STELLAR_TESTNET_NETWORK, scheme);
  // OrbitGuard enforces its own asset/amount/budget allowlist in evaluatePolicy
  // (inside onBeforePaymentCreation). The SDK's built-in spendControls run BEFORE
  // that hook and would reject assets not in its "default assets" table, so we
  // disable them and let our policy be the sole authority.
  client.setSpendControls(false);

  // POLICY GATE — runs before the signer. Abort here means NO signing.
  client.onBeforePaymentCreation(async (ctx) => {
    const decision = await evaluatePolicy(
      options.missionId,
      ctx.selectedRequirements,
      ctx.paymentRequired as { resource?: { url?: string } } | undefined,
      options,
      paymentAttemptId
    );

    if (!decision.allowed) {
      denial = decision;
      await markDenied(paymentAttemptId, decision.denialCode!, decision.amountUnits, decision.payTo);
      await logEvent({
        missionId: options.missionId,
        paymentAttemptId,
        eventType: 'PAYMENT_DENIED',
        status: 'DENIED',
        message: decision.message,
        metadata: { denialCode: decision.denialCode },
      });
      return { abort: true, reason: decision.message };
    }

    // Policy passed — reserve budget atomically before allowing signing.
    const ok = await reserveBudgetAtomic(
      paymentAttemptId,
      options.missionId,
      decision.amountUnits!,
      decision.payTo!
    );
    if (!ok) {
      denial = { allowed: false, denialCode: 'MISSION_BUDGET_EXHAUSTED', message: 'Reservation failed' };
      await markDenied(paymentAttemptId, 'MISSION_BUDGET_EXHAUSTED', decision.amountUnits, decision.payTo);
      await logEvent({
        missionId: options.missionId,
        paymentAttemptId,
        eventType: 'PAYMENT_DENIED',
        status: 'DENIED',
        message: 'Budget reservation failed',
      });
      return { abort: true, reason: 'Budget reservation failed' };
    }

    reserved = true;
    reservedAmount = decision.amountUnits;
    await logEvent({
      missionId: options.missionId,
      paymentAttemptId,
      eventType: 'BUDGET_RESERVED',
      status: 'RESERVED',
      message: `Reserved ${formatAtomicUSDC(decision.amountUnits!)} USDC`,
    });
    // Returning undefined proceeds to payment payload creation (signing).
  });

  // RECORD signing success so we can distinguish pre/post-sign failures.
  client.onAfterPaymentCreation(async () => {
    signed = true;
    await db
      .update(schema.paymentAttempts)
      .set({ status: 'SIGNING', updatedAt: nowISO() })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
    await logEvent({
      missionId: options.missionId,
      paymentAttemptId,
      eventType: 'PAYMENT_SIGNED',
      status: 'SIGNING',
      message: 'Payment payload created (signer invoked)',
    });
  });

  const url = options.resourceUrl;
  // MCP streamable-http transports reject clients that do not declare BOTH
  // Accept types (HTTP 406) and signal payment requirements in-band inside the
  // tool result instead of via HTTP 402.
  const accept =
    options.resourceType === 'mcp'
      ? 'application/json, text/event-stream'
      : 'application/json';
  const init: FetchLikeInit = {
    method: options.httpMethod,
    headers: {
      'Content-Type': 'application/json',
      Accept: accept,
      ...(options.headers as Record<string, string> | undefined),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    redirect: 'error', // reject redirects during paid requests (Task 5)
  };

  try {
    const firstResponse = await orbitFetch(url, init);
    const firstText = await readBodyText(firstResponse);
    const challenge = extractChallenge(firstResponse, firstText);

    let response = firstResponse;
    let responseText = firstText;

    if (challenge) {
      // The policy gate (onBeforePaymentCreation) runs inside createPaymentPayload:
      // an abort throws BEFORE the signer is invoked — the identical guarantee as
      // the SDK-wrapped 402 flow, now also covering in-band MCP challenges.
      const paymentPayload = await client.createPaymentPayload(challenge.paymentRequired);

      if (options.resourceType === 'mcp') {
        // Official x402 MCP transport: the payment rides in the JSON-RPC call's
        // params._meta["x402/payment"] (not an HTTP header), and settlement
        // returns in the result's _meta["x402/payment-response"].
        response = await orbitFetch(url, {
          ...init,
          body: JSON.stringify(withMcpPaymentMeta(options.body, paymentPayload)),
        });
      } else {
        const signatureHeader = encodePaymentSignatureHeader(paymentPayload);
        response = await orbitFetch(url, {
          ...init,
          headers: {
            ...(init.headers as Record<string, string>),
            'PAYMENT-SIGNATURE': signatureHeader,
          },
        });
      }
      responseText = await readBodyText(response);

      // Some MCP transports re-issue the challenge in-band when the payment is
      // rejected: conclusive failure — the seller never settled, funds never moved.
      const rejected = extractChallenge(response, responseText);
      if (rejected && rejected.source === 'inband') {
        await releaseReservation(paymentAttemptId, options.missionId);
        await db
          .update(schema.paymentAttempts)
          .set({ status: 'FAILED', updatedAt: nowISO() })
          .where(eq(schema.paymentAttempts.id, paymentAttemptId));
        await logEvent({
          missionId: options.missionId,
          paymentAttemptId,
          eventType: 'PAYMENT_FAILED',
          status: 'FAILED',
          message: 'Seller rejected the payment signature and re-issued the challenge',
        });
        return {
          success: false,
          paymentAttemptId,
          error: 'Seller rejected the payment signature',
        };
      }
    }

    // ---- Settlement verification (Task 6, Task 7) ----
    const settlementHeader =
      response.headers.get('PAYMENT-RESPONSE') || // v2
      response.headers.get('X-PAYMENT-RESPONSE'); // v1 (legacy)

    let settle: SettleResponse | null = null;
    if (settlementHeader) {
      try {
        settle = decodePaymentResponseHeader(settlementHeader);
      } catch {
        settle = null;
      }
    }
    if (!settle) {
      // MCP transport: settlement rides in the result's _meta.
      settle = extractInBandSettle(responseText, response.headers.get('content-type') ?? '');
    }

    const verifiedSuccess =
      response.ok &&
      settle !== null &&
      settle.success === true &&
      typeof settle.transaction === 'string' &&
      settle.transaction.length > 0;

    if (!verifiedSuccess) {
      // Explicit unsuccessful settlement from the facilitator is conclusive:
      // funds were not spent. Release the reservation and mark FAILED.
      const explicitFailure =
        settle !== null && settle.success === false && !!settle.errorReason;

      if (explicitFailure && !signed) {
        await releaseReservation(paymentAttemptId, options.missionId);
        await db
          .update(schema.paymentAttempts)
          .set({
            status: 'FAILED',
            paymentResponseHeader: settlementHeader ?? undefined,
            providerResponseDigest: safeDigest(settle),
            updatedAt: nowISO(),
          })
          .where(eq(schema.paymentAttempts.id, paymentAttemptId));
        await logEvent({
          missionId: options.missionId,
          paymentAttemptId,
          eventType: 'PAYMENT_FAILED',
          status: 'FAILED',
          message: `Settlement failed: ${settle?.errorReason ?? 'unknown'}`,
        });
        return {
          success: false,
          paymentAttemptId,
          error: `Settlement failed: ${settle?.errorReason ?? 'unknown'}`,
        };
      }

      // No signing and no settlement header: the paid request never carried a
      // payment (e.g. provider returned a non-402 error or a free response).
      // No funds could have moved -> conclusive FAILED, release the reservation.
      if (!signed && !settlementHeader) {
        await releaseReservation(paymentAttemptId, options.missionId);
        await db
          .update(schema.paymentAttempts)
          .set({ status: 'FAILED', updatedAt: nowISO() })
          .where(eq(schema.paymentAttempts.id, paymentAttemptId));
        await logEvent({
          missionId: options.missionId,
          paymentAttemptId,
          eventType: 'PAYMENT_FAILED',
          status: 'FAILED',
          message: `Provider responded without a payment challenge (HTTP ${response.status})`,
        });
        return {
          success: false,
          paymentAttemptId,
          error: `Provider responded without a payment challenge (HTTP ${response.status})`,
        };
      }

      // Otherwise the outcome is ambiguous (or signed but unconfirmed):
      // retain the reservation and mark UNCERTAIN. Do NOT auto-retry.
      await markUncertain(paymentAttemptId);
      await db
        .update(schema.paymentAttempts)
        .set({
          paymentResponseHeader: settlementHeader ?? undefined,
          providerResponseDigest: safeDigest(settle),
          updatedAt: nowISO(),
        })
        .where(eq(schema.paymentAttempts.id, paymentAttemptId));
      await logEvent({
        missionId: options.missionId,
        paymentAttemptId,
        eventType: 'PAYMENT_UNCERTAIN',
        status: 'UNCERTAIN',
        message: signed
          ? 'Payment signed but settlement could not be verified; reservation retained'
          : 'Payment outcome uncertain; reservation retained',
      });
      throw new PaymentStatusUncertainError(
        'Payment outcome could not be verified',
        paymentAttemptId
      );
    }

    // On-chain confirmation of the settlement transaction.
    const evidence = await lookupTransaction(settle!.transaction!);
    const chainConfirmed = !!evidence && evidence.confirmed && evidence.successful;

    if (!chainConfirmed) {
      // Signed + facilitator says success, but chain lookup did not confirm.
      // Treat as uncertain and retain the reservation rather than falsely
      // recording a settled payment.
      await markUncertain(paymentAttemptId);
      await db
        .update(schema.paymentAttempts)
        .set({
          transactionHash: settle!.transaction,
          paymentResponseHeader: settlementHeader ?? undefined,
          updatedAt: nowISO(),
        })
        .where(eq(schema.paymentAttempts.id, paymentAttemptId));
      await logEvent({
        missionId: options.missionId,
        paymentAttemptId,
        eventType: 'PAYMENT_UNCERTAIN',
        status: 'UNCERTAIN',
        message: 'Settlement reported success but on-chain confirmation pending; reservation retained',
        metadata: { transactionHash: settle!.transaction },
      });
      throw new PaymentStatusUncertainError(
        'Settlement not confirmed on-chain',
        paymentAttemptId
      );
    }

    // Conclusive success: consume the reservation exactly once.
    await confirmSettlement(
      paymentAttemptId,
      options.missionId,
      Number(reservedAmount ?? 0n),
      settle!.transaction!,
      { confirmed: evidence!.confirmed, successful: evidence!.successful, ledger: evidence!.ledger }
    );

    await logEvent({
      missionId: options.missionId,
      paymentAttemptId,
      eventType: 'PAYMENT_SETTLED',
      status: 'SETTLED',
      message: `Payment settled: ${formatAtomicUSDC(reservedAmount ?? 0n)} USDC`,
      metadata: {
        transactionHash: settle!.transaction,
        payer: options.walletPayer ? 'personal' : 'demo',
        ...(options.walletPayer ? { payerAddress: options.walletPayer.address } : {}),
      },
    });

    const responseData = extractResultData(
      responseText,
      response.headers.get('content-type') ?? ''
    );

    // Persist the actual purchased data for SETTLED attempts only, so the user
    // can inspect exactly what they paid for. Size-capped; oversized payloads
    // are stored as an explicit truncation envelope, never silently dropped.
    if (responseData !== null && responseData !== undefined) {
      const payloadText = JSON.stringify(responseData);
      const MAX_PAYLOAD_CHARS = 120_000;
      const stored =
        payloadText.length > MAX_PAYLOAD_CHARS
          ? JSON.stringify({
              __truncated: true,
              __sizeBytes: payloadText.length,
              content: payloadText.slice(0, MAX_PAYLOAD_CHARS),
            })
          : payloadText;
      await db
        .update(schema.paymentAttempts)
        .set({ responsePayload: stored, updatedAt: nowISO() })
        .where(eq(schema.paymentAttempts.id, paymentAttemptId));
    }

    return {
      success: true,
      paymentAttemptId,
      responseData,
      settlementHeader: settlementHeader ?? undefined,
      transactionHash: settle!.transaction,
    };
  } catch (error) {
    // Policy abort: the hook already recorded DENIED. Re-throw typed.
    if (denial) {
      throw new PolicyDeniedError(denial.denialCode!, denial.message, paymentAttemptId);
    }

    // SDK wraps hook-abort and signing errors; detect our own denial marker first.
    if (error instanceof PaymentStatusUncertainError) {
      throw error;
    }

    // If we never signed and never reserved, this is a pre-sign failure:
    // no funds could have moved. Mark FAILED (release if somehow reserved).
    if (!signed) {
      if (reserved) {
        await releaseReservation(paymentAttemptId, options.missionId);
      }
      await db
        .update(schema.paymentAttempts)
        .set({ status: 'FAILED', updatedAt: nowISO() })
        .where(eq(schema.paymentAttempts.id, paymentAttemptId));
      await logEvent({
        missionId: options.missionId,
        paymentAttemptId,
        eventType: 'PAYMENT_FAILED',
        status: 'FAILED',
        message: `Payment failed before signing: ${error instanceof Error ? error.message : 'unknown'}`,
      });
      throw error;
    }

    // Signed but the transport failed ambiguously: retain reservation, UNCERTAIN.
    await markUncertain(paymentAttemptId);
    await logEvent({
      missionId: options.missionId,
      paymentAttemptId,
      eventType: 'PAYMENT_UNCERTAIN',
      status: 'UNCERTAIN',
      message: `Payment outcome uncertain after signing: ${error instanceof Error ? error.message : 'unknown'}`,
    });
    throw new PaymentStatusUncertainError(
      `Payment failed after signing: ${error instanceof Error ? error.message : 'unknown'}`,
      paymentAttemptId
    );
  }
}

// ============================================================================
// Helpers
// ============================================================================

function safeDigest(settle: SettleResponse | null): string | undefined {
  if (!settle) return undefined;
  try {
    return JSON.stringify({
      success: settle.success,
      network: settle.network,
      errorReason: settle.errorReason,
      hasTransaction: !!settle.transaction,
    }).slice(0, 500);
  } catch {
    return undefined;
  }
}

interface LogEventOptions {
  missionId: string;
  runId?: string;
  paymentAttemptId?: string;
  eventType: string;
  status: string;
  message: string;
  metadata?: Record<string, unknown>;
}

async function logEvent(options: LogEventOptions): Promise<void> {
  await db.insert(schema.runEvents).values({
    id: generateId(),
    missionId: options.missionId,
    runId: options.runId || null,
    paymentAttemptId: options.paymentAttemptId || null,
    eventType: options.eventType,
    status: options.status,
    message: options.message,
    metadata: options.metadata ? JSON.stringify(options.metadata) : null,
    createdAt: nowISO(),
  });
}

// Exported for direct unit testing of the policy decision (no SDK/network).
export { evaluatePolicy };
// Backwards-compatible alias retained for any external importer.
export { evaluatePolicy as checkPaymentPolicyInternal };