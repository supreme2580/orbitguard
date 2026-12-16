/**
 * Unit tests for the x402 policy decision logic (evaluatePolicy).
 *
 * These tests exercise the authorization rules directly against an in-memory
 * SQLite database — no SDK, no network, no signer. They prove the policy
 * correctly ALLOWS valid Testnet USDC payments and DENIES every violation,
 * including the critical over-budget case.
 *
 * The "signer is never invoked on denial" guarantee follows from the SDK
 * control flow: onBeforePaymentCreation returning { abort: true } makes
 * x402Client.createPaymentPayload throw BEFORE it calls the scheme's
 * createPaymentPayload (the signer). See @x402/core client createPaymentPayload.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { evaluatePolicy } from './index';
import type { PaymentRequirements } from '@x402/fetch';

// Testnet USDC SAC (must match getTestnetUSDCSAC())
const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const APPROVED_RECIPIENT = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const PROVIDER_ORIGIN = 'https://xlm402.com';

// 0.07 USDC = 700000 atomic units; 0.03 USDC = 300000; 0.01 USDC = 100000
const ATOMIC = {
  one: '10000000',
  zeroZeroSeven: '700000',
  zeroZeroThree: '300000',
  zeroZeroOne: '100000',
};

interface SeedOptions {
  totalBudgetUnits?: number;
  maxPerRequestUnits?: number;
  status?: string;
  expiresAt?: string;
  recipient?: string | null;
  service?: { serviceKey: string; httpMethod: string } | null;
  domain?: string | null;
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
    category: 'tech',
    status,
    totalBudgetUnits,
    maxPerRequestUnits,
    spentUnits: 0,
    reservedUnits: 0,
    maxArticles: 2,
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
      providerOrigin: PROVIDER_ORIGIN,
      network: 'stellar:testnet',
      publicAddress: recipientToInsert,
      approvedByOwnerAt: nowISO(),
      active: true,
    });
  }

  const service = opts.service === undefined ? { serviceKey: 'news', httpMethod: 'GET' } : opts.service;
  if (service !== null) {
    await db.insert(schema.missionServices).values({
      id: generateId(),
      missionId,
      serviceKey: service.serviceKey,
      httpMethod: service.httpMethod,
      routeTemplate: '/testnet/x',
      enabled: true,
      maxCalls: 5,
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

  return missionId;
}

function makeRequirements(overrides: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: 'exact',
    network: 'stellar:testnet',
    amount: ATOMIC.zeroZeroOne,
    asset: USDC_SAC,
    payTo: APPROVED_RECIPIENT,
    maxTimeoutSeconds: 30,
    extra: { areFeesSponsored: true },
    ...overrides,
  } as PaymentRequirements;
}

function makeOptions(overrides: Record<string, unknown> = {}) {
  return {
    missionId: '',
    requestId: generateId(),
    serviceKey: 'news',
    httpMethod: 'GET',
    route: '/testnet/news/tech?limit=12',
    resourceUrl: `${PROVIDER_ORIGIN}/testnet/news/tech`,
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
      { resource: { url: `${PROVIDER_ORIGIN}/testnet/news/tech` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('NETWORK_NOT_ALLOWED');
  });

  it('denies the wrong scheme', async () => {
    const missionId = await seedMission();
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ scheme: 'somethingelse' }),
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: 'https://evil-xlm402.com.test/x' } },
      makeOptions({ missionId, resourceUrl: 'https://evil-xlm402.com.test/x' }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('SERVICE_NOT_ALLOWLISTED');
  });

  it('denies provider URL prefix spoofing (exact origin required)', async () => {
    const missionId = await seedMission();
    // Starts with the trusted origin text but is a different host.
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: 'https://xlm402.com.attacker.example/x' } },
      makeOptions({ missionId, resourceUrl: 'https://xlm402.com.attacker.example/x' }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('SERVICE_NOT_ALLOWLISTED');
  });

  it('denies an amount above the per-request limit', async () => {
    const missionId = await seedMission({ maxPerRequestUnits: 300000 });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements({ amount: '5000000' }), // 0.5 USDC > 0.03 cap
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('MISSION_BUDGET_EXHAUSTED');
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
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
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
      makeOptions({ missionId }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('INVALID_PAYMENT_CHALLENGE');
  });

  it('denies an unapproved scrape domain (fail closed)', async () => {
    const missionId = await seedMission({ service: { serviceKey: 'scrape', httpMethod: 'POST' }, domain: null });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: `${PROVIDER_ORIGIN}/testnet/scrape/extract` } },
      makeOptions({
        missionId,
        serviceKey: 'scrape',
        httpMethod: 'POST',
        route: '/testnet/scrape/extract',
        resourceUrl: 'https://example.com/article',
      }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('ARTICLE_DOMAIN_NOT_APPROVED');
  });

  it('allows a scrape with an explicitly approved domain', async () => {
    const missionId = await seedMission({
      service: { serviceKey: 'scrape', httpMethod: 'POST' },
      domain: 'example.com',
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: `${PROVIDER_ORIGIN}/testnet/scrape/extract` } },
      makeOptions({
        missionId,
        serviceKey: 'scrape',
        httpMethod: 'POST',
        route: '/testnet/scrape/extract',
        resourceUrl: 'https://example.com/article',
      }),
      generateId()
    );
    expect(result.allowed).toBe(true);
  });

  it('denies an unsafe (private IP) scrape URL', async () => {
    const missionId = await seedMission({
      service: { serviceKey: 'scrape', httpMethod: 'POST' },
      domain: 'localhost',
    });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: `${PROVIDER_ORIGIN}/testnet/scrape/extract` } },
      makeOptions({
        missionId,
        serviceKey: 'scrape',
        httpMethod: 'POST',
        route: '/testnet/scrape/extract',
        resourceUrl: 'https://localhost/admin',
      }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('UNSAFE_URL');
  });

  it('denies a service/route not in the mission allowlist', async () => {
    const missionId = await seedMission({ service: { serviceKey: 'news', httpMethod: 'GET' } });
    const result = await evaluatePolicy(
      missionId,
      makeRequirements(),
      { resource: { url: `${PROVIDER_ORIGIN}/x` } },
      makeOptions({ missionId, serviceKey: 'scrape', httpMethod: 'POST' }),
      generateId()
    );
    expect(result.allowed).toBe(false);
    expect(result.denialCode).toBe('SERVICE_NOT_ALLOWLISTED');
  });
});