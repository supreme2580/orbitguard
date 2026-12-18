import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { config } from '../config';

// The agent is mocked here: route tests verify the lifecycle and the atomic
// run claim, while ai-agent tests cover tool calls and payment outcomes.
const runMission = vi.hoisted(() => vi.fn());
vi.mock('../services/agent', () => ({ executeAiMission: runMission }));

import { missionsRoutes } from './missions';
import { db, generateId, nowISO } from '../db';
import * as schema from '../db/schema';

function createPayload(overrides: Record<string, unknown> = {}) {
  return {
    goal: 'Prepare a concise city intelligence brief for Lagos using current weather.',
    totalBudgetUsdc: '0.07',
    expiryMinutes: 30,
    ...overrides,
  };
}

async function createMission(app: FastifyInstance, overrides: Record<string, unknown> = {}) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/missions',
    payload: createPayload(overrides),
  });
  expect(response.statusCode).toBe(201);
  return JSON.parse(response.body).missionId as string;
}

describe('Agentic mission routes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    runMission.mockReset();
    runMission.mockResolvedValue({
      success: true,
      reportId: null,
      paymentAttemptIds: [],
      activityTrace: [],
      runId: 'run-1',
    });

    app = Fastify();
    await app.register(import('@fastify/cors'));
    await app.register(import('@fastify/cookie'), { secret: config.sessionSecret });
    await app.register(import('@fastify/session'), {
      secret: config.sessionSecret,
      saveUninitialized: false,
    });
    await app.register(missionsRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates a mission from a prompt and total budget only', async () => {
    const id = await createMission(app);
    const detail = await app.inject({ method: 'GET', url: `/api/missions/${id}` });
    expect(detail.statusCode).toBe(200);

    const body = JSON.parse(detail.body);
    expect(body.goal).toContain('Lagos');
    expect(body.totalBudgetUnits).toBe(700000);
    expect(body.services).toEqual([]);
    expect(body.approvedRecipients).toEqual([]);
  });

  it('rejects invalid prompt and budget inputs', async () => {
    const shortGoal = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: createPayload({ goal: 'too short' }),
    });
    expect(shortGoal.statusCode).toBe(400);

    const zeroBudget = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: createPayload({ totalBudgetUsdc: '0' }),
    });
    expect(zeroBudget.statusCode).toBe(400);
    expect(JSON.parse(zeroBudget.body).error.code).toBe('VALIDATION_ERROR');
  });

  it('approval authorizes budget and policy without a purchase plan', async () => {
    const id = await createMission(app);
    const approve = await app.inject({
      method: 'POST',
      url: `/api/missions/${id}/approve`,
      payload: {},
    });
    expect(approve.statusCode).toBe(200);
    expect(JSON.parse(approve.body).status).toBe('APPROVED');

    const detail = await app.inject({ method: 'GET', url: `/api/missions/${id}` });
    const body = JSON.parse(detail.body);
    expect(body.status).toBe('APPROVED');
    expect(body.services).toEqual([]);
    expect(body.approvedRecipients).toEqual([]);

    const activity = await app.inject({ method: 'GET', url: `/api/missions/${id}/activity` });
    const events = JSON.parse(activity.body).items;
    expect(events.some((e: any) => e.type === 'MISSION_APPROVED')).toBe(true);
  });

  it('does not run a draft mission', async () => {
    const id = await createMission(app);
    const response = await app.inject({
      method: 'POST',
      url: `/api/missions/${id}/run`,
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error.message).toContain('must be approved');
    expect(runMission).not.toHaveBeenCalled();
  });

  it('claims the run once for repeated/concurrent run requests', async () => {
    const id = await createMission(app);
    await app.inject({ method: 'POST', url: `/api/missions/${id}/approve`, payload: {} });

    const [first, second] = await Promise.all([
      app.inject({ method: 'POST', url: `/api/missions/${id}/run`, payload: {} }),
      app.inject({ method: 'POST', url: `/api/missions/${id}/run`, payload: {} }),
    ]);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(runMission).toHaveBeenCalledTimes(1);
    expect(JSON.parse(second.body).message).toBe('Mission already running');
  });

  it('surfaces provider errors instead of silently falling back', async () => {
    const id = await createMission(app);
    await app.inject({ method: 'POST', url: `/api/missions/${id}/approve`, payload: {} });
    runMission.mockResolvedValueOnce({
      success: false,
      error: 'Nemotron request failed: HTTP 401 invalid key',
      paymentAttemptIds: [],
      activityTrace: [],
      runId: 'run-error',
    });

    const response = await app.inject({
      method: 'POST',
      url: `/api/missions/${id}/run`,
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.success).toBe(false);
    expect(body.error).toContain('HTTP 401');
  });

  it('rejects personal-wallet runs when no wallet is connected to the session', async () => {
    const id = await createMission(app);
    await app.inject({ method: 'POST', url: `/api/missions/${id}/approve`, payload: {} });

    const response = await app.inject({
      method: 'POST',
      url: `/api/missions/${id}/run`,
      payload: { paymentWallet: 'personal' },
    });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error.code).toBe('WALLET_NOT_CONNECTED');
    expect(runMission).not.toHaveBeenCalled();
  });

  it('returns a Markdown report envelope and a raw .md download without JSON parsing', async () => {
    const id = await createMission(app);
    await app.inject({ method: 'POST', url: `/api/missions/${id}/approve`, payload: {} });

    // Seed a report whose body is Markdown text beginning with '#'.
    const reportId = generateId();
    const markdown = '# Lagos Report\n\n## Findings\n\nSunny, 21°C.\n';
    await db.insert(schema.reports).values({
      id: reportId,
      missionId: id,
      title: 'Lagos Report',
      summary: 'test',
      bodyMarkdown: markdown,
      sources: JSON.stringify([]),
      agentMode: 'ai_assisted',
      createdAt: nowISO(),
    });
    await db
      .update(schema.missions)
      .set({ reportId })
      .where(eq(schema.missions.id, id));

    // Default: structured envelope; content stays a plain string.
    const envelopeResponse = await app.inject({ method: 'GET', url: `/api/missions/${id}/report` });
    expect(envelopeResponse.statusCode).toBe(200);
    const envelope = JSON.parse(envelopeResponse.body);
    expect(envelope.format).toBe('markdown');
    expect(envelope.content).toBe(markdown);
    expect(envelope.reportMetadata).toBeDefined();
    expect(() => JSON.parse(envelope.content)).toThrow(); // it is text, not JSON

    // ?format=markdown: raw UTF-8 text download, correct MIME type.
    const mdResponse = await app.inject({
      method: 'GET',
      url: `/api/missions/${id}/report?format=markdown`,
    });
    expect(mdResponse.statusCode).toBe(200);
    expect(mdResponse.headers['content-type']).toContain('text/markdown');
    expect(mdResponse.headers['content-disposition']).toContain('.md');
    expect(mdResponse.body).toBe(markdown);

    // ?format=json: structured JSON export envelope.
    const jsonResponse = await app.inject({
      method: 'GET',
      url: `/api/missions/${id}/report?format=json`,
    });
    expect(jsonResponse.statusCode).toBe(200);
    expect(jsonResponse.headers['content-type']).toContain('application/json');
    const jsonBody = JSON.parse(jsonResponse.body);
    expect(jsonBody.format).toBe('markdown');
    expect(jsonBody.content).toBe(markdown);
  });

  it('exposes actual purchased payloads and plain-language denials on the mission detail', async () => {
    const id = await createMission(app);

    await db.insert(schema.paymentAttempts).values({
      id: generateId(),
      missionId: id,
      requestId: generateId(),
      providerOrigin: 'https://demo.rail402.dev',
      serviceKey: 'weather',
      httpMethod: 'GET',
      route: '/weather?city=Lagos',
      resourceUrl: 'https://demo.rail402.dev/weather?city=Lagos',
      amountUnits: 10000,
      assetContract: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
      network: 'stellar:testnet',
      scheme: 'exact',
      payToPublicAddress: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
      status: 'SETTLED',
      transactionHash: 'a'.repeat(64),
      chainVerified: true,
      responsePayload: JSON.stringify({ location: 'Lagos', temperature: 21, conditions: 'Sunny' }),
      createdAt: nowISO(),
      updatedAt: nowISO(),
    });
    await db.insert(schema.paymentAttempts).values({
      id: generateId(),
      missionId: id,
      requestId: generateId(),
      providerOrigin: 'https://demo.rail402.dev',
      serviceKey: 'air_quality',
      httpMethod: 'GET',
      route: '/air-quality',
      resourceUrl: 'https://demo.rail402.dev/air-quality',
      amountUnits: 10000,
      assetContract: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
      network: 'stellar:testnet',
      scheme: 'exact',
      payToPublicAddress: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
      status: 'DENIED',
      denialCode: 'MISSION_BUDGET_EXHAUSTED',
      createdAt: nowISO(),
      updatedAt: nowISO(),
    });

    const detail = await app.inject({ method: 'GET', url: `/api/missions/${id}` });
    const body = JSON.parse(detail.body);
    const settled = body.paymentAttempts.find((p: any) => p.status === 'SETTLED');
    const denied = body.paymentAttempts.find((p: any) => p.status === 'DENIED');
    expect(settled.responsePayload).toEqual({ location: 'Lagos', temperature: 21, conditions: 'Sunny' });
    expect(denied.responsePayload).toBeNull();
    expect(denied.denialExplanation).toContain('remaining mission budget was insufficient');
  });
});
