/**
 * Unit tests for the x402 policy decision logic (evaluatePolicy).
 *
 * These tests exercise the authorization rules directly against an in-memory
 * SQLite database — no SDK, no network, no signer. They prove the policy
 * correctly ALLOWS valid Testnet USDC payments and DENIES every violation,
 * including the critical over-budget case.
 *
 * Fixtures use the REAL Rail402 demo-seller payTo address and the Circle
 * Testnet USDC SAC observed in the live Bazaar catalog on 2026-12-16.
 *
 * The "signer is never invoked on denial" guarantee follows from the SDK
 * control flow: onBeforePaymentCreation returning { abort: true } makes
 * x402Client.createPaymentPayload throw BEFORE it calls the scheme's
 * createPaymentPayload (the signer). See @x402/core client createPaymentPayload.
 * The runtime proof lives in x402-gate.test.ts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { evaluatePolicy } from './index';
import type { PaymentRequirements } from '@x402/fetch';

// Testnet USDC SAC (must match getTestnetUSDCSAC() / config.rail402Asset)
const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
// Real Rail402 demo seller payTo + origin (live Bazaar listing, domain_verified)
const SELLER_ORIGIN = 'https://demo.rail402.dev';
const APPROVED_RECIPIENT = 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP';
const WEATHER_URL = `${SELLER_ORIGIN}/weather`;

// 0.07 USDC = 700000 atomic units; 0.03 USDC = 300000; 0.01 USDC = 100000
const ATOMIC = {
  one: '10000000',
  zeroZeroSeven: '700000',
  zeroZeroThree: '300000',
  zeroZeroOne: '100000',
};

interface ServiceSeed {
  serviceKey?: string;
  httpMethod?: string;
  routeTemplate?: string;
  trust?: 'settled' | 'origin_verified' | 'domain_verified';
  maxCalls?: number;
  requiresUrlApproval?: boolean;
}

interface SeedOptions {
  totalBudgetUnits?: number;
  maxPerRequestUnits?: number;
  maxPurchases?: number;
  status?: string;
  expiresAt?: string;
  allowSettledListings?: boolean;
  recipient?: string | null;
  service?: ServiceSeed | null;
  domain?: string | null;
  settledAttempts?: number;
}

async function seedMission(opts: SeedOptions = {}) {
  const missionId = generateId();
  const totalBudgetUnits = opts.totalBudgetUnits ?? 700000;
  const maxPerRequestUnits = opts.maxPerRequestUnits ?? 300000;
  const status = opts.status ?? 'APPROVED';
  const expiresAt = opts.expiresAt ?? new Date(Date.now() + 30 * 60 * 1000).toISOString();

  await db.insert(schema.missions).values({
    id: missionId,
    name: 'Test Mission',
    goal: 'Test goal for policy evaluation',
    status,
    totalBudgetUnits,
    maxPerRequestUnits,
    spentUnits: 0,
    reservedUnits: 0,
    maxPurchases: opts.maxPurchases ?? 3,
    allowSettledListings: opts.allowSettledListings ?? false,
    expiresAt,
    createdAt: nowISO(),
    policyVersion: 1,
  });

  // recipient: undefined -> default approved; null -> insert none; string -> that address
  const recipientToInsert = opts.recipient === undefined ? APPROVED_RECIPIENT : opts.recipient;
  if (recipientToInsert !== null) {
    await db.insert(schema.approvedRecipients).values({
      id: generateId(),
      missionId,
      providerOrigin: SELLER_ORIGIN,
      network: 'stellar:testnet',
      publicAddress: recipientToInsert,
      approvedByOwnerAt: nowISO(),
      active: true,
    });
  }

  const service: ServiceSeed = opts.service ?? {};
  if (opts.service !== null) {
    await db.insert(schema.missionServices).values({
      id: generateId(),
      missionId,
      serviceKey: service.serviceKey ?? 'weather',
      httpMethod: service.httpMethod ?? 'GET',
      routeTemplate: service.routeTemplate ?? WEATHER_URL,
      resourceType: 'http',
      toolName: null,
      trust: service.trust ?? 'domain_verified',
      priceUnits: 10000,
      payTo: APPROVED_RECIPIENT,
      sellerOwner: APPROVED_RECIPIENT,
      listingId: '96eab768-fe71-47c4-9325-8907a4d6da78',
      params: '{}',
      enabled: true,
      maxCalls: service.maxCalls ?? 5,
      requiresUrlApproval: service.requiresUrlApproval ?? false,
    });
  }

  if (opts.domain) {
    await db.insert(schema.approvedDomains).values({
      id: generateId(),
      missionId,
      hostname: opts.domain,
      approvalType: 'domain',
      approvedAt: nowISO(),
      active: true,
    });
  }

  for (let i = 0; i < (opts.settledAttempts ?? 0); i++) {
    await db.insert(schema.paymentAttempts).values({
      id: generateId(),
      missionId,
      requestId: generateId(),
      providerOrigin: SELLER_ORIGIN,
      serviceKey: 'weather',
      httpMethod: 'GET',
      route: '/weather',
      resourceUrl: WEATHER_URL,
      amountUnits: 10000,
      assetContract: USDC_SAC,
      network: 'stellar:testnet',
      scheme: 'exact',
      payToPublicAddress: APPROVED_RECIPIENT,
      status: 'SETTLED',
      createdAt: nowISO(),
      updatedAt: nowISO(),
    });
  }

  return missionId;
}

function makeRequirements(overrides: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: 'exact',
    network: 'stellar:testnet',
    amount: ATOMIC.zeroZeroOne,
    asset: USDC_SAC,
    payTo: APPROVED_RECIPIENT,
    maxTimeoutSeconds: 300,
    extra: { areFeesSponsored: true },
    ...overrides,
  } as PaymentRequirements;
}

function makeOptions(overrides: Record<string, unknown> = {}) {
  return {
    missionId: '',
    requestId: generateId(),
    serviceKey: 'weather',
    httpMethod: 'GET',
    resourceUrl: WEATHER_URL,
    ...overrides,
  };
}

describe('evaluatePolicy', () => {
  beforeEach(async () => {
    // Tables are recreated empty by the global setup; ensure clean state.
    await db.delete(schema.runEvents);
    await db.delete(schema.paymentAttempts);
    await db.delete(schema.approvedDomains);
    await db.delete(schema.approvedRecipients);
    await db.delete(schema.missionServices);
    await db.delete(schema.missions);
  });

  it('allows a valid Testnet USDC payment within budget', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ amount: ATOMIC.zeroZeroOne }),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(true);
    expect(result.amountUnits).toBe(BigInt(ATOMIC.zeroZeroOne));
  });

  it('denies when mission does not exist', async () => {
    const result = await evaluatePolicy(
      generateId(),
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId: generateId() }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('MISSION_NOT_APPROVED');
  });

  it('denies a non-approved mission (DRAFT)', async () => {
    const missionId = await seedMission({ status: 'DRAFT' });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('MISSION_NOT_APPROVED');
  });

  it('denies an expired mission', async () => {
    const missionId = await seedMission({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('MISSION_EXPIRED');
  });

  it('denies the wrong network', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ network: 'stellar:pubnet' }),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('NETWORK_NOT_ALLOWED');
  });

  it('denies the wrong scheme (upto is not supported in MVP)', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ scheme: 'upto' as unknown as 'exact' }),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('SCHEME_NOT_ALLOWED');
  });

  it('denies the wrong USDC contract', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ asset: 'CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX' }),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('ASSET_NOT_ALLOWED');
  });

  it('denies an unapproved recipient', async () => {
    const missionId = await seedMission({ recipient: null });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('RECIPIENT_NOT_APPROVED');
  });

  it('denies an unapproved provider origin', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: 'https://evil-demo-rail402.dev.test/x' } },
      makeOptions({ missionId, resourceUrl: 'https://evil-demo-rail402.dev.test/x' }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('RECIPIENT_NOT_APPROVED');
  });

  it('denies seller URL prefix spoofing (exact origin required)', async () => {
    const missionId = await seedMission();
    // Starts with the trusted origin text but is a different host.
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: 'https://demo.rail402.dev.attacker.example/weather' } },
      makeOptions({ missionId, resourceUrl: 'https://demo.rail402.dev.attacker.example/weather' }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('RECIPIENT_NOT_APPROVED');
  });

  it('denies a non-HTTPS resource URL', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: 'http://demo.rail402.dev/weather' } },
      makeOptions({ missionId, resourceUrl: 'http://demo.rail402.dev/weather' }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('UNSAFE_URL');
  });

  it('denies an amount above the per-request limit', async () => {
    const missionId = await seedMission({ maxPerRequestUnits: 300000 });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ amount: '5000000' }), // 0.5 USDC > 0.03 cap
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('PER_REQUEST_LIMIT_EXCEEDED');
  });

  it('CRITICAL: denies an amount above the remaining mission budget', async () => {
    // Per-request cap is generous so the per-request check passes; the amount
    // still exceeds the small total budget, isolating the budget rule.
    const missionId = await seedMission({ totalBudgetUnits: 200000, maxPerRequestUnits: 1000000 });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ amount: '500000' }), // 0.05 USDC > 0.02 budget, but < 0.1 per-request cap
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('MISSION_BUDGET_EXHAUSTED');
    // Audit metadata: the denied attempt records the seller's quoted amount
    // and recipient so receipts show what WAS requested. The denial itself is
    // unchanged — it still happens before signing, with no reservation.
    expect(result.amountUnits).toBe(500000n);
    expect(result.payTo).toBe(APPROVED_RECIPIENT);
  });

  it('denies when budget is already fully reserved', async () => {
    const missionId = await seedMission({ totalBudgetUnits: 700000 });
    // Exhaust the budget via spent + reserved
    await db
      .update(schema.missions)
      .set({ spentUnits: 400000, reservedUnits: 300000 })
      .where(eq(schema.missions.id, missionId));
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ amount: ATOMIC.zeroZeroOne }), // 0.01 but only 0 available
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('MISSION_BUDGET_EXHAUSTED');
  });

  it('denies an invalid (non-integer / decimal) amount', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ amount: '0.01' as unknown as string }), // decimal, not atomic
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('INVALID_PAYMENT_CHALLENGE');
  });

  it('denies a negative amount', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ amount: '-100' }),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('INVALID_PAYMENT_CHALLENGE');
  });

  it('denies a duplicate in-flight requestId (payment replay)', async () => {
    const missionId = await seedMission();
    const requestId = generateId();
    await db.insert(schema.paymentAttempts).values({
      id: generateId(),
      missionId,
      requestId,
      providerOrigin: SELLER_ORIGIN,
      serviceKey: 'weather',
      httpMethod: 'GET',
      route: '/weather',
      resourceUrl: WEATHER_URL,
      amountUnits: 10000,
      assetContract: USDC_SAC,
      network: 'stellar:testnet',
      scheme: 'exact',
      payToPublicAddress: APPROVED_RECIPIENT,
      status: 'RESERVED',
      createdAt: nowISO(),
      updatedAt: nowISO(),
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId, requestId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('REQUEST_LIMIT_REACHED');
  });

  it('denies a service/route not in the mission allowlist', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: `${SELLER_ORIGIN}/translate` } },
      makeOptions({ missionId, serviceKey: 'translate', httpMethod: 'POST', resourceUrl: `${SELLER_ORIGIN}/translate` }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('SERVICE_NOT_ALLOWLISTED');
  });

  it('denies a different path under an allowlisted service key', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: `${SELLER_ORIGIN}/weather/forecast/Lagos` } },
      makeOptions({ missionId, resourceUrl: `${SELLER_ORIGIN}/weather/forecast/Lagos` }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('SERVICE_NOT_ALLOWLISTED');
  });

  it('denies a settled-only listing without explicit owner approval', async () => {
    const missionId = await seedMission({
      service: { trust: 'settled' },
      allowSettledListings: false,
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('TRUST_NOT_APPROVED');
  });

  it('allows a settled-only listing when the owner explicitly approved it', async () => {
    const missionId = await seedMission({
      service: { trust: 'settled' },
      allowSettledListings: true,
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(true);
  });

  it('denies when the per-service maxCalls limit is reached', async () => {
    const missionId = await seedMission({
      service: { maxCalls: 1 },
      settledAttempts: 1,
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('REQUEST_LIMIT_REACHED');
  });

  it('denies when the mission purchase cap is reached', async () => {
    const missionId = await seedMission({ maxPurchases: 2, settledAttempts: 2 });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('REQUEST_LIMIT_REACHED');
  });

  it('denies an unapproved destination domain for URL-fetching services (fail closed)', async () => {
    const missionId = await seedMission({
      service: { serviceKey: 'fetcher', httpMethod: 'POST', requiresUrlApproval: true },
      domain: null,
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({
        missionId,
        serviceKey: 'fetcher',
        httpMethod: 'POST',
        destinationUrl: 'https://example.com/article',
      }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('ARTICLE_DOMAIN_NOT_APPROVED');
  });

  it('allows a URL-fetching service with an explicitly approved domain', async () => {
    const missionId = await seedMission({
      service: { serviceKey: 'fetcher', httpMethod: 'POST', requiresUrlApproval: true },
      domain: 'example.com',
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({
        missionId,
        serviceKey: 'fetcher',
        httpMethod: 'POST',
        destinationUrl: 'https://example.com/article',
      }),
      generateId()
    );
    expect(result.allowed).toBe(true);
  });

  it('denies a URL-fetching service with no destination URL', async () => {
    const missionId = await seedMission({
      service: { serviceKey: 'fetcher', httpMethod: 'POST', requiresUrlApproval: true },
      domain: 'example.com',
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({ missionId, serviceKey: 'fetcher', httpMethod: 'POST' }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('UNSAFE_URL');
  });

  it('denies an unsafe (private IP) destination URL', async () => {
    const missionId = await seedMission({
      service: { serviceKey: 'fetcher', httpMethod: 'POST', requiresUrlApproval: true },
      domain: 'localhost',
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: WEATHER_URL } },
      makeOptions({
        missionId,
        serviceKey: 'fetcher',
        httpMethod: 'POST',
        destinationUrl: 'https://localhost/admin',
      }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('UNSAFE_URL');
  });
});