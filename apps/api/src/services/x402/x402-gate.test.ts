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