/**
 * Missions Routes
 * 
 * Core CRUD and lifecycle for research missions.
 */

import type { FastifyInstance } from 'fastify';
import { db, generateId, nowISO, withTransaction } from '../db';
import * as schema from '../db/schema';
import { eq, desc, and, count } from 'drizzle-orm';
import { config } from '../config';
import { missionCreationLimiter, missionExecutionLimiter } from '../security';
import type { MissionStatus } from '@orbitguard/shared';
import {
  CreateMissionSchema,
  validateBudgetInputs,
  validateMissionExpiry,
  formatUSDC,
} from '@orbitguard/shared';
import { createMissionPolicy, persistMissionServices, approveDomain, rejectDomain, getMissionBudget, startMission, pauseMission, resumeMission, endMission } from '../services/policy';
import { executeMission, executeAiMission, resumeMissionAfterApproval } from '../services/agent';
import { checkTestnetSetup } from '../services/stellar';
import { getReportByMission, exportReportToMarkdown, exportReportToJSON } from '../services/reports';

export async function missionsRoutes(app: FastifyInstance) {
  // List missions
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
        with: {
          services: true,
        },
      }),
      db.select({ count: count() }).from(schema.missions).where(where),
    ]);
    
    const total = totalResult[0]?.count || 0;
    
    // Enrich with budget info
    const enriched = await Promise.all(missions.map(async (m) => {
      const budget = await getMissionBudget(m.id);
      return {
        ...m,
        totalBudgetUsdc: budget?.total || formatUSDC(m.totalBudgetUnits),
        spentUsdc: budget?.spent || formatUSDC(m.spentUnits),
        reservedUsdc: budget?.reserved || formatUSDC(m.reservedUnits),
        availableUsdc: budget?.available || formatUSDC(m.totalBudgetUnits - m.spentUnits - m.reservedUnits),
        progress: budget?.progress || 0,
      };
    }));
    
    return {
      items: enriched,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  });
  
  // Get mission summary for dashboard
  app.get('/api/missions/summary', async () => {
    const [activeCount, totalCount, spendThisWeek] = await Promise.all([
      db.select({ count: count() }).from(schema.missions).where(eq(schema.missions.status, 'RUNNING')),
      db.select({ count: count() }).from(schema.missions),
      // This would need a date filter - simplified for now
      Promise.resolve('0.00'),
    ]);
    
    // Get wallet balance
    const wallet = await checkTestnetSetup(config.stellarSecretKey);
    
    return {
      testnetUsdcBalance: wallet.usdcBalance,
      activeMissions: activeCount[0]?.count || 0,
      totalMissions: totalCount[0]?.count || 0,
      testnetSpendThisWeek: spendThisWeek,
    };
  });
  
  // Create mission
  app.post('/api/missions', async (request, reply) => {
    // Rate limit
    const ip = request.ip || 'unknown';
    const rateLimit = await missionCreationLimiter(ip);
    if (!rateLimit.allowed) {
      return reply.code(429).send({
        error: { code: 'RATE_LIMITED', message: 'Too many mission creation attempts', recoverable: true },
      });
    }
    
    // Validate input
    const parsed = CreateMissionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid mission data', recoverable: true, details: parsed.error.flatten().fieldErrors },
      });
    }
    
    const data = parsed.data;
    
    // Additional validation
    const budgetValidation = validateBudgetInputs({
      totalBudgetUsdc: data.totalBudgetUsdc,
      maxPerRequestUsdc: data.maxPerRequestUsdc,
    });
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
    
    // Create mission
    // CreateMissionSchema already transformed the USDC strings into base units.
    const missionId = generateId();
    const totalBudgetUnits = data.totalBudgetUsdc;
    const maxPerRequestUnits = data.maxPerRequestUsdc;
    const expiresAt = new Date(Date.now() + data.expiryMinutes * 60 * 1000).toISOString();
    
    await withTransaction(async (tx) => {
      await tx.insert(schema.missions).values({
        id: missionId,
        name: data.name,
        goal: data.goal,
        status: 'DRAFT',
        totalBudgetUnits,
        maxPerRequestUnits,
        spentUnits: 0,
        reservedUnits: 0,
        maxPurchases: data.maxPurchases,
        expiresAt,
        createdAt: nowISO(),
        policyVersion: 1,
      });
    });

    // Persist the owner's service selections (disabled until approval).
    await persistMissionServices(missionId, data.services);
    
    // Log event
    await db.insert(schema.runEvents).values({
      id: generateId(),
      missionId,
      eventType: 'MISSION_CREATED',
      status: 'SUCCESS',
      message: `Mission "${data.name}" created`,
      createdAt: nowISO(),
    });
    
    return reply.code(201).send({ missionId, status: 'DRAFT' });
  });
  
  // Get mission details
  app.get('/api/missions/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
      with: {
        services: true,
        approvedRecipients: true,
        approvedDomains: true,
        paymentAttempts: {
          orderBy: [desc(schema.paymentAttempts.createdAt)],
        },
        agentRuns: {
          orderBy: [desc(schema.agentRuns.startedAt)],
        },
        events: {
          orderBy: [desc(schema.runEvents.createdAt)],
          limit: 50,
        },
        report: true,
      },
    });
    
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    
    // Enrich with budget
    const budget = await getMissionBudget(id);
    
    return {
      ...mission,
      budget,
      paymentAttempts: mission.paymentAttempts.map(p => ({
        ...p,
        amountUsdc: formatUSDC(p.amountUnits),
      })),
    };
  });
  
  // Update draft mission
  app.patch('/api/missions/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = CreateMissionSchema.partial().safeParse(request.body);
    
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid mission data', recoverable: true, details: parsed.error.flatten().fieldErrors },
      });
    }
    
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
    });
    
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    
    if (mission.status !== 'DRAFT') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Only draft missions can be edited', recoverable: false } });
    }
    
    // Validate budget if provided
    if (parsed.data.totalBudgetUsdc || parsed.data.maxPerRequestUsdc) {
      const totalBudgetUsdc = parsed.data.totalBudgetUsdc || formatUSDC(mission.totalBudgetUnits);
      const maxPerRequestUsdc = parsed.data.maxPerRequestUsdc || formatUSDC(mission.maxPerRequestUnits);
      
      const budgetValidation = validateBudgetInputs({ totalBudgetUsdc, maxPerRequestUsdc });
      if (!budgetValidation.valid) {
        return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: budgetValidation.errors.join('; '), recoverable: true } });
      }
    }
    
    // Update
    const updates: Record<string, unknown> = {};
    if (parsed.data.name) updates.name = parsed.data.name;
    if (parsed.data.goal) updates.goal = parsed.data.goal;
    // CreateMissionSchema.partial() already transforms provided USDC strings to base units
    if (parsed.data.totalBudgetUsdc !== undefined) updates.totalBudgetUnits = parsed.data.totalBudgetUsdc;
    if (parsed.data.maxPerRequestUsdc !== undefined) updates.maxPerRequestUnits = parsed.data.maxPerRequestUsdc;
    if (parsed.data.maxPurchases !== undefined) updates.maxPurchases = parsed.data.maxPurchases;
    if (parsed.data.expiryMinutes) updates.expiresAt = new Date(Date.now() + parsed.data.expiryMinutes * 60 * 1000).toISOString();
    
    if (Object.keys(updates).length > 0) {
      await db.update(schema.missions)
        .set(updates)
        .where(eq(schema.missions.id, id));
    }
    
    return { success: true };
  });
  
  // Approve mission - activates the owner's persisted service selections,
  // approves each selected seller, and enables spending.
  app.post('/api/missions/:id/approve', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { allowSettledListings?: boolean };
    
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
      with: { services: true },
    });
    
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    
    if (mission.status !== 'DRAFT' && mission.status !== 'AWAITING_APPROVAL') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Mission must be in draft or awaiting approval', recoverable: false } });
    }
    
    const selectedServices = mission.services;
    if (selectedServices.length === 0) {
      return reply.code(400).send({
        error: { code: 'NO_SERVICES', message: 'Mission has no selected services to approve', recoverable: false },
      });
    }
    
    // Settled-only listings (weakest trust) require explicit owner approval.
    const settledOnly = selectedServices.filter((s) => s.trust === 'settled');
    const allowSettled = body.allowSettledListings === true;
    if (settledOnly.length > 0 && !allowSettled) {
      return reply.code(400).send({
        error: {
          code: 'TRUST_APPROVAL_REQUIRED',
          message: `${settledOnly.length} selected listing(s) have only "settled" trust. Re-approve with allowSettledListings=true to accept them.`,
          recoverable: false,
        },
      });
    }
    
    // Activate policy: enable selections + approve sellers + status APPROVED
    await createMissionPolicy({
      missionId: id,
      allowSettledListings: allowSettled,
      services: selectedServices.map((s) => ({
        serviceKey: s.serviceKey,
        resourceUrl: s.routeTemplate,
        payTo: s.payTo,
      })),
    });
    
    // Log event
    await db.insert(schema.runEvents).values({
      id: generateId(),
      missionId: id,
      eventType: 'MISSION_APPROVED',
      status: 'SUCCESS',
      message: `Mission approved by owner with ${selectedServices.length} service(s)`,
      metadata: JSON.stringify({
        services: selectedServices.map((s) => ({
          serviceKey: s.serviceKey,
          resourceUrl: s.routeTemplate,
          trust: s.trust,
          priceUnits: s.priceUnits,
          payTo: s.payTo,
        })),
        allowSettledListings: allowSettled,
      }),
      createdAt: nowISO(),
    });
    
    return { success: true, status: 'APPROVED' };
  });
  
  // Start mission execution
  app.post('/api/missions/:id/run', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { agentMode?: 'extractive' | 'ai_assisted'; userLlmApiKey?: string };
    
    // Rate limit
    const ip = request.ip || 'unknown';
    const rateLimit = await missionExecutionLimiter(ip);
    if (!rateLimit.allowed) {
      return reply.code(429).send({
        error: { code: 'RATE_LIMITED', message: 'Too many mission execution attempts', recoverable: true },
      });
    }
    
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
    });
    
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    
    if (mission.status !== 'APPROVED' && mission.status !== 'AWAITING_SOURCE_APPROVAL') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: `Mission must be approved to run, current: ${mission.status}`, recoverable: false } });
    }
    
    // Check if resuming from source approval
    if (mission.status === 'AWAITING_SOURCE_APPROVAL') {
      const run = await db.query.agentRuns.findFirst({
        where: and(
          eq(schema.agentRuns.missionId, id),
          eq(schema.agentRuns.status, 'RUNNING')
        ),
        orderBy: [desc(schema.agentRuns.startedAt)],
      });
      
      if (run) {
        const result = await resumeMissionAfterApproval(id, run.id);
        return { success: result.success, reportId: result.reportId, paymentAttemptIds: result.paymentAttemptIds, error: result.error };
      }
    }
    
    // Start fresh execution
    await startMission(id);
    
    const agentMode = body.agentMode ?? 'extractive';
    const userLlmApiKey = body.userLlmApiKey;
    
    let result;
    if (agentMode === 'ai_assisted') {
      result = await executeAiMission(id, userLlmApiKey);
    } else {
      result = await executeMission(id);
    }
    
    return { 
      success: result.success, 
      reportId: result.reportId, 
      paymentAttemptIds: result.paymentAttemptIds, 
      error: result.error,
      activityTrace: result.activityTrace,
    };
  });
  
  // Pause mission
  app.post('/api/missions/:id/pause', async (request, reply) => {
    const { id } = request.params as { id: string };
    
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
    });
    
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    
    if (mission.status !== 'RUNNING' && mission.status !== 'APPROVED') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Only running missions can be paused', recoverable: false } });
    }
    
    await pauseMission(id);
    
    return { success: true, status: 'PAUSED' };
  });
  
  // Resume mission
  app.post('/api/missions/:id/resume', async (request, reply) => {
    const { id } = request.params as { id: string };
    
    try {
      await resumeMission(id);
      return { success: true, status: 'RUNNING' };
    } catch (error) {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: error instanceof Error ? error.message : 'Cannot resume', recoverable: false } });
    }
  });
  
  // End mission
  app.post('/api/missions/:id/end', async (request, reply) => {
    const { id } = request.params as { id: string };
    
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
    });
    
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    
    await endMission(id);
    
    return { success: true, status: 'COMPLETED' };
  });
  
  // Approve article sources
  app.post('/api/missions/:id/approve-sources', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { approvals } = request.body as { approvals: Array<{ url: string; approved: boolean }> };
    
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, id),
    });
    
    if (!mission) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Mission not found', recoverable: false } });
    }
    
    if (mission.status !== 'AWAITING_SOURCE_APPROVAL') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Mission not awaiting source approval', recoverable: false } });
    }
    
    // Process approvals: domain approvals only. Payment recipients are
    // approved exclusively through the mission approval flow.
    for (const approval of approvals) {
      try {
        const url = new URL(approval.url);
        const hostname = url.hostname.toLowerCase();

        if (approval.approved) {
          await approveDomain({ missionId: id, hostname, approvalType: 'domain' });
        } else {
          await rejectDomain(id, hostname);
        }
      } catch {
        // Invalid URL: ignore this entry
      }
    }

    if (mission.status === 'AWAITING_SOURCE_APPROVAL') {
      await db
        .update(schema.missions)
        .set({ status: 'APPROVED' })
        .where(eq(schema.missions.id, id));
    }
    
    return { success: true };
  });
  
  // Get mission report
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
}
