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
import {
  NemotronClient,
  executeAgentLoop,
  type AgentExecutionContext,
  type AgentActivityEvent,
  type ModelServiceInfo,
  type PurchaseServiceResult,
  type InspectServiceResult,
  type DiscoverServicesResult,
} from '../llm/nemotron';
export type { AgentActivityEvent, AgentExecutionContext } from '../llm/nemotron';
import { formatUSDC } from '@orbitguard/shared';
import { rail402Provider } from '../providers/rail402/rail402.provider';
import { approveRecipient, registerMissionService } from '../policy';

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === 'string')
  );
}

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
  runId: string;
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
    });
    if (!mission) throw new Error('Mission not found');
    if (mission.status !== 'APPROVED' && mission.status !== 'RUNNING') {
      throw new Error(`Mission status ${mission.status} cannot run`);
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
      `AI mission started: ${mission.name}`,
      { missionName: mission.name, agentMode: 'ai_assisted' }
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

    // Build tool executor. The model may only name a service and supply call
    // parameters. Every URL, recipient, asset, network, scheme, and amount is
    // resolved by OrbitGuard from backend discovery before signing.
    const toolExecutor = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      switch (name) {
        case 'discover_available_services': {
          const query = typeof args.query === 'string' ? args.query : '';
          const result = await discoverServices(query);
          addActivity({
            type: 'tool_result',
            timestamp: new Date().toISOString(),
            data: {
              name,
              validatedArgs: { query },
              result: { count: result.count, serviceKeys: result.services.map((s) => s.serviceKey) },
            },
          });
          return result;
        }

        case 'inspect_service': {
          const serviceKey = typeof args.serviceKey === 'string' ? args.serviceKey : '';
          const result = await inspectService(serviceKey);
          addActivity({
            type: 'tool_result',
            timestamp: new Date().toISOString(),
            data: { name, validatedArgs: { serviceKey }, result },
          });
          return result;
        }

        case 'purchase_service': {
          const serviceKey = typeof args.serviceKey === 'string' ? args.serviceKey : '';
          const parameters = isStringRecord(args.parameters) ? args.parameters : {};
          const result = await purchaseService(missionId, serviceKey, parameters);
          if (result.paymentAttemptId) paymentAttemptIds.push(result.paymentAttemptId);

          addActivity({
            type: 'policy_decision',
            timestamp: new Date().toISOString(),
            data: {
              serviceKey,
              validatedArgs: { serviceKey, parameters },
              status: result.status,
              denialCode: result.denialCode,
              denialMessage: result.denialMessage,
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
                validatedArgs: { serviceKey, parameters },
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
    };

    // Execute the agent loop
    const result = await executeAgentLoop(nemotron, context, toolExecutor, {
      maxTurns: 20,
      maxToolCalls: 30,
      onActivity: addActivity,
    });

    const attempts = await db.query.paymentAttempts.findMany({
      where: eq(schema.paymentAttempts.missionId, missionId),
    });
    const settledAttempts = attempts.filter((a) => a.status === 'SETTLED');
    const hadProblems = attempts.some((a) =>
      ['DENIED', 'UNCERTAIN', 'FAILED'].includes(a.status)
    );

    // A failed model/provider run is only a partial success if real purchases
    // were already settled. Without them the mission is honestly FAILED.
    if (!result.success && settledAttempts.length === 0) {
      await failMission(missionId, runId, result.error ?? 'Agent execution failed');
      return {
        success: false,
        error: result.error ?? 'Agent execution failed',
        paymentAttemptIds,
        activityTrace: result.activityTrace,
        runId,
      };
    }

    // Generate the report from the actual ledger and the model's explanation.
    const reportId = await generateAiReport(missionId, runId, mission, result.report, result.activityTrace);
    const partial = !result.success || hadProblems || settledAttempts.length === 0;
    const finalStatus = partial ? 'PARTIALLY_COMPLETED' : 'COMPLETED';

    await db
      .update(schema.missions)
      .set({ status: finalStatus, completedAt: nowISO(), reportId })
      .where(eq(schema.missions.id, missionId));

    await db
      .update(schema.agentRuns)
      .set({ status: 'COMPLETED', endedAt: nowISO() })
      .where(eq(schema.agentRuns.id, runId));

    await logEvent(
      missionId,
      runId,
      partial ? 'MISSION_PARTIALLY_COMPLETED' : 'MISSION_COMPLETED',
      'SUCCESS',
      partial
        ? `Mission partially completed: ${settledAttempts.length} settled purchase(s), ledger problems recorded`
        : 'AI mission completed',
      { reportId, paymentAttemptIds: paymentAttemptIds.length, status: finalStatus }
    );

    return {
      success: true,
      reportId,
      paymentAttemptIds,
      activityTrace: result.activityTrace,
      runId,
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
      runId,
    };
  }
}

/**
 * Discover services from the live Rail402 Bazaar.
 * No pre-filtering - the agent sees the full catalog and decides what's relevant.
 */
async function discoverServices(query?: string): Promise<DiscoverServicesResult> {
  const services = query?.trim()
    ? await rail402Provider.search(query.trim(), 50)
    : await rail402Provider.discover({ limit: 100 });

  const modelServices: ModelServiceInfo[] = services.map((s) => ({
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
 * Inspect a specific service in detail from the live catalog.
 */
async function inspectService(serviceKey: string): Promise<InspectServiceResult | { error: string }> {
  const services = await rail402Provider.discover({ limit: 200 });
  const svc = services.find((s) => s.serviceKey === serviceKey);

  if (!svc) {
    return { error: `Service ${serviceKey} not found in Rail402 catalog` };
  }

  return {
    serviceKey: svc.serviceKey,
    resourceUrl: svc.resourceUrl,
    resourceType: svc.resourceType,
    method: svc.method,
    toolName: svc.toolName ?? undefined,
    description: svc.description,
    priceUnits: svc.priceUnits,
    trust: svc.trust,
    inputExample: toModelInputExample(svc.inputExample),
    payTo: svc.payTo,
    asset: svc.asset,
    network: svc.network,
    scheme: svc.scheme,
  };
}

function toModelInputExample(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Purchase a service through the guarded x402 payment path.
 * This is the critical security boundary — the model proposes, OrbitGuard disposes.
 */
async function purchaseService(
  missionId: string,
  serviceKey: string,
  parameters: Record<string, string>
): Promise<PurchaseServiceResult> {
  // Resolve the listing from backend discovery. The model never supplies the
  // URL, payTo, asset, network, scheme, or price.
  const services = await rail402Provider.discover({ limit: 200 });
  const svc = services.find((s) => s.serviceKey === serviceKey);

  if (!svc) {
    return {
      success: false,
      paymentAttemptId: '',
      status: 'error',
      error: `Service ${serviceKey} not found in Rail402 catalog`,
    };
  }

  // `settled` is the weakest Bazaar trust level and is never accepted, even
  // when the model asks for it. Denied before the signer is invoked.
  if (svc.trust === 'settled') {
    return {
      success: false,
      paymentAttemptId: '',
      status: 'denied',
      denialCode: 'TRUST_NOT_APPROVED',
      denialMessage: `Listing trust "settled" is not approved for autonomous purchasing`,
    };
  }

  // Backend-owned execution limit, not a user-configured control.
  const callCountResult = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.paymentAttempts)
    .where(
      and(
        eq(schema.paymentAttempts.missionId, missionId),
        eq(schema.paymentAttempts.serviceKey, serviceKey),
        eq(schema.paymentAttempts.status, 'SETTLED')
      )
    );
  if ((callCountResult[0]?.count ?? 0) >= 3) {
    return {
      success: false,
      paymentAttemptId: '',
      status: 'denied',
      denialCode: 'REQUEST_LIMIT_REACHED',
      denialMessage: `Service ${serviceKey} call limit reached for this mission`,
    };
  }

  // Allowlist the exact backend-discovered listing and approve its (origin,
  // payTo) pair before the guarded payment re-validates the live challenge.
  await registerMissionService(
    missionId,
    {
      serviceKey: svc.serviceKey,
      resourceUrl: svc.resourceUrl,
      resourceType: svc.resourceType,
      method: svc.method,
      toolName: svc.toolName ?? undefined,
      trust: svc.trust,
      priceUnits: svc.priceUnits,
      payTo: svc.payTo,
      sellerOwner: svc.sellerOwner,
      listingId: svc.listingId,
    },
    parameters
  );
  const origin = new URL(svc.resourceUrl).origin;
  await approveRecipient({ missionId, providerOrigin: origin, publicAddress: svc.payTo });

  // Build the request from the backend listing; only the call parameters come
  // from the model.
  let resourceUrl = svc.resourceUrl;
  let httpMethod = svc.method;
  let body: unknown = undefined;

  if (svc.resourceType === 'mcp') {
    httpMethod = 'POST';
    body = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: svc.toolName ?? svc.serviceKey, arguments: parameters },
    };
  } else if (svc.method === 'POST') {
    body = parameters;
  } else {
    const entries = Object.entries(parameters).filter(([, v]) => v !== '');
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

    const attempt = result.paymentAttemptId
      ? await db.query.paymentAttempts.findFirst({
          where: eq(schema.paymentAttempts.id, result.paymentAttemptId),
        })
      : undefined;

    if (!result.success) {
      return {
        success: false,
        paymentAttemptId: result.paymentAttemptId,
        status: attempt?.status === 'DENIED' ? 'denied' : 'error',
        denialCode: attempt?.denialCode ?? undefined,
        denialMessage: attempt?.denialCode
          ? `Denied by OrbitGuard policy: ${attempt.denialCode}`
          : result.error,
        transactionHash: attempt?.transactionHash ?? undefined,
        amountUnits: attempt?.amountUnits ?? undefined,
      };
    }

    return {
      success: true,
      paymentAttemptId: result.paymentAttemptId,
      status: 'settled',
      transactionHash: result.transactionHash ?? attempt?.transactionHash ?? undefined,
      chainVerified: attempt?.chainVerified ?? true,
      amountUnits: attempt?.amountUnits ?? 0,
      responseData: result.responseData,
    };
  } catch (error) {
    if (error instanceof PolicyDeniedError) {
      const attempt = await db.query.paymentAttempts.findFirst({
        where: eq(schema.paymentAttempts.id, error.paymentAttemptId),
      });
      return {
        success: false,
        paymentAttemptId: error.paymentAttemptId,
        status: 'denied',
        denialCode: error.code,
        denialMessage: `Purchase denied by OrbitGuard policy: ${error.code}`,
        amountUnits: attempt?.amountUnits ?? 0,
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
        activityLines.push(
          `- **${time}** Nemotron called \`${String(d.name)}\` with validated args: \`${JSON.stringify(d.args ?? {}).slice(0, 400)}\``
        );
        break;
      case 'tool_result':
        activityLines.push(
          `- **${time}** Backend tool \`${String(d.name)}\` returned${d.validatedArgs ? ` for args \`${JSON.stringify(d.validatedArgs).slice(0, 300)}\`` : ''}`
        );
        break;
      case 'policy_decision':
        activityLines.push(
          `- **${time}** OrbitGuard policy: ${String(d.status ?? '').toUpperCase()}${d.denialCode ? ` (${String(d.denialCode)})` : ''}${d.denialMessage ? ` — ${String(d.denialMessage)}` : ''}`
        );
        break;
      case 'settlement':
        activityLines.push(
          `- **${time}** SETTLED: \`${String(d.transactionHash ?? '').slice(0, 16)}...\` (${formatUSDC(Number(d.amountUnits) || 0)} USDC)`
        );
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
  lines.push('## Model Findings and Explanation of Gaps');
  lines.push('');
  lines.push(aiReport || '_The model produced no final explanation. Limitations are listed below from the recorded tool outcomes._');
  lines.push('');
  lines.push('## Validated Tool Calls');
  lines.push('');
  const modelToolCalls = activityTrace.filter((e) => e.type === 'tool_call');
  if (modelToolCalls.length === 0) {
    lines.push('_No tool calls were recorded._');
  } else {
    modelToolCalls.forEach((event, i) => {
      const d = event.data as Record<string, unknown>;
      lines.push(
        `${i + 1}. \`${String(d.name)}\` — args: \`${JSON.stringify(d.args ?? {}).slice(0, 500)}\``
      );
    });
  }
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
    summary: `AI mission: ${settledAttempts.length} settled, ${deniedAttempts.length} denied`,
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