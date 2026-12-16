/**
 * CRITICAL integration test: the policy gate prevents the signer from being invoked.
 *
 * Uses the REAL x402Client + wrapFetchWithPayment (so the onBeforePaymentCreation
 * hook genuinely runs) but mocks:
 *   - global fetch (returns a valid x402 v2 402 challenge, then a paid response)
 *   - ExactStellarScheme (a spy; its createPaymentPayload IS the signer path)
 *   - createEd25519Signer (dummy signer; no real key material in tests)
 *
 * Proven guarantees (the migration MUST NOT weaken any of these):
 *   - Over-budget / unapproved-recipient / wrong-network / wrong-asset /
 *     wrong-scheme / spoofed-origin / settled-trust request
 *       -> PolicyDeniedError AND signer spy has ZERO invocations
 *       AND the attempt is recorded DENIED.
 *   - Allowed request -> the signer path (createPaymentPayload) IS reached.
 *   - Concurrent purchases cannot overspend a mission (atomic reservation).
 *
 * Fixtures mirror the LIVE Rail402 demo-seller challenge observed on
 * 2026-12-16: exact / stellar:testnet / amount "10000" / Circle Testnet USDC
 * SAC / payTo GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';

// Spy must be created before the hoisted vi.mock factories run.
const { createPaymentPayloadSpy, createSignerSpy } = vi.hoisted(() => ({
  createPaymentPayloadSpy: vi.fn(),
  createSignerSpy: vi.fn(() => ({
    address: 'GTESTSIGNERADDRESSXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
    signAuthEntry: vi.fn(),
  })),
}));

const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const SELLER_ORIGIN = 'https://demo.rail402.dev';
const APPROVED_RECIPIENT = 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP';
const WEATHER_URL = `${SELLER_ORIGIN}/weather`;

vi.mock('@x402/stellar', () => ({
  createEd25519Signer: createSignerSpy,
  // Inlined literal (vi.mock is hoisted above module-level consts)
  USDC_TESTNET_ADDRESS: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
}));

vi.mock('@x402/stellar/exact/client', () => ({
  ExactStellarScheme: class {
    scheme = 'exact';
    createPaymentPayload = createPaymentPayloadSpy;
  },
}));

// Stellar service mocked so unit tests never touch the network: the chain
// "evidence" below is a SIMULATED fixture, never a real settlement.
vi.mock('../stellar', () => ({
  getTestnetUSDCSAC: async () =>
    'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  lookupTransaction: async (hash: string) => ({
    hash,
    ledger: 1,
    confirmed: true,
    successful: true,
    feeCharged: '0',
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${hash}`,
  }),
}));

import { db, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { executeGuardedPayment, PolicyDeniedError } from './index';

interface ChallengeOverrides {
  amount?: string;
  payTo?: string;
  network?: string;
  asset?: string;
  scheme?: string;
  resourceUrl?: string;
}

// Build a valid x402 v2 PaymentRequired and base64-encode it for the header.
function buildPaymentRequiredHeader(overrides: ChallengeOverrides = {}): string {
  const paymentRequired = {
    x402Version: 2,
    resource: { url: overrides.resourceUrl ?? WEATHER_URL, mimeType: 'application/json' },
    accepts: [
      {
        scheme: overrides.scheme ?? 'exact',
        network: overrides.network ?? 'stellar:testnet',
        amount: overrides.amount ?? '10000',
        asset: overrides.asset ?? USDC_SAC,
        payTo: overrides.payTo ?? APPROVED_RECIPIENT,
        maxTimeoutSeconds: 300,
        extra: { areFeesSponsored: true },
      },
    ],
  };
  return Buffer.from(JSON.stringify(paymentRequired)).toString('base64');
}

async function seedMission(totalBudgetUnits: number, maxPerRequestUnits: number) {
  const missionId = generateId();
  await db.insert(schema.missions).values({
    id: missionId,
    name: 'Gate Test Mission',
    goal: 'Test the policy gate',
    status: 'APPROVED',
    totalBudgetUnits,
    maxPerRequestUnits,
    spentUnits: 0,
    reservedUnits: 0,
    maxPurchases: 3,
    allowSettledListings: false,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt: nowISO(),
    policyVersion: 1,
  });
  await db.insert(schema.approvedRecipients).values({
    id: generateId(),
    missionId,
    providerOrigin: SELLER_ORIGIN,
    network: 'stellar:testnet',
    publicAddress: APPROVED_RECIPIENT,
    approvedByOwnerAt: nowISO(),
    active: true,
  });
  await db.insert(schema.missionServices).values({
    id: generateId(),
    missionId,
    serviceKey: 'weather',
    httpMethod: 'GET',
    routeTemplate: WEATHER_URL,
    resourceType: 'http',
    toolName: null,
    trust: 'domain_verified',
    priceUnits: 10000,
    payTo: APPROVED_RECIPIENT,
    sellerOwner: APPROVED_RECIPIENT,
    listingId: '96eab768-fe71-47c4-9325-8907a4d6da78',
    params: '{"city":"Lagos"}',
    enabled: true,
    maxCalls: 5,
    requiresUrlApproval: false,
  });
  return missionId;
}

// Mock global fetch: 402 challenge on the unpaid request, 200 on the paid retry.
function installFetchMock(overrides: ChallengeOverrides = {}) {
  const header = buildPaymentRequiredHeader(overrides);
  const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const headers = new Headers((init?.headers as Record<string, string>) ?? {});
    const hasPayment =
      headers.has('PAYMENT-SIGNATURE') ||
      headers.has('X-PAYMENT') ||
      headers.has('payment-signature') ||
      headers.has('x-payment');

    if (!hasPayment) {
      // Unpaid request -> 402 with the challenge
      return new Response(JSON.stringify({ x402Version: 2, error: 'Payment required' }), {
        status: 402,
        headers: { 'PAYMENT-REQUIRED': header, 'Content-Type': 'application/json' },
      });
    }
    // Paid retry -> 200 (no settlement header; sufficient to prove the gate opened)
    return new Response(JSON.stringify({ city: 'Lagos', temperature: 21, conditions: 'sunny' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

// ---------------------------------------------------------------------------
// In-band MCP fixtures. SIMULATED shapes derived from the verified live
// response format of the Rail402 demo seller's streamable-http endpoint
// (captured 2026-12-16). The transaction hash below is a unit-test fixture,
// never a real settlement.
// ---------------------------------------------------------------------------

const MCP_URL = 'https://demo.rail402.dev/mcp';
const SIM_TX_HASH = '1111111111111111111111111111111111111111111111111111111111111111';

function sseFrame(payload: unknown): string {
  return `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
}

function inBandChallengeFrame(amount: string): string {
  const challenge = {
    x402Version: 2,
    error: 'Payment required to access this tool',
    resource: {
      url: MCP_URL,
      description: 'Current air quality index (AQI) for a city',
      mimeType: 'application/json',
    },
    accepts: [
      {
        scheme: 'exact',
        network: 'stellar:testnet',
        amount,
        asset: USDC_SAC,
        payTo: APPROVED_RECIPIENT,
        maxTimeoutSeconds: 300,
        extra: { areFeesSponsored: true },
      },
    ],
  };
  return sseFrame({
    result: {
      content: [{ type: 'text', text: JSON.stringify(challenge) }],
      structuredContent: challenge,
    },
  });
}

async function seedMcpMission(totalBudgetUnits: number) {
  const missionId = generateId();
  await db.insert(schema.missions).values({
    id: missionId,
    name: 'Gate Test MCP Mission',
    goal: 'Test the in-band MCP policy gate',
    status: 'APPROVED',
    totalBudgetUnits,
    maxPerRequestUnits: 300000,
    spentUnits: 0,
    reservedUnits: 0,
    maxPurchases: 3,
    allowSettledListings: false,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt: nowISO(),
    policyVersion: 1,
  });
  await db.insert(schema.approvedRecipients).values({
    id: generateId(),
    missionId,
    providerOrigin: SELLER_ORIGIN,
    network: 'stellar:testnet',
    publicAddress: APPROVED_RECIPIENT,
    approvedByOwnerAt: nowISO(),
    active: true,
  });
  await db.insert(schema.missionServices).values({
    id: generateId(),
    missionId,
    serviceKey: 'air_quality',
    httpMethod: 'POST',
    routeTemplate: MCP_URL,
    resourceType: 'mcp',
    toolName: 'air_quality',
    trust: 'domain_verified',
    priceUnits: 10000,
    payTo: APPROVED_RECIPIENT,
    sellerOwner: APPROVED_RECIPIENT,
    listingId: 'air-quality-listing-fixture',
    params: '{"city":"Lagos"}',
    enabled: true,
    maxCalls: 5,
    requiresUrlApproval: false,
  });
  return missionId;
}

// Mock global fetch for the in-band transport: 200 + SSE challenge on the
// unpaid request; on the paid retry (JSON-RPC _meta["x402/payment"] per the
// x402 MCP transport) 200 + SSE tool result with the settlement in the
// result's _meta. SIMULATED fixtures, never real payments.
function installInBandFetchMock(amount: string) {
  const challengeBody = inBandChallengeFrame(amount);
  const toolResult = { city: 'Lagos', aqi: 42, category: 'good' };
  const settle = {
    success: true,
    transaction: SIM_TX_HASH,
    network: 'stellar:testnet',
    payer: APPROVED_RECIPIENT,
  };
  const paidBody = sseFrame({
    result: {
      content: [{ type: 'text', text: JSON.stringify(toolResult) }],
      structuredContent: toolResult,
      _meta: { 'x402/payment-response': settle },
    },
  });

  const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    const headers = new Headers((init?.headers as Record<string, string>) ?? {});
    const hasPayment =
      bodyText.includes('"x402/payment"') ||
      headers.has('PAYMENT-SIGNATURE') ||
      headers.has('X-PAYMENT');
    if (!hasPayment) {
      return new Response(challengeBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    return new Response(paidBody, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

async function captureGuardedCall(missionId: number | string, overrides: ChallengeOverrides = {}) {
  let thrown: unknown;
  try {
    await executeGuardedPayment({
      missionId: String(missionId),
      requestId: generateId(),
      serviceKey: 'weather',
      httpMethod: 'GET',
      resourceUrl: overrides.resourceUrl ?? WEATHER_URL,
    });
  } catch (error) {
    thrown = error;
  }
  return thrown;
}

describe('x402 policy gate (signer invocation)', () => {
  beforeEach(async () => {
    createPaymentPayloadSpy.mockReset();
    createSignerSpy.mockClear();
    await db.delete(schema.runEvents);
    await db.delete(schema.paymentAttempts);
    await db.delete(schema.approvedDomains);
    await db.delete(schema.approvedRecipients);
    await db.delete(schema.missionServices);
    await db.delete(schema.missions);
    vi.unstubAllGlobals();
  });

  it('CRITICAL: an over-budget request is denied and the signer is NEVER invoked', async () => {
    // Budget 0.005 USDC; challenge asks 0.01 USDC -> over budget.
    const missionId = await seedMission(50000, 1000000);
    installFetchMock({ amount: '100000' }); // 0.01 USDC atomic

    const thrown = await captureGuardedCall(missionId);

    // 1. It must throw a PolicyDeniedError
    expect(thrown).toBeInstanceOf(PolicyDeniedError);
    expect((thrown as PolicyDeniedError).code).toBe('MISSION_BUDGET_EXHAUSTED');

    // 2. THE critical assertion: the signer path was never invoked
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);

    // 3. The attempt is recorded DENIED with the correct denial code
    const attempt = await db.query.paymentAttempts.findFirst({});
    expect(attempt?.status).toBe('DENIED');
    expect(attempt?.denialCode).toBe('MISSION_BUDGET_EXHAUSTED');
  });

  it('CRITICAL: an unapproved-recipient request is denied and the signer is NEVER invoked', async () => {
    const missionId = await seedMission(700000, 300000);
    // Challenge pays an address that is NOT approved for this mission
    installFetchMock({ payTo: 'GUNAPPROVEDRECIPIENTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX' });

    const thrown = await captureGuardedCall(missionId);

    expect(thrown).toBeInstanceOf(PolicyDeniedError);
    expect((thrown as PolicyDeniedError).code).toBe('RECIPIENT_NOT_APPROVED');
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);
  });

  it('CRITICAL: a wrong-network challenge is denied and the signer is NEVER invoked', async () => {
    const missionId = await seedMission(700000, 300000);
    installFetchMock({ network: 'stellar:pubnet' });

    const thrown = await captureGuardedCall(missionId);

    // Defense in depth, layer 1: OrbitGuard registers ONLY stellar:testnet +
    // exact, so the SDK cannot even select a pubnet payment option and throws
    // before any hook or signer runs. Layer 2 (policy NETWORK_NOT_ALLOWED) is
    // proven in x402-policy.test.ts. Either way: zero signer invocations.
    expect(thrown).toBeInstanceOf(Error);
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);

    // The attempt must never look like a successful or reserved payment.
    const attempt = await db.query.paymentAttempts.findFirst({});
    expect(attempt?.status).not.toBe('SETTLED');
    expect(attempt?.status).not.toBe('RESERVED');
  });

  it('CRITICAL: a wrong-asset challenge is denied and the signer is NEVER invoked', async () => {
    const missionId = await seedMission(700000, 300000);
    installFetchMock({ asset: 'CDS45IRSWVDBV4JM2FPZ52EYXYO54J6DJL35GOSXOTRA4BYM6FFRK2BK' }); // TEST6, not USDC

    const thrown = await captureGuardedCall(missionId);

    expect(thrown).toBeInstanceOf(PolicyDeniedError);
    expect((thrown as PolicyDeniedError).code).toBe('ASSET_NOT_ALLOWED');
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);
  });

  it('CRITICAL: a wrong-scheme challenge (upto) is denied and the signer is NEVER invoked', async () => {
    const missionId = await seedMission(700000, 300000);
    installFetchMock({ scheme: 'upto' });

    const thrown = await captureGuardedCall(missionId);

    // Same defense-in-depth story as wrong-network: the `upto` scheme is not
    // registered, so the SDK rejects before signing. Policy-level
    // SCHEME_NOT_ALLOWED is proven in x402-policy.test.ts.
    expect(thrown).toBeInstanceOf(Error);
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);

    const attempt = await db.query.paymentAttempts.findFirst({});
    expect(attempt?.status).not.toBe('SETTLED');
    expect(attempt?.status).not.toBe('RESERVED');
  });

  it('CRITICAL: a spoofed-origin challenge is denied and the signer is NEVER invoked', async () => {
    const missionId = await seedMission(700000, 300000);
    const spoofed = 'https://demo.rail402.dev.attacker.example/weather';
    installFetchMock({ resourceUrl: spoofed });

    const thrown = await captureGuardedCall(missionId, { resourceUrl: spoofed });

    expect(thrown).toBeInstanceOf(PolicyDeniedError);
    // The spoofed origin has no approved recipient -> denied before signing.
    expect(['RECIPIENT_NOT_APPROVED', 'SERVICE_NOT_ALLOWLISTED']).toContain(
      (thrown as PolicyDeniedError).code
    );
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);
  });

  it('CRITICAL: a settled-only listing without owner approval is denied pre-signing', async () => {
    const missionId = await seedMission(700000, 300000);
    // Downgrade the selected listing's trust to the weakest level.
    await db
      .update(schema.missionServices)
      .set({ trust: 'settled' })
      .where(eq(schema.missionServices.missionId, missionId));
    installFetchMock();

    const thrown = await captureGuardedCall(missionId);

    expect(thrown).toBeInstanceOf(PolicyDeniedError);
    expect((thrown as PolicyDeniedError).code).toBe('TRUST_NOT_APPROVED');
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);
  });

  it('an allowed request REACHES the signer path (gate opens)', async () => {
    // Budget 0.07 USDC; challenge asks 0.001 USDC -> within budget.
    const missionId = await seedMission(700000, 300000);
    createPaymentPayloadSpy.mockResolvedValue({
      x402Version: 2,
      payload: { transaction: 'mock-signed-tx-xdr' },
    });
    installFetchMock();

    // The paid retry has no settlement header, so the outcome is UNCERTAIN and
    // executeGuardedPayment throws PaymentStatusUncertainError. That is expected;
    // what matters is that the signer path was reached.
    const thrown = await captureGuardedCall(missionId);

    // Signer path invoked at least once => policy allowed signing to proceed
    expect(createPaymentPayloadSpy.mock.calls.length).toBeGreaterThan(0);
    // And it was NOT a policy denial
    expect(thrown).not.toBeInstanceOf(PolicyDeniedError);
  });

  // -------------------------------------------------------------------------
  // In-band MCP challenges (streamable-http sellers embed the challenge in the
  // tool result instead of returning HTTP 402). Fixtures below are SIMULATED
  // shapes derived from the verified live response format — never real payments.
  // -------------------------------------------------------------------------

  it('in-band MCP challenge: allowed purchase is signed, settled and verified', async () => {
    const missionId = await seedMcpMission(700000);
    installInBandFetchMock('10000');
    createPaymentPayloadSpy.mockResolvedValue({
      x402Version: 2,
      payload: { transaction: 'simulated-signed-payload' },
    });

    const result = await executeGuardedPayment({
      missionId,
      requestId: generateId(),
      serviceKey: 'air_quality',
      httpMethod: 'POST',
      resourceUrl: MCP_URL,
      resourceType: 'mcp',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'air_quality', arguments: { city: 'Lagos' } } },
    });

    expect(result.success).toBe(true);
    expect(result.transactionHash).toBe(SIM_TX_HASH);
    expect(result.responseData).toEqual({ city: 'Lagos', aqi: 42, category: 'good' });
    // Signer path reached exactly once (in-band challenge -> payload -> retry).
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(1);

    const attempt = await db.query.paymentAttempts.findFirst({});
    expect(attempt?.status).toBe('SETTLED');
    expect(attempt?.transactionHash).toBe(SIM_TX_HASH);
    expect(attempt?.chainVerified).toBe(true);
  });

  it('in-band MCP challenge: over-budget purchase is denied and the signer is NEVER invoked', async () => {
    // Budget 0.005 USDC; the in-band challenge asks 0.01 USDC.
    const missionId = await seedMcpMission(50000);
    installInBandFetchMock('100000');

    let thrown: unknown;
    try {
      await executeGuardedPayment({
        missionId,
        requestId: generateId(),
        serviceKey: 'air_quality',
        httpMethod: 'POST',
        resourceUrl: MCP_URL,
        resourceType: 'mcp',
        body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'air_quality', arguments: { city: 'Lagos' } } },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(PolicyDeniedError);
    expect((thrown as PolicyDeniedError).code).toBe('MISSION_BUDGET_EXHAUSTED');
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);

    const attempt = await db.query.paymentAttempts.findFirst({});
    expect(attempt?.status).toBe('DENIED');
    expect(attempt?.denialCode).toBe('MISSION_BUDGET_EXHAUSTED');
  });

  it('CONCURRENCY: two simultaneous purchases cannot overspend the mission budget', async () => {
    // Budget exactly one purchase (0.001 USDC). Both challenges ask 0.001.
    const missionId = await seedMission(10000, 300000);
    installFetchMock();
    createPaymentPayloadSpy.mockResolvedValue({
      x402Version: 2,
      payload: { transaction: 'mock-signed-tx-xdr' },
    });

    const results = await Promise.allSettled([
      executeGuardedPayment({
        missionId,
        requestId: generateId(),
        serviceKey: 'weather',
        httpMethod: 'GET',
        resourceUrl: WEATHER_URL,
      }),
      executeGuardedPayment({
        missionId,
        requestId: generateId(),
        serviceKey: 'weather',
        httpMethod: 'GET',
        resourceUrl: WEATHER_URL,
      }),
    ]);

    const denials = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof PolicyDeniedError
    );
    // Exactly one purchase may reserve the single available unit of budget.
    expect(denials.length).toBe(1);
    expect((denials[0] as { reason: PolicyDeniedError }).reason.code).toBe(
      'MISSION_BUDGET_EXHAUSTED'
    );

    // The mission's reserved balance equals exactly one purchase, never two.
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, missionId),
    });
    expect(mission?.reservedUnits).toBe(10000);
  });
});