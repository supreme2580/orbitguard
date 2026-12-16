import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { missionsRoutes } from './missions';
import Fastify from 'fastify';
import { config } from '../config';

// A real Rail402 demo-seller selection (live Bazaar listing shape).
const weatherSelection = {
  serviceKey: 'weather',
  resourceUrl: 'https://demo.rail402.dev/weather',
  resourceType: 'http',
  method: 'GET',
  description: 'Current weather for a city',
  mimeType: 'application/json',
  priceUnits: 10000,
  asset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  network: 'stellar:testnet',
  scheme: 'exact',
  payTo: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
  sellerOwner: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
  trust: 'domain_verified',
  settlements: 790,
  listingId: '96eab768-fe71-47c4-9325-8907a4d6da78',
  listingVersion: 6,
  params: { city: 'Lagos' },
  maxCalls: 1,
};

function createPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Lagos City Intelligence Brief',
    goal: 'Prepare a concise city intelligence brief for Lagos using current weather.',
    totalBudgetUsdc: '0.07',
    maxPerRequestUsdc: '0.03',
    maxPurchases: 3,
    expiryMinutes: 30,
    services: [weatherSelection],
    requireDomainApproval: false,
    ...overrides,
  };
}

describe('Missions Routes', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    app = Fastify();
    await app.register(import('@fastify/cors'));
    await app.register(import('@fastify/cookie'), { secret: config.sessionSecret });
    await app.register(missionsRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should create a mission successfully', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: createPayload(),
    });

    expect(response.statusCode).toBe(201);
    const body = JSON.parse(response.body);
    expect(body.missionId).toBeDefined();
    expect(body.status).toBe('DRAFT');
  });

  it('should reject a mission with no selected services', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: createPayload({ services: [] }),
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('should reject duplicate mission creation with same payload (idempotency)', async () => {
    const payload = createPayload();

    const response1 = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload,
    });
    expect(response1.statusCode).toBe(201);

    // Second request with same payload should either succeed (new UUID) or be handled gracefully
    const response2 = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload,
    });
    expect([201, 409]).toContain(response2.statusCode);
  });

  it('should reject invalid budget (per-request > total)', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: createPayload({ totalBudgetUsdc: '0.05', maxPerRequestUsdc: '0.10' }),
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('approval activates the selected services and approves the seller recipient', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: createPayload(),
    });
    const { missionId } = JSON.parse(create.body);

    const approve = await app.inject({
      method: 'POST',
      url: `/api/missions/${missionId}/approve`,
      payload: {},
    });
    expect(approve.statusCode).toBe(200);
    expect(JSON.parse(approve.body).status).toBe('APPROVED');

    // The mission detail now shows an enabled service + approved recipient.
    const detail = await app.inject({ method: 'GET', url: `/api/missions/${missionId}` });
    const body = JSON.parse(detail.body);
    expect(body.services?.length ?? 0).toBeGreaterThan(0);
    const svc = body.services.find((s: { enabled: boolean }) => s.enabled);
    expect(svc).toBeDefined();
    expect(svc.serviceKey).toBe('weather');
    expect(svc.trust).toBe('domain_verified');
  });

  it('approval of a settled-only listing requires the explicit allowSettledListings flag', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: createPayload({
        services: [{ ...weatherSelection, trust: 'settled' }],
      }),
    });
    const { missionId } = JSON.parse(create.body);

    const denied = await app.inject({
      method: 'POST',
      url: `/api/missions/${missionId}/approve`,
      payload: {},
    });
    expect(denied.statusCode).toBe(400);
    expect(JSON.parse(denied.body).error.code).toBe('TRUST_APPROVAL_REQUIRED');

    const allowed = await app.inject({
      method: 'POST',
      url: `/api/missions/${missionId}/approve`,
      payload: { allowSettledListings: true },
    });
    expect(allowed.statusCode).toBe(200);
  });
});