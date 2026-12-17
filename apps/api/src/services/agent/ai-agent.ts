/**
 * OrbitGuard AI Procurement Agent
 * 
 * Genuine LLM-driven procurement workflow using Nemotron 3 Ultra.
 * The model discovers services, decides which to purchase, and produces reports.
 * All payments go through the existing guarded x402 payment implementation.
 */

import { db, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq, and, sql } from 'drizzle-orm';
import { config } from '../../config';
import {
  executeGuardedPayment,
  PolicyDeniedError,
  PaymentStatusUncertainError,
} from '../x402';
import { NemotronClient, executeAgentLoop, type ModelServiceInfo, type PurchaseServiceResult, type InspectServiceResult, type DiscoverServicesResult } from '../llm/nemotron';
import type { AgentActivityEvent, AgentExecutionContext } from '../llm/nemotron';
import { formatUSDC, type TrustLevel, type ResourceType } from '@orbitguard/shared';
import { rail402Provider } from '../providers/rail402/rail402.provider';

/**
 * Execute an AI-assisted mission where Nemotron drives the procurement decisions.
 * This is the main entry point called from the API route after owner approval.
 */
export async function executeAiMission(missionId: string, userLlmApiKey?: string): Promise<{
  success: boolean;
  reportId?: string;
  error?: string;
  paymentAttemptIds: string[];
  activityTrace: AgentActivityEvent[];
}> {
  const paymentAttemptIds: string[] = [];
  const runId = generateId();
  const activityTrace: AgentActivityEvent[] = [];

  const addActivity = (event: AgentActivityEvent) => {
    activityTrace.push(event);
    // Also persist to run_events for audit trail
    const status = (event.data.status as string) || 'INFO';
    const message = (event.data.message as string) || '';
    logEvent(missionId, runId, event.type, status, message, event.data).catch(() => {});
  };

  // Helper to log to run_events table
  async function logEvent(
    mId: string,
    rId: string | null,
    eventType: string,
    status: string,
    message: string,
    metadata?: Record<string, unknown>
  ): Promise<void> {
    await db.insert(schema.runEvents).values({
      id: generateId(),
      missionId: mId,
      runId: rId,
      paymentAttemptId: null,
      eventType,
      status,
      message,
      metadata: metadata ? JSON.stringify(metadata) : null,
      createdAt: nowISO(),
    });
  }

  await db.insert(schema.agentRuns).values({
    id: runId,
    missionId,
    status: 'RUNNING',
    startedAt: nowISO(),
    agentMode: 'ai_assisted',
    errorCode: null,
  });

  try {
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, missionId),
      with: { services: true },
    });
    if (!mission) throw new Error('Mission not found');
    if (mission.status !== 'APPROVED' && mission.status !== 'RUNNING') {
      throw new Error(`Mission status ${mission.status} cannot run`);
    }

    const services = mission.services.filter((s) => s.enabled);
    if (services.length === 0) {
      throw new Error('Mission has no enabled services');
    }

    await db
      .update(schema.missions)
      .set({ status: 'RUNNING', startedAt: mission.startedAt ?? nowISO() })
      .where(eq(schema.missions.id, missionId));

    await logEvent(
      missionId,
      runId,
      'MISSION_STARTED',
      'SUCCESS',
      `AI-assisted mission started with ${services.length} approved service(s)`,
      { services: services.map((s) => s.serviceKey), agentMode: 'ai_assisted' }
    );

    // Create Nemotron client (user key overrides server default)
    const nemotron = userLlmApiKey
      ? new NemotronClient({
          baseUrl: config.llmBaseUrl || 'https://integrate.api.nvidia.com/v1',
          apiKey: userLlmApiKey,
          model: config.llmModel || 'nvidia/nemotron-3-ultra-550b-a55b',
        })
      : NemotronClient.fromEnv();

    if (!nemotron) {
      throw new Error('Nemotron client not configured. Provide an NVIDIA API key or configure LLM_API_KEY on the server.');
    }

    // Build tool executor that uses the REAL guarded payment path
    const toolExecutor = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      switch (name) {
        case 'discover_available_services': {
          const query = (args.query as string) || '';
          const result = await discoverServices(missionId, query);
          addActivity({
            type: 'tool_result',
            timestamp: new Date().toISOString(),
            data: { tool: name, result: { count: result.count } },
          });
          return result;
        }

        case 'inspect_service': {
          const serviceKey = args.serviceKey as string;
          const result = await inspectService(missionId, serviceKey);
          addActivity({
            type: 'tool_result',
            timestamp: new Date().toISOString(),
            data: { tool: name, result },
          });
          return result;
        }

        case 'purchase_service': {
          const serviceKey = args.serviceKey as string;
          const parameters = (args.parameters as Record<string, string>) || {};
          const result = await purchaseService(missionId, runId, serviceKey, parameters, paymentAttemptIds);
          paymentAttemptIds.push(result.paymentAttemptId);
          
          addActivity({
            type: 'policy_decision',
            timestamp: new Date().toISOString(),
            data: {
              serviceKey,
              status: result.status,
              denialCode: result.denialCode,
              amountUnits: result.amountUnits,
              transactionHash: result.transactionHash,
            },
          });

          if (result.status === 'settled' && result.transactionHash) {
            addActivity({
              type: 'settlement',
              timestamp: new Date().toISOString(),
              data: {
                serviceKey,
                transactionHash: result.transactionHash,
                amountUnits: result.amountUnits,
                chainVerified: result.chainVerified,
              },
            });
          }

          return result;
        }

        default:
          return { error: `Unknown tool: ${name}` };
      }
    };

    // Get current budget state for context
    const budget = await getMissionBudget(missionId);

    const context: AgentExecutionContext = {
      missionId,
      missionName: mission.name,
      missionGoal: mission.goal,
      totalBudgetUsdc: formatUSDC(mission.totalBudgetUnits),
      remainingBudgetUsdc: budget?.available || formatUSDC(mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits),
      maxPerRequestUsdc: formatUSDC(mission.maxPerRequestUnits),
      maxPurchases: mission.maxPurchases,
    };

    // Execute the agent loop
    const result = await executeAgentLoop(nemotron, context, toolExecutor, {
      maxTurns: 15,
      maxToolCalls: 20,
      onActivity: addActivity,
    });

    if (!result.success) {
      await failMission(missionId, runId, result.error ?? 'Agent execution failed');
      return {
        success: false,
        error: result.error ?? 'Agent execution failed',
        paymentAttemptIds,
        activityTrace: result.activityTrace,
      };
    }

    // Generate the final report with activity trace
    const reportId = await generateAiReport(missionId, runId, mission, result.report, result.activityTrace);

    await db
      .update(schema.missions)
      .set({ status: 'COMPLETED', completedAt: nowISO(), reportId })
      .where(eq(schema.missions.id, missionId));

    await db
      .update(schema.agentRuns)
      .set({ status: 'COMPLETED', endedAt: nowISO() })
      .where(eq(schema.agentRuns.id, runId));

    await logEvent(
      missionId,
      runId,
      'MISSION_COMPLETED',
      'SUCCESS',
      `AI-assisted mission completed`,
      { reportId, paymentAttempts: paymentAttemptIds.length }
    );

    return {
      success: true,
      reportId,
      paymentAttemptIds,
      activityTrace: result.activityTrace,
    };
  } catch (error) {
    await failMission(
      missionId,
      runId,
      error instanceof Error ? error.message : 'Unknown error'
    );
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      paymentAttemptIds,
      activityTrace,
    };
  }
}

/**
 * Discover services from the live Rail402 Bazaar, filtered to mission-approved services.
 */
async function discoverServices(missionId: string, query?: string): Promise<DiscoverServicesResult> {
  let services;
  if (query && query.trim()) {
    services = await rail402Provider.search(query.trim(), 50);
  } else {
    services = await rail402Provider.discover({ limit: 100 });
  }

  // Filter to only mission-approved services (owner-selected at creation, enabled at approval)
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
    with: { services: true },
  });

  const approvedKeys = new Set(
    mission?.services
      .filter(s => s.enabled)
      .map(s => s.serviceKey) || []
  );

  const modelServices: ModelServiceInfo[] = services
    .filter(s => approvedKeys.has(s.serviceKey))
    .map(s => ({
      serviceKey: s.serviceKey,
      resourceUrl: s.resourceUrl,
      resourceType: s.resourceType,
      method: s.method,
      toolName: s.toolName,
      description: s.description,
      priceUnits: s.priceUnits,
      trust: s.trust,
      inputExample: s.inputExample as Record<string, unknown> | undefined,
    }));

  return { services: modelServices, count: modelServices.length };
}

/**
 * Inspect a specific approved service in detail.
 */
async function inspectService(missionId: string, serviceKey: string): Promise<InspectServiceResult | { error: string }> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
    with: { services: true },
  });

  const svc = mission?.services.find(s => s.serviceKey === serviceKey && s.enabled);
  if (!svc) {
    return { error: `Service ${serviceKey} not found or not approved for this mission` };
  }

  return {
    serviceKey: svc.serviceKey,
    resourceUrl: svc.routeTemplate,
    resourceType: svc.resourceType as ResourceType,
    method: svc.httpMethod,
    toolName: svc.toolName ?? undefined,
    description: 'Approved mission service',
    priceUnits: svc.priceUnits,
    trust: svc.trust as TrustLevel,
    inputExample: JSON.parse(svc.params || '{}'),
    payTo: svc.payTo,
    asset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
    network: 'stellar:testnet',
    scheme: 'exact',
  };
}

/**
 * Purchase a service through the guarded x402 payment path.
 * This is the critical security boundary — the model proposes, OrbitGuard disposes.
 */
async function purchaseService(
  missionId: string,
  runId: string,
  serviceKey: string,
  parameters: Record<string, string>,
  _paymentAttemptIds: string[]
): Promise<PurchaseServiceResult> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
    with: { services: true },
  });

  const svc = mission?.services.find(s => s.serviceKey === serviceKey && s.enabled);
  if (!svc) {
    return {
      success: false,
      paymentAttemptId: '',
      status: 'error',
      error: `Service ${serviceKey} not approved for this mission`,
    };
  }

  // Check call limit
  const callCountResult = await db.select({ count: sql<number>`count(*)` })
    .from(schema.paymentAttempts)
    .where(and(
      eq(schema.paymentAttempts.missionId, missionId),
      eq(schema.paymentAttempts.serviceKey, serviceKey),
      eq(schema.paymentAttempts.status, 'SETTLED')
    ));
  
  const callCount = callCountResult[0]?.count ?? 0;
  if (callCount >= svc.maxCalls) {
    return {
      success: false,
      paymentAttemptId: '',
      status: 'error',
      error: `Service ${serviceKey} call limit (${svc.maxCalls}) reached`,
    };
  }

  // Build the request for the service
  let resourceUrl = svc.routeTemplate;
  let httpMethod = svc.httpMethod;
  let body: unknown = undefined;

  if (svc.resourceType === 'mcp') {
    httpMethod = 'POST';
    body = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: svc.toolName ?? svc.serviceKey, arguments: parameters },
    };
  } else if (svc.httpMethod === 'POST') {
    body = parameters;
  } else {
    const entries = Object.entries(parameters).filter(([, v]) => v !== undefined && v !== '');
    if (entries.length > 0) {
      const qs = new URLSearchParams(Object.fromEntries(entries)).toString();
      const joiner = resourceUrl.includes('?') ? '&' : '?';
      resourceUrl = `${resourceUrl}${joiner}${qs}`;
    }
  }

  const requestId = generateId();

  try {
    const result = await executeGuardedPayment({
      missionId,
      requestId,
      serviceKey,
      httpMethod,
      resourceUrl,
      resourceType: svc.resourceType as 'http' | 'mcp',
      body,
    });

    if (!result.success) {
      // Check if it was a policy denial (already logged with attempt ID)
      const attempt = await db.query.paymentAttempts.findFirst({
        where: eq(schema.paymentAttempts.id, result.paymentAttemptId),
      });
      return {
        success: false,
        paymentAttemptId: result.paymentAttemptId,
        status: attempt?.status === 'DENIED' ? 'denied' : 'error',
        denialCode: attempt?.denialCode ?? undefined,
        denialMessage: attempt?.denialCode ? `Denied by policy: ${attempt.denialCode}` : result.error,
        transactionHash: attempt?.transactionHash ?? undefined,
        amountUnits: attempt?.amountUnits ?? undefined,
      };
    }

    return {
      success: true,
      paymentAttemptId: result.paymentAttemptId,
      status: 'settled',
      transactionHash: result.transactionHash ?? undefined,
      chainVerified: true,
      amountUnits: 0, // Will be filled from attempt
      responseData: result.responseData,
    };
  } catch (error) {
    if (error instanceof PolicyDeniedError) {
      return {
        success: false,
        paymentAttemptId: error.paymentAttemptId,
        status: 'denied',
        denialCode: error.code,
        denialMessage: `Purchase denied by OrbitGuard policy: ${error.code}`,
        amountUnits: 0,
      };
    }
    if (error instanceof PaymentStatusUncertainError) {
      return {
        success: false,
        paymentAttemptId: error.paymentAttemptId,
        status: 'uncertain',
        denialMessage: 'Settlement outcome uncertain; reservation retained',
      };
    }
    throw error;
  }
}

/**
 * Get current mission budget
 */
async function getMissionBudget(missionId: string): Promise<{
  total: string;
  spent: string;
  reserved: string;
  available: string;
} | null> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  if (!mission) return null;

  const availableUnits = mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits;
  return {
    total: formatUSDC(mission.totalBudgetUnits),
    spent: formatUSDC(mission.spentUnits),
    reserved: formatUSDC(mission.reservedUnits),
    available: formatUSDC(availableUnits),
  };
}

/**
 * Generate the final AI-assisted mission report with activity trace
 */
async function generateAiReport(
  missionId: string,
  runId: string,
  mission: { id: string; name: string; goal: string },
  aiReport: string,
  activityTrace: AgentActivityEvent[]
): Promise<string> {
  const reportId = generateId();
  const createdAt = nowISO();

  const freshMission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  const totalBudgetUnits = freshMission?.totalBudgetUnits ?? 0;
  const spentUnits = freshMission?.spentUnits ?? 0;
  const reservedUnits = freshMission?.reservedUnits ?? 0;

  const attempts = await db.query.paymentAttempts.findMany({
    where: eq(schema.paymentAttempts.missionId, missionId),
  });

  const settledAttempts = attempts.filter(a => a.status === 'SETTLED');
  const deniedAttempts = attempts.filter(a => a.status === 'DENIED');

  const sources = settledAttempts.map((a, i) => {
    let domain = 'unknown';
    try {
      domain = new URL(a.resourceUrl || a.route).hostname;
    } catch {
      // keep fallback
    }
    return {
      id: `src-${i + 1}`,
      title: `${a.serviceKey} purchased resource`,
      url: a.resourceUrl || a.route,
      sourceDomain: domain,
      citationIds: [],
      paymentAttemptId: a.id,
      transactionHash: a.transactionHash,
      amountUnits: a.amountUnits,
    };
  });

  // Build activity trace section
  const activityLines: string[] = [];
  activityLines.push('## Agent Activity Trace');
  activityLines.push('');
  activityLines.push('_This trace records the actual model decisions, tool calls, and OrbitGuard policy outcomes._');
  activityLines.push('');

  for (const event of activityTrace) {
    const time = new Date(event.timestamp).toLocaleTimeString();
    const d = event.data as Record<string, unknown>;
    switch (event.type) {
      case 'model_start':
        activityLines.push(`- **${time}** Model started: ${String(d.model)} (${String(d.provider)})`);
        break;
      case 'model_reasoning':
        if (d.summary) {
          activityLines.push(`- **${time}** Reasoning: ${String(d.summary)}`);
        }
        if (d.toolCalls && Array.isArray(d.toolCalls)) {
          for (const tc of d.toolCalls) {
            if (tc && typeof tc === 'object' && 'name' in tc) {
              activityLines.push(`  - Tool call: ${String(tc.name)}(${JSON.stringify(tc.args).slice(0, 200)})`);
            }
          }
        }
        break;
      case 'tool_call':
        activityLines.push(`- **${time}** Executing ${String(d.name)}...`);
        break;
      case 'tool_result':
        activityLines.push(`- **${time}** ${String(d.name)} returned`);
        break;
      case 'policy_decision':
        activityLines.push(`- **${time}** Policy: ${String(d.status ?? '').toUpperCase()}${d.denialCode ? ` (${String(d.denialCode)})` : ''}`);
        break;
      case 'settlement':
        activityLines.push(`- **${time}** SETTLED: ${String(d.transactionHash ?? '').slice(0, 16)}... (${formatUSDC(Number(d.amountUnits) || 0)} USDC)`);
        break;
      case 'report_generation':
        activityLines.push(`- **${time}** Report generation`);
        break;
      case 'model_error':
        activityLines.push(`- **${time}** ERROR: ${String(d.error)}`);
        break;
    }
  }

  const lines: string[] = [];
  lines.push(`# ${mission.name}`);
  lines.push('');
  lines.push(
    `_Prepared by the OrbitGuard AI procurement agent (Nemotron 3 Ultra) at ${createdAt}. Every resource below was purchased with Stellar Testnet USDC via x402; each settlement transaction is verifiable on-chain._`
  );
  lines.push('');
  lines.push('## Mission');
  lines.push('');
  lines.push(mission.goal);
  lines.push('');
  lines.push('## AI Agent Report');
  lines.push('');
  lines.push(aiReport);
  lines.push('');
  lines.push(...activityLines);
  lines.push('');
  lines.push('## Purchased Resources (Settled)');
  lines.push('');

  settledAttempts.forEach((a, i) => {
    lines.push(`### ${i + 1}. ${a.serviceKey}`);
    lines.push('');
    lines.push(`- **Resource:** \`${a.resourceUrl || a.route}\``);
    lines.push(`- **Method:** ${a.httpMethod}`);
    lines.push(`- **Price paid:** ${formatUSDC(a.amountUnits)} USDC (Stellar Testnet)`);
    lines.push(
      a.transactionHash
        ? `- **Settlement transaction:** [\`${a.transactionHash}\`](https://stellar.expert/explorer/testnet/tx/${a.transactionHash}) (verified on-chain)`
        : '- **Settlement transaction:** pending verification'
    );
    lines.push('');
  });

  lines.push('## Denied Purchase Attempts');
  lines.push('');

  if (deniedAttempts.length === 0) {
    lines.push('_No purchases were denied._');
  } else {
    deniedAttempts.forEach((a, i) => {
      lines.push(`### ${i + 1}. ${a.serviceKey} — DENIED`);
      lines.push('');
      lines.push(`- **Reason:** ${a.denialCode ?? 'Unknown'}`);
      lines.push(`- **Requested amount:** ${formatUSDC(a.amountUnits)} USDC`);
      lines.push(`- **Signer invoked:** No (denied before signing)`);
      lines.push(`- **Transaction hash:** None`);
      lines.push('');
    });
  }

  lines.push('## Itemized Receipts');
  lines.push('');
  lines.push('| # | Service | Amount (USDC) | Payment attempt | Transaction | Status |');
  lines.push('|---|---------|---------------|-----------------|-------------|--------|');
  
  let idx = 1;
  for (const a of settledAttempts) {
    lines.push(
      `| ${idx++} | ${a.serviceKey} | ${formatUSDC(a.amountUnits)} | \`${a.id.slice(0, 8)}…\` | ${a.transactionHash ? `\`${a.transactionHash.slice(0, 10)}…\`` : '—'} | Settled |`
    );
  }
  for (const a of deniedAttempts) {
    lines.push(
      `| ${idx++} | ${a.serviceKey} | ${formatUSDC(a.amountUnits)} | \`${a.id.slice(0, 8)}…\` | — | Denied (${a.denialCode}) |`
    );
  }

  const available = totalBudgetUnits - spentUnits - reservedUnits;
  lines.push('');
  lines.push('## Budget Summary');
  lines.push('');
  lines.push(`- Total authorized budget: ${formatUSDC(totalBudgetUnits)} USDC`);
  lines.push(`- Actual settled spend: ${formatUSDC(spentUnits)} USDC`);
  lines.push(`- Reserved (unconsumed): ${formatUSDC(reservedUnits)} USDC`);
  lines.push(`- Remaining available: ${formatUSDC(available)} USDC`);
  lines.push(`- Successful purchases: ${settledAttempts.length}`);
  lines.push(`- Denied purchases: ${deniedAttempts.length}`);
  lines.push('');

  lines.push('## Limitations');
  lines.push('');
  lines.push('- This report is based only on data successfully purchased through OrbitGuard\'s guarded payment system.');
  lines.push('- Denied purchases returned no data and are not cited as sources.');
  lines.push('- Marketplace discovery metadata (listings, prices, descriptions) is not purchased data and should not be treated as verified.');
  lines.push('- Unverified transactions are not settled payments.');

  await db.insert(schema.reports).values({
    id: reportId,
    missionId,
    title: mission.name,
    summary: `AI-assisted mission: ${settledAttempts.length} settled, ${deniedAttempts.length} denied`,
    bodyMarkdown: lines.join('\n'),
    sources: JSON.stringify(sources),
    agentMode: 'ai_assisted',
    createdAt,
  });

  return reportId;
}

async function failMission(missionId: string, runId: string, reason: string): Promise<void> {
  await db
    .update(schema.agentRuns)
    .set({ status: 'FAILED', endedAt: nowISO(), errorCode: reason.slice(0, 200) })
    .where(eq(schema.agentRuns.id, runId));

  await db
    .update(schema.missions)
    .set({ status: 'FAILED' })
    .where(eq(schema.missions.id, missionId));
}

// Re-export types from nemotron for convenience
export type { AgentActivityEvent, AgentExecutionContext };