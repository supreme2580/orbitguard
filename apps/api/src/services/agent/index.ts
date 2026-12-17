/**
 * OrbitGuard Procurement Agent
 *
 * Executes an approved mission by purchasing each owner-selected marketplace
 * service through the guarded x402 client and turning the purchased data into
 * a cited report with an itemized payment receipt.
 *
 * Two modes:
 * - extractive: deterministic workflow executing owner-approved services in order
 * - ai_assisted: Nemotron 3 Ultra drives service selection and purchase decisions
 *
 * The agent has NO direct access to payments, secrets, or arbitrary HTTP:
 * every paid request goes through executeGuardedPayment(), which enforces the
 * mission policy BEFORE the Stellar signer is invoked. The agent is therefore
 * provider-agnostic — it purchases whatever services the owner approved for
 * the mission (discovered from the marketplace Bazaar), not a hardcoded list.
 *
 * Failure semantics (mirrors the payment state machine):
 * - PolicyDeniedError  -> purchase denied pre-signing; mission FAILED, denial
 *                         recorded in the audit trail. No further purchases.
 * - PaymentStatusUncertainError -> settlement ambiguous; reservation retained;
 *                         mission FAILED with UNCERTAIN note. Never retried.
 * - Any other error    -> mission FAILED with the error recorded.
 */

import { db, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq } from 'drizzle-orm';
import {
  executeGuardedPayment,
  PolicyDeniedError,
  PaymentStatusUncertainError,
} from '../x402';
import type { MissionStatus } from '@orbitguard/shared';
import { formatUSDC } from '@orbitguard/shared';
import type { AgentActivityEvent } from '../llm/nemotron';

// Re-export AI agent
export { executeAiMission } from './ai-agent';
export type { AgentExecutionContext } from './ai-agent';

// ============================================================================
// Types
// ============================================================================

export interface MissionContext {
  id: string;
  name: string;
  goal: string;
  status: MissionStatus;
}

export interface AgentRunResult {
  success: boolean;
  reportId?: string;
  error?: string;
  paymentAttemptIds: string[];
  activityTrace?: AgentActivityEvent[];
}

interface PurchasedResource {
  serviceKey: string;
  resourceUrl: string;
  httpMethod: string;
  data: unknown;
  paymentAttemptId: string;
  amountUnits: number;
  transactionHash: string | null;
  chainVerified: boolean | null;
}

// ============================================================================
// Request building (per service type)
// ============================================================================

interface BuiltRequest {
  httpMethod: 'GET' | 'POST';
  resourceUrl: string;
  body?: unknown;
}

/**
 * Build the concrete HTTP request for a mission service row.
 * - http GET:  owner params become query parameters.
 * - http POST: owner params become the JSON body.
 * - mcp:       owner params become JSON-RPC tools/call arguments.
 */
function buildRequest(row: {
  resourceType: string;
  httpMethod: string;
  routeTemplate: string;
  toolName: string | null;
  serviceKey: string;
  params: string;
}): BuiltRequest {
  let params: Record<string, string> = {};
  try {
    const parsed: unknown = JSON.parse(row.params || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      params = parsed as Record<string, string>;
    }
  } catch {
    params = {};
  }

  if (row.resourceType === 'mcp') {
    return {
      httpMethod: 'POST',
      resourceUrl: row.routeTemplate,
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: row.toolName ?? row.serviceKey, arguments: params },
      },
    };
  }

  if (row.httpMethod === 'POST') {
    return { httpMethod: 'POST', resourceUrl: row.routeTemplate, body: params };
  }

  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  if (entries.length === 0) {
    return { httpMethod: 'GET', resourceUrl: row.routeTemplate };
  }
  const qs = new URLSearchParams(Object.fromEntries(entries)).toString();
  const joiner = row.routeTemplate.includes('?') ? '&' : '?';
  return { httpMethod: 'GET', resourceUrl: `${row.routeTemplate}${joiner}${qs}` };
}

// ============================================================================
// Agent workflow
// ============================================================================

/**
 * Execute the full procurement mission workflow.
 * Main entry point called from the API route after owner approval.
 */
export async function executeMission(missionId: string): Promise<AgentRunResult> {
  const paymentAttemptIds: string[] = [];
  const runId = generateId();

  await db.insert(schema.agentRuns).values({
    id: runId,
    missionId,
    status: 'RUNNING',
    startedAt: nowISO(),
    agentMode: 'extractive',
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
      `Procuring ${services.length} approved service(s)`,
      { services: services.map((s) => s.serviceKey) }
    );

    const purchased: PurchasedResource[] = [];

    for (const svc of services) {
      const req = buildRequest(svc);
      const requestId = generateId();

      await logEvent(
        missionId,
        runId,
        'SERVICE_PURCHASE_START',
        'PENDING',
        `Purchasing ${svc.serviceKey} from ${svc.routeTemplate}`
      );

      let result;
      try {
        result = await executeGuardedPayment({
          missionId,
          requestId,
          serviceKey: svc.serviceKey,
          httpMethod: req.httpMethod,
          resourceUrl: req.resourceUrl,
          resourceType: svc.resourceType === 'mcp' ? 'mcp' : 'http',
          body: req.body,
        });
      } catch (error) {
        if (error instanceof PolicyDeniedError) {
          // Policy denied BEFORE signing: no payment, no signing. Record and stop.
          await logEvent(
            missionId,
            runId,
            'PAYMENT_DENIED',
            'DENIED',
            `Purchase of ${svc.serviceKey} denied by policy: ${error.code}`,
            { denialCode: error.code, paymentAttemptId: error.paymentAttemptId }
          );
          await failMission(missionId, runId, `Policy denied purchase of ${svc.serviceKey} (${error.code})`);
          return {
            success: false,
            error: `Policy denied purchase of ${svc.serviceKey}: ${error.code}`,
            paymentAttemptIds,
          };
        }
        if (error instanceof PaymentStatusUncertainError) {
          await logEvent(
            missionId,
            runId,
            'PAYMENT_UNCERTAIN',
            'UNCERTAIN',
            `Settlement for ${svc.serviceKey} could not be verified; reservation retained`,
            { paymentAttemptId: error.paymentAttemptId }
          );
          await failMission(missionId, runId, `Settlement uncertain for ${svc.serviceKey}; reservation retained`);
          return {
            success: false,
            error: 'Payment outcome uncertain; reservation retained (see activity ledger)',
            paymentAttemptIds,
          };
        }
        throw error;
      }

      if (!result.success) {
        await logEvent(
          missionId,
          runId,
          'SERVICE_PURCHASE_FAILED',
          'FAILED',
          `Purchase of ${svc.serviceKey} failed: ${result.error ?? 'unknown'}`
        );
        throw new Error(result.error ?? `Purchase of ${svc.serviceKey} failed`);
      }

      paymentAttemptIds.push(result.paymentAttemptId);

      // Read the settled attempt for the receipt (amount + chain evidence).
      const attempt = await db.query.paymentAttempts.findFirst({
        where: eq(schema.paymentAttempts.id, result.paymentAttemptId),
      });

      purchased.push({
        serviceKey: svc.serviceKey,
        resourceUrl: req.resourceUrl,
        httpMethod: req.httpMethod,
        data: result.responseData,
        paymentAttemptId: result.paymentAttemptId,
        amountUnits: attempt?.amountUnits ?? 0,
        transactionHash: result.transactionHash ?? attempt?.transactionHash ?? null,
        chainVerified: attempt?.chainVerified ?? null,
      });

      await logEvent(
        missionId,
        runId,
        'SERVICE_PURCHASED',
        'SUCCESS',
        `Purchased ${svc.serviceKey} for ${formatUSDC(attempt?.amountUnits ?? 0)} USDC`,
        {
          paymentAttemptId: result.paymentAttemptId,
          transactionHash: result.transactionHash ?? null,
        }
      );
    }

    // Generate the deliverable + itemized receipts
    const reportId = await generateProcurementReport(missionId, runId, mission, purchased);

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
      `Mission completed with ${purchased.length} purchased resource(s)`,
      { reportId }
    );

    return { success: true, reportId, paymentAttemptIds };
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
    };
  }
}

/**
 * Resume a mission that paused for owner domain approval.
 * Closes the paused run and re-executes with the (now approved) domains.
 */
export async function resumeMissionAfterApproval(
  missionId: string,
  runId: string
): Promise<AgentRunResult> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  if (!mission) {
    return { success: false, error: 'Mission not found', paymentAttemptIds: [] };
  }

  await db
    .update(schema.agentRuns)
    .set({ status: 'COMPLETED', endedAt: nowISO() })
    .where(eq(schema.agentRuns.id, runId));

  await db
    .update(schema.missions)
    .set({ status: 'APPROVED' })
    .where(eq(schema.missions.id, missionId));

  await logEvent(missionId, runId, 'MISSION_RESUMED', 'SUCCESS', 'Resumed after source approval');

  return executeMission(missionId);
}

// ============================================================================
// Failure handling
// ============================================================================

async function failMission(missionId: string, runId: string, reason: string): Promise<void> {
  await db
    .update(schema.agentRuns)
    .set({ status: 'FAILED', endedAt: nowISO(), errorCode: reason.slice(0, 200) })
    .where(eq(schema.agentRuns.id, runId));

  await db
    .update(schema.missions)
    .set({ status: 'FAILED' })
    .where(eq(schema.missions.id, missionId));

  await logEvent(missionId, runId, 'MISSION_FAILED', 'ERROR', reason);
}

// ============================================================================
// Report generation
// ============================================================================

async function generateProcurementReport(
  missionId: string,
  runId: string,
  mission: { id: string; name: string; goal: string },
  purchased: PurchasedResource[]
): Promise<string> {
  const reportId = generateId();
  const createdAt = nowISO();

  // Reload budget figures: settlements committed AFTER this run loaded the
  // mission row, so the caller's copy would show stale spent/reserved values.
  const freshMission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  const totalBudgetUnits = freshMission?.totalBudgetUnits ?? 0;
  const spentUnits = freshMission?.spentUnits ?? 0;
  const reservedUnits = freshMission?.reservedUnits ?? 0;

  const sources = purchased.map((p, i) => {
    let domain = 'unknown';
    try {
      domain = new URL(p.resourceUrl).hostname;
    } catch {
      // keep fallback
    }
    return {
      id: `src-${i + 1}`,
      title: `${p.serviceKey} purchased resource`,
      url: p.resourceUrl,
      sourceDomain: domain,
      citationIds: [],
    };
  });

  const lines: string[] = [];
  lines.push(`# ${mission.name}`);
  lines.push('');
  lines.push(
    `_Prepared by the OrbitGuard procurement agent at ${createdAt}. Every resource below was purchased with Stellar Testnet USDC via x402; each settlement transaction is verifiable on-chain._`
  );
  lines.push('');
  lines.push('## Mission');
  lines.push('');
  lines.push(mission.goal);
  lines.push('');
  lines.push('## Purchased resources');

  purchased.forEach((p, i) => {
    lines.push('');
    lines.push(`### ${i + 1}. ${p.serviceKey}`);
    lines.push('');
    lines.push(`- **Resource:** \`${p.resourceUrl}\``);
    lines.push(`- **Method:** ${p.httpMethod}`);
    lines.push(`- **Price paid:** ${formatUSDC(p.amountUnits)} USDC (Stellar Testnet)`);
    lines.push(
      p.transactionHash
        ? `- **Settlement transaction:** [\`${p.transactionHash}\`](https://stellar.expert/explorer/testnet/tx/${p.transactionHash})${p.chainVerified ? ' (verified on-chain)' : ''}`
        : '- **Settlement transaction:** pending verification'
    );
    lines.push('');
    lines.push('```json');
    lines.push(truncateJson(p.data));
    lines.push('```');
  });

  lines.push('');
  lines.push('## Itemized receipts');
  lines.push('');
  lines.push('| # | Service | Amount (USDC) | Payment attempt | Transaction |');
  lines.push('|---|---------|---------------|-----------------|-------------|');
  purchased.forEach((p, i) => {
    lines.push(
      `| ${i + 1} | ${p.serviceKey} | ${formatUSDC(p.amountUnits)} | \`${p.paymentAttemptId.slice(0, 8)}…\` | ${p.transactionHash ? `\`${p.transactionHash.slice(0, 10)}…\`` : '—'} |`
    );
  });

  const available = totalBudgetUnits - spentUnits - reservedUnits;
  lines.push('');
  lines.push('## Budget');
  lines.push('');
  lines.push(`- Total budget: ${formatUSDC(totalBudgetUnits)} USDC`);
  lines.push(`- Spent: ${formatUSDC(spentUnits)} USDC`);
  lines.push(`- Reserved (unconsumed): ${formatUSDC(reservedUnits)} USDC`);
  lines.push(`- Remaining: ${formatUSDC(available)} USDC`);
  lines.push('');

  const summary = purchased
    .map((p) => `${p.serviceKey}: ${summarize(p.data)}`)
    .join(' · ');

  await db.insert(schema.reports).values({
    id: reportId,
    missionId,
    title: mission.name,
    summary: summary.slice(0, 500),
    bodyMarkdown: lines.join('\n'),
    sources: JSON.stringify(sources),
    agentMode: 'extractive',
    createdAt,
  });

  void runId; // run is referenced via events, not the report row
  return reportId;
}

function truncateJson(data: unknown, maxChars = 4000): string {
  let text: string;
  try {
    text = JSON.stringify(data, null, 2) ?? 'null';
  } catch {
    text = String(data);
  }
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n… truncated (${text.length} chars total)`;
}

function summarize(data: unknown): string {
  if (!data || typeof data !== 'object') return 'data received';
  const obj = data as Record<string, unknown>;
  // MCP JSON-RPC results nest the payload under result.content
  const inner =
    obj.result && typeof obj.result === 'object'
      ? (obj.result as Record<string, unknown>)
      : obj;
  const keys = Object.keys(inner).slice(0, 4);
  return keys.length > 0 ? keys.join(', ') : 'data received';
}

// ============================================================================
// Event logging (audit trail)
// ============================================================================

async function logEvent(
  missionId: string,
  runId: string | null,
  eventType: string,
  status: string,
  message: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  await db.insert(schema.runEvents).values({
    id: generateId(),
    missionId,
    runId,
    paymentAttemptId: null,
    eventType,
    status,
    message,
    metadata: metadata ? JSON.stringify(metadata) : null,
    createdAt: nowISO(),
  });
}