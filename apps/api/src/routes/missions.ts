/**
 * Missions Routes
 *
 * Agentic-only mission lifecycle. The owner approves a mission prompt and a
 * total budget; Nemotron discovers and chooses services at runtime, while
 * OrbitGuard enforces payment policy and records the real outcome.
 */

import type { FastifyInstance } from 'fastify';
import { db, generateId, nowISO, withTransaction } from '../db';
import * as schema from '../db/schema';
import { eq, desc, count } from 'drizzle-orm';
import { config } from '../config';
import { missionCreationLimiter, missionExecutionLimiter } from '../security';
import type { MissionStatus } from '@orbitguard/shared';
import {
  CreateMissionSchema,
  validateBudgetInputs,
  validateMissionExpiry,
  formatUSDC,
} from '@orbitguard/shared';
import {
  createMissionPolicy,
  getMissionBudget,
  tryStartMission,
  pauseMission,
  resumeMission,
  endMission,
} from '../services/policy';
import { executeAiMission } from '../services/agent';
import { checkTestnetSetup } from '../services/stellar';
import { getReportByMission, exportReportToMarkdown, exportReportToJSON } from '../services/reports';

// Backend-owned execution limits. The owner only sets the total budget; these
// values are not exposed to the model or used as user-facing configuration.
const BACKEND_MAX_PURCHASES = 10;

function generateMissionName(goal: string): string {
  const words = goal.trim().split(/\s+/).slice(0, 8);
  return words.join(' ') + (goal.length > 50 ? '...' : '');
}

export async function missionsRoutes(app: FastifyInstance) {
  app.get('/api/missions', async (request) => {
    const query = request.query as { page?: string; pageSize?: string; status?: MissionStatus };
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
    const status = query.status;
    const where = status ? eq(schema.missions.status, status) : undefined;

    const [missions, totalResult] = await Promise.all([
      db.query.missions.findMany({
        where,
        orderBy: [desc(schema.missions.createdAt)],
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }),
      db.select({ count: count() }).from(schema.missions).where(where),
    ]);

    const total = totalResult[0]?.count || 0;
    const items = await Promise.all(
      missions.map(async (m) => {
        const budget = await getMissionBudget(m.id);
        return {
          ...m,
          totalBudgetUsdc: budget?.total ?? formatUSDC(m.totalBudgetUnits),
          spentUsdc: budget?.spent ?? formatUSDC(m.spentUnits),
          reservedUsdc: budget?.reserved ?? formatUSDC(m.reservedUnits),
          availableUsdc: budget?.available ?? formatUSDC(m.totalBudgetUnits - m.spentUnits - m.reservedUnits),
          progress: budget?.progress ?? 0,
        };
      })
    );

    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  });

  app.get('/api/missions/summary', async () => {
    const [activeCount, totalCount] = await Promise.all([
      db.select({ count: count() }).from(schema.missions).where(eq(schema.missions.status, 'RUNNING')),
      db.select({ count: count() }).from(schema.missions),
    ]);
    const wallet = await checkTestnetSetup(config.stellarSecretKey);

    return {
      testnetUsdcBalance: wallet.usdcBalance,
      activeMissions: activeCount[0]?.count || 0,
      totalMissions: totalCount[0]?.count || 0,
    };
  });

  app.post('/api/missions', async (request, reply) => {
    const ip = request.ip || 'unknown';
    const rateLimit = await missionCreationLimiter(ip);
    if (!rateLimit.allowed) {
      return reply.code(429).send({
        error: { code: 'RATE_LIMITED', message: 'Too many mission creation attempts', recoverable: true },
      });
    }

    const parsed = CreateMissionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid mission data',
          recoverable: true,
          details: parsed.error.flatten().fieldErrors,
        },
      });
    }

    const data = parsed.data;
    const budgetValidation = validateBudgetInputs({ totalBudgetUsdc: data.totalBudgetUsdc });
    if (!budgetValidation.valid) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: budgetValidation.errors.join('; '), recoverable: true },
      });
    }

    const expiryValidation = validateMissionExpiry(data.expiryMinutes);
    if (!expiryValidation.valid) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: expiryValidation.error, recoverable: true },
      });
    }

    const missionId = generateId();
    const totalBudgetUnits = data.totalBudgetUsdc;
    const expiresAt = new Date(Date.now() + data.expiryMinutes * 60 * 1000).toISOString();

    await withTransaction(async (tx) => {
      await tx.insert(schema.missions).values({
        id: missionId,
        name: data.name || generateMissionName(data.goal),
        goal: data.goal,
        status: 'DRAFT',
        totalBudgetUnits,
        // Internal policy values. The per-request cap equals the authorized
        // budget (no user-facing cap); settled trust is never accepted.
        maxPerRequestUnits: totalBudgetUnits,
        maxPurchases: BACKEND_MAX_PURCHASES,
        allowSettledListings: false,
        spentUnits: 0,
        reservedUnits: 0,
        expiresAt,
        createdAt: nowISO(),
        policyVersion: 1,
      });
    });

    await db.insert(schema.runEvents).values({
      id: generateId(),
      missionId,
      eventType: 'MISSION_CREATED',
      status: 'SUCCESS',
      message: 'Mission created — no services selected; the agent will discover them at runtime',
      metadata: JSON.stringify({ totalBudgetUsdc: formatUSDC(totalBudgetUnits) }),
      createdAt: nowISO(),
    });

    return reply.code(201).send({ missionId, status: 'DRAFT' });
  });

  app.get('/api/missions/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
      with: {
        services: true,
        approvedRecipients: true,
        paymentAttempts: { orderBy: [desc(schema.paymentAttempts.createdAt)] },
        agentRuns: { orderBy: [desc(schema.agentRuns.startedAt)] },
        events: { orderBy: [desc(schema.runEvents.createdAt)], limit: 100 },
        report: true,
      },
    });

    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }

    const budget = await getMissionBudget(id);
    return {
      ...mission,
      budget,
      paymentAttempts: mission.paymentAttempts.map((p) => ({
        ...p,
        amountUsdc: formatUSDC(p.amountUnits),
      })),
    };
  });

  app.patch('/api/missions/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = CreateMissionSchema.partial().safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid mission data',
          recoverable: true,
          details: parsed.error.flatten().fieldErrors,
        },
      });
    }

    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, id) });
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    if (mission.status !== 'DRAFT') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Only draft missions can be edited', recoverable: false } });
    }

    if (parsed.data.totalBudgetUsdc !== undefined) {
      const validation = validateBudgetInputs({ totalBudgetUsdc: parsed.data.totalBudgetUsdc });
      if (!validation.valid) {
        return reply.code(400).send({
          error: { code: 'VALIDATION_ERROR', message: validation.errors.join('; '), recoverable: true },
        });
      }
    }
    if (parsed.data.expiryMinutes !== undefined) {
      const validation = validateMissionExpiry(parsed.data.expiryMinutes);
      if (!validation.valid) {
        return reply.code(400).send({
          error: { code: 'VALIDATION_ERROR', message: validation.error, recoverable: true },
        });
      }
    }

    const updates: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) updates.name = parsed.data.name;
    if (parsed.data.goal !== undefined) updates.goal = parsed.data.goal;
    if (parsed.data.totalBudgetUsdc !== undefined) {
      updates.totalBudgetUnits = parsed.data.totalBudgetUsdc;
      updates.maxPerRequestUnits = parsed.data.totalBudgetUsdc;
    }
    if (parsed.data.expiryMinutes !== undefined) {
      updates.expiresAt = new Date(Date.now() + parsed.data.expiryMinutes * 60 * 1000).toISOString();
    }

    if (Object.keys(updates).length > 0) {
      await db.update(schema.missions).set(updates).where(eq(schema.missions.id, id));
    }
    return { success: true };
  });

  app.post('/api/missions/:id/approve', async (request, reply) => {
    const { id } = request.params as { id: string };
    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, id) });

    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    if (mission.status !== 'DRAFT') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Mission must be in draft', recoverable: false } });
    }

    // Approval activates the budget/policy only. There is no fixed purchase
    // plan, no domain list, and no per-service ceremony to approve.
    await createMissionPolicy({ missionId: id, services: [] });

    await db.insert(schema.runEvents).values({
      id: generateId(),
      missionId: id,
      eventType: 'MISSION_APPROVED',
      status: 'SUCCESS',
      message: 'Mission approved: total budget and payment policy authorized',
      metadata: JSON.stringify({ totalBudgetUsdc: formatUSDC(mission.totalBudgetUnits) }),
      createdAt: nowISO(),
    });

    return { success: true, status: 'APPROVED' };
  });

  app.post('/api/missions/:id/run', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { userLlmApiKey?: string };

    const ip = request.ip || 'unknown';
    const rateLimit = await missionExecutionLimiter(ip);
    if (!rateLimit.allowed) {
      return reply.code(429).send({
        error: { code: 'RATE_LIMITED', message: 'Too many mission execution attempts', recoverable: true },
      });
    }

    const claim = await tryStartMission(id);
    if (!claim.started) {
      const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, id) });
      if (claim.reason === 'NOT_FOUND') {
        return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
      }
      if (claim.reason === 'NOT_APPROVED') {
        return reply.code(400).send({
          error: { code: 'INVALID_STATE', message: `Mission must be approved to run, current: ${mission?.status ?? 'unknown'}`, recoverable: false },
        });
      }
      const latestRun = await db.query.agentRuns.findFirst({
        where: eq(schema.agentRuns.missionId, id),
        orderBy: [desc(schema.agentRuns.startedAt)],
      });
      return {
        success: true,
        status: mission?.status ?? 'RUNNING',
        reportId: mission?.reportId ?? null,
        paymentAttemptIds: [],
        activityTrace: [],
        runId: latestRun?.id ?? null,
        message: claim.reason === 'ALREADY_RUNNING' ? 'Mission already running' : 'Mission already completed',
      };
    }

    // Always the Nemotron path. If the key/model/provider fails, the error is
    // returned and the mission is marked FAILED — never silently downgraded.
    const result = await executeAiMission(id, body.userLlmApiKey);
    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, id) });

    return {
      success: result.success,
      status: mission?.status ?? 'FAILED',
      reportId: result.reportId ?? null,
      paymentAttemptIds: result.paymentAttemptIds,
      error: result.error ?? null,
      activityTrace: result.activityTrace,
      runId: result.runId,
    };
  });

  app.post('/api/missions/:id/pause', async (request, reply) => {
    const { id } = request.params as { id: string };
    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, id) });
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    if (mission.status !== 'RUNNING' && mission.status !== 'APPROVED') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Only running missions can be paused', recoverable: false } });
    }
    await pauseMission(id);
    return { success: true, status: 'PAUSED' };
  });

  app.post('/api/missions/:id/resume', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      await resumeMission(id);
      return { success: true, status: 'RUNNING' };
    } catch (error) {
      return reply.code(400).send({
        error: {
          code: 'INVALID_STATE',
          message: error instanceof Error ? error.message : 'Cannot resume',
          recoverable: false,
        },
      });
    }
  });

  app.post('/api/missions/:id/end', async (request, reply) => {
    const { id } = request.params as { id: string };
    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, id) });
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    await endMission(id);
    return { success: true, status: 'COMPLETED' };
  });

  app.get('/api/missions/:id/report', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { format } = request.query as { format?: 'markdown' | 'json' };
    const report = await getReportByMission(id);

    if (!report) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Report not found', recoverable: false } });
    }
    if (format === 'markdown') {
      reply.header('Content-Type', 'text/markdown');
      reply.header('Content-Disposition', `attachment; filename="orbitguard-report-${id}.md"`);
      return exportReportToMarkdown(report);
    }
    if (format === 'json') {
      reply.header('Content-Type', 'application/json');
      reply.header('Content-Disposition', `attachment; filename="orbitguard-report-${id}.json"`);
      return exportReportToJSON(report);
    }
    return report;
  });

  app.get('/api/missions/:id/activity', async (request, reply) => {
    const { id } = request.params as { id: string };
    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, id) });
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }

    const events = await db.query.runEvents.findMany({
      where: eq(schema.runEvents.missionId, id),
      orderBy: [desc(schema.runEvents.createdAt)],
      limit: 200,
      with: { paymentAttempt: true, mission: true },
    });

    return {
      items: events.map((e) => ({
        id: e.id,
        type: e.eventType,
        eventType: e.eventType,
        status: e.status,
        message: e.message,
        metadata: e.metadata ? JSON.parse(e.metadata) : null,
        timestamp: e.createdAt,
        createdAt: e.createdAt,
        missionName: e.mission?.name ?? mission.name,
        paymentAmountUsdc: e.paymentAttempt ? formatUSDC(e.paymentAttempt.amountUnits) : null,
        transactionHash: e.paymentAttempt?.transactionHash ?? null,
      })).reverse(),
    };
  });
}
