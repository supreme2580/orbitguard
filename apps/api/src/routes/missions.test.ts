import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { config } from '../config';

// The agent is mocked here: route tests verify the lifecycle and the atomic
// run claim, while ai-agent tests cover tool calls and payment outcomes.
const runMission = vi.hoisted(() => vi.fn());
vi.mock('../services/agent', () => ({ executeAiMission: runMission }));

import { missionsRoutes } from './missions';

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
});
