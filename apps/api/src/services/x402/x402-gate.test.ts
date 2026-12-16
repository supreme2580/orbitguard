/**
 * CRITICAL integration test: the policy gate prevents the signer from being invoked.
 *
 * Uses the REAL x402Client + wrapFetchWithPayment (so the onBeforePaymentCreation
 * hook genuinely runs) but mocks:
 *   - global fetch (returns a valid x402 v2 402 challenge, then a paid response)
 *   - ExactStellarScheme (a spy; its createPaymentPayload IS the signer path)
 *   - createEd25519Signer (dummy signer; no real key material in tests)
 *
 * Proven guarantees:
 *   - Over-budget / disallowed request  -> PolicyDeniedError AND signer spy has
 *     ZERO invocations AND the attempt is recorded DENIED.
 *   - Allowed request -> the signer path (createPaymentPayload) IS reached.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Spy must be created before the hoisted vi.mock factories run.
const { createPaymentPayloadSpy, createSignerSpy } = vi.hoisted(() => ({
  createPaymentPayloadSpy: vi.fn(),
  createSignerSpy: vi.fn(() => ({
    address: 'GTESTSIGNERADDRESSXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
    signAuthEntry: vi.fn(),
  })),
}));

const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const APPROVED_RECIPIENT = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const PROVIDER_ORIGIN = 'https://xlm402.com';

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

// Build a valid x402 v2 PaymentRequired and base64-encode it for the header.
function buildPaymentRequiredHeader(amount: string, payTo: string, resourceUrl: string): string {
  const paymentRequired = {
    x402Version: 2,
    resource: { url: resourceUrl, mimeType: 'application/json' },
    accepts: [
      {
        scheme: 'exact',
        network: 'stellar:testnet',
        amount,
        asset: USDC_SAC,
        payTo,
        maxTimeoutSeconds: 30,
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
    category: 'tech',
    status: 'APPROVED',
    totalBudgetUnits,
    maxPerRequestUnits,
    spentUnits: 0,
    reservedUnits: 0,
    maxArticles: 2,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt: nowISO(),
    policyVersion: 1,
  });
  await db.insert(schema.approvedRecipients).values({
    id: generateId(),
    missionId,
    providerOrigin: PROVIDER_ORIGIN,
    network: 'stellar:testnet',
    publicAddress: APPROVED_RECIPIENT,
    approvedByOwnerAt: nowISO(),
    active: true,
  });
  await db.insert(schema.missionServices).values({
    id: generateId(),
    missionId,
    serviceKey: 'news',
    httpMethod: 'GET',
    routeTemplate: '/testnet/news/:category',
    enabled: true,
    maxCalls: 5,
  });
  return missionId;
}

// Mock global fetch: 402 challenge on the unpaid request, 200 on the paid retry.
function installFetchMock(amount: string, payTo: string, resourceUrl: string) {
  const header = buildPaymentRequiredHeader(amount, payTo, resourceUrl);
  const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const headers = new Headers((init?.headers as Record<string, string>) ?? {});
    const hasPayment =
      headers.has('PAYMENT-SIGNATURE') || headers.has('X-PAYMENT') || headers.has('payment-signature') || headers.has('x-payment');

    if (!hasPayment) {
      // Unpaid request -> 402 with the challenge
      return new Response(JSON.stringify({ x402Version: 2 }), {
        status: 402,
        headers: { 'PAYMENT-REQUIRED': header, 'Content-Type': 'application/json' },
      });
    }
    // Paid retry -> 200 (no settlement header; sufficient to prove the gate opened)
    return new Response(JSON.stringify({ ok: true, articles: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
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
    const amount = '100000'; // 0.01 USDC atomic
    const resourceUrl = `${PROVIDER_ORIGIN}/testnet/news/tech`;
    installFetchMock(amount, APPROVED_RECIPIENT, resourceUrl);

    let thrown: unknown;
    try {
      await executeGuardedPayment({
        missionId,
        requestId: generateId(),
        serviceKey: 'news',
        httpMethod: 'GET',
        route: '/testnet/news/tech?limit=12',
        resourceUrl,
      });
    } catch (error) {
      thrown = error;
    }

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
    const amount = '100000';
    const resourceUrl = `${PROVIDER_ORIGIN}/testnet/news/tech`;
    // Challenge pays an address that is NOT approved for this mission
    installFetchMock(amount, 'GUNAPPROVEDRECIPIENTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', resourceUrl);

    let thrown: unknown;
    try {
      await executeGuardedPayment({
        missionId,
        requestId: generateId(),
        serviceKey: 'news',
        httpMethod: 'GET',
        route: '/testnet/news/tech',
        resourceUrl,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(PolicyDeniedError);
    expect((thrown as PolicyDeniedError).code).toBe('RECIPIENT_NOT_APPROVED');
    expect(createPaymentPayloadSpy).toHaveBeenCalledTimes(0);
  });

  it('an allowed request REACHES the signer path (gate opens)', async () => {
    // Budget 0.07 USDC; challenge asks 0.01 USDC -> within budget.
    const missionId = await seedMission(700000, 300000);
    const amount = '100000';
    const resourceUrl = `${PROVIDER_ORIGIN}/testnet/news/tech`;
    createPaymentPayloadSpy.mockResolvedValue({
      x402Version: 2,
      payload: { transaction: 'mock-signed-tx-xdr' },
    });
    installFetchMock(amount, APPROVED_RECIPIENT, resourceUrl);

    // The paid retry has no settlement header, so the outcome is UNCERTAIN and
    // executeGuardedPayment throws PaymentStatusUncertainError. That is expected;
    // what matters is that the signer path was reached.
    let thrown: unknown;
    try {
      await executeGuardedPayment({
        missionId,
        requestId: generateId(),
        serviceKey: 'news',
        httpMethod: 'GET',
        route: '/testnet/news/tech',
        resourceUrl,
      });
    } catch (error) {
      thrown = error;
    }

    // Signer path invoked at least once => policy allowed signing to proceed
    expect(createPaymentPayloadSpy.mock.calls.length).toBeGreaterThan(0);
    // And it was NOT a policy denial
    expect(thrown).not.toBeInstanceOf(PolicyDeniedError);
  });
});