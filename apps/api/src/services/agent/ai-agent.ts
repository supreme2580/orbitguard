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
  type ModelPurchaseResult,
  type PurchaseServiceResult,
  type InspectServiceResult,
  type DiscoverServicesResult,
} from '../llm/nemotron';
export type { AgentActivityEvent, AgentExecutionContext } from '../llm/nemotron';
import { formatUSDC } from '@orbitguard/shared';
import { rail402Provider } from '../providers/rail402/rail402.provider';
import { approveRecipient, registerMissionService } from '../policy';
import { describeOutcome } from '../outcomes';
import { createWalletBridgeSigner } from '../wallet';

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === 'string')
  );
}

export interface MissionRunOptions {
  /** Which wallet funds purchases: backend demo key or the connected personal wallet. */
  paymentWallet?: 'demo' | 'personal';
  /** Server session id owning the connected personal wallet (required for 'personal'). */
  walletSessionId?: string;
  /** Public address of the connected personal wallet. */
  walletAddress?: string;
}

/**
 * Execute an AI-assisted mission where Nemotron drives the procurement decisions.
 * This is the main entry point called from the API route after owner approval.
 */
export async function executeAiMission(
  missionId: string,
  userLlmApiKey?: string,
  runOptions: MissionRunOptions = {}
): Promise<{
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
    errorCode: null,
  });

  try {
    const mission = await db.query.missions.findFirst({
      where: eq(schema.missions.id, missionId),
    });
    if (!mission) throw new Error('MISSION_NOT_FOUND: Mission not found');
    if (mission.status !== 'APPROVED' && mission.status !== 'RUNNING') {
      throw new Error(
        `MISSION_INVALID_STATE: Mission status ${mission.status} cannot run`
      );
    }

    // Resolve the payment wallet. The selected payer is bound to the mission
    // and is the account that actually funds every purchase in this run.
    const paymentWallet: 'demo' | 'personal' =
      runOptions.paymentWallet === 'personal' ? 'personal' : 'demo';
    let walletAddress: string | undefined;
    if (paymentWallet === 'personal') {
      if (!runOptions.walletAddress || !runOptions.walletSessionId) {
        throw new Error(
          'WALLET_NOT_CONNECTED: Connect your Stellar wallet (on Testnet) before running this mission with personal-wallet funding'
        );
      }
      walletAddress = runOptions.walletAddress;
    }

    await db
      .update(schema.missions)
      .set({
        status: 'RUNNING',
        startedAt: mission.startedAt ?? nowISO(),
        paymentWallet,
        paymentWalletAddress: walletAddress ?? null,
      })
      .where(eq(schema.missions.id, missionId));

    await logEvent(
      missionId,
      runId,
      'MISSION_STARTED',
      'SUCCESS',
      `AI mission started: ${mission.name}`,
      {
        missionName: mission.name,
        paymentWallet,
        ...(walletAddress ? { paymentWalletAddress: walletAddress } : {}),
      }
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
          const result = await purchaseService(missionId, serviceKey, parameters, {
            paymentWallet,
            walletSessionId: runOptions.walletSessionId,
            walletAddress,
          });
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
              // Plain-language interpretation for the UI; the raw code stays
              // in the audit record and the optional technical view.
              explanation: result.explanation,
              nextAction: result.nextAction,
              amountUnits: result.amountUnits,
              transactionHash: result.transactionHash,
              ...(paymentWallet === 'personal' && walletAddress
                ? { payer: 'personal', payerAddress: walletAddress }
                : { payer: 'demo' }),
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

          // The model receives ONLY the sanitized research outcome. Internal
          // payment accounting (attempt id, atomic amounts, hashes, chain
          // flags, denial codes) was already recorded above in backend
          // activity events and the payment_attempts ledger.
          return toModelFacingPurchaseResult(result, serviceKey, parameters);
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
  let services;
  try {
    services = query?.trim()
      ? await rail402Provider.search(query.trim(), 50)
      : await rail402Provider.discover({ limit: 100 });
  } catch {
    const outcome = describeOutcome('PROVIDER_UNAVAILABLE');
    return {
      services: [],
      count: 0,
      outcome: {
        code: outcome.code,
        explanation: outcome.explanation,
        ...(outcome.nextAction ? { nextAction: outcome.nextAction } : {}),
      },
    };
  }

  const modelServices: ModelServiceInfo[] = services.map((s) => ({
    serviceKey: s.serviceKey,
    resourceUrl: s.resourceUrl,
    resourceType: s.resourceType,
    method: s.method,
    toolName: s.toolName,
    description: s.description,
    // Financial separation: the model sees a backend-converted human-readable
    // listed price, never raw atomic base units.
    listedPriceUsdc: formatUSDC(s.priceUnits),
    trust: s.trust,
    inputExample: s.inputExample as Record<string, unknown> | undefined,
  }));

  return { services: modelServices, count: modelServices.length };
}

/**
 * Inspect a specific service in detail from the live catalog.
 */
async function inspectService(serviceKey: string): Promise<InspectServiceResult> {
  let services;
  try {
    services = await rail402Provider.discover({ limit: 200 });
  } catch {
    const outcome = describeOutcome('PROVIDER_UNAVAILABLE');
    return {
      serviceKey,
      resourceUrl: '',
      resourceType: 'http',
      method: 'GET',
      description: '',
      trust: 'settled',
      outcome: {
        code: outcome.code,
        explanation: outcome.explanation,
        ...(outcome.nextAction ? { nextAction: outcome.nextAction } : {}),
      },
    };
  }
  const svc = services.find((s) => s.serviceKey === serviceKey);

  if (!svc) {
    const outcome = describeOutcome('SERVICE_NOT_FOUND');
    return {
      serviceKey,
      resourceUrl: '',
      resourceType: 'http',
      method: 'GET',
      description: `Service ${serviceKey} not found in Rail402 catalog`,
      trust: 'settled',
      outcome: {
        code: outcome.code,
        explanation: outcome.explanation,
        ...(outcome.nextAction ? { nextAction: outcome.nextAction } : {}),
      },
    };
  }

  return {
    serviceKey: svc.serviceKey,
    resourceUrl: svc.resourceUrl,
    resourceType: svc.resourceType,
    method: svc.method,
    toolName: svc.toolName ?? undefined,
    description: svc.description,
    listedPriceUsdc: formatUSDC(svc.priceUnits),
    trust: svc.trust,
    inputExample: toModelInputExample(svc.inputExample),
  };
}

function toModelInputExample(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Sanitize the internal purchase result for the MODEL.
 *
 * The model receives research information only: whether the purchase
 * succeeded, which service, the actual request parameters, the actual
 * returned payload — and when data was NOT obtained, a plain-language reason
 * and a safe next action. Raw atomic amounts, transaction hashes,
 * chain-verification flags, attempt ids, and internal denial codes stay in
 * backend records (payment_attempts rows + policy/settlement activity
 * events) and are never serialized into a tool message. Exposing "10000"
 * atomic units alongside a human-readable budget is what previously caused
 * Nemotron to misreport "0.01 USDC — the full authorized budget".
 */
function toModelFacingPurchaseResult(
  internal: PurchaseServiceResult,
  serviceKey: string,
  parameters: Record<string, string>
): ModelPurchaseResult {
  const base = {
    serviceKey,
    ...(internal.resourceType ? { resourceType: internal.resourceType } : {}),
    requestParameters: parameters,
  };

  switch (internal.status) {
    case 'settled':
      return {
        ...base,
        outcome: 'purchased',
        dataRetrieved: true,
        payload: internal.responseData ?? null,
      };
    case 'denied':
      return {
        ...base,
        outcome: 'denied',
        dataRetrieved: false,
        informationNotObtained: true,
        reason:
          internal.explanation ??
          internal.denialMessage ??
          'OrbitGuard prevented this purchase under the mission spending policy.',
        ...(internal.nextAction ? { nextAction: internal.nextAction } : {}),
      };
    case 'uncertain':
      return {
        ...base,
        outcome: 'settlement_uncertain',
        dataRetrieved: false,
        informationNotObtained: true,
        reason:
          internal.explanation ??
          'Payment confirmation could not be established; OrbitGuard will not retry automatically.',
        nextAction:
          internal.nextAction ??
          'Do not retry; report the uncertainty and continue with confirmed purchases.',
      };
    default:
      return {
        ...base,
        outcome: 'service_failed',
        dataRetrieved: false,
        informationNotObtained: true,
        reason:
          internal.explanation ??
          internal.error ??
          'The purchase could not be completed.',
        ...(internal.nextAction ? { nextAction: internal.nextAction } : {}),
      };
  }
}

/**
 * Purchase a service through the guarded x402 payment path.
 * This is the critical security boundary — the model proposes, OrbitGuard disposes.
 */
async function purchaseService(
  missionId: string,
  serviceKey: string,
  parameters: Record<string, string>,
  runOptions: {
    paymentWallet: 'demo' | 'personal';
    walletSessionId?: string;
    walletAddress?: string;
  }
): Promise<PurchaseServiceResult> {
  /** Resolved once the listing is known; stamped onto every result below. */
  const resolvedListing: { resourceType?: 'http' | 'mcp' } = {};

  /** Annotate any result with the registry's plain-language interpretation. */
  const withOutcome = <T extends PurchaseServiceResult>(
    result: T,
    code: string | undefined
  ): T => {
    const outcome = describeOutcome(code);
    return {
      ...result,
      resourceType: result.resourceType ?? resolvedListing.resourceType,
      explanation: outcome.explanation,
      ...(outcome.nextAction ? { nextAction: outcome.nextAction } : {}),
    };
  };

  // Resolve the listing from backend discovery. The model never supplies the
  // URL, payTo, asset, network, scheme, or price.
  let services;
  try {
    services = await rail402Provider.discover({ limit: 200 });
  } catch (error) {
    return withOutcome(
      {
        success: false,
        paymentAttemptId: '',
        status: 'error',
        denialCode: 'PROVIDER_UNAVAILABLE',
        error: `Marketplace discovery failed: ${error instanceof Error ? error.message : 'unknown'}`,
      },
      'PROVIDER_UNAVAILABLE'
    );
  }
  const svc = services.find((s) => s.serviceKey === serviceKey);

  if (!svc) {
    return withOutcome(
      {
        success: false,
        paymentAttemptId: '',
        status: 'error',
        denialCode: 'SERVICE_NOT_FOUND',
        error: `Service ${serviceKey} not found in Rail402 catalog`,
      },
      'SERVICE_NOT_FOUND'
    );
  }

  resolvedListing.resourceType = svc.resourceType;

  // `settled` is the weakest Bazaar trust level and is never accepted, even
  // when the model asks for it. Denied before the signer is invoked.
  if (svc.trust === 'settled') {
    return withOutcome(
      {
        success: false,
        paymentAttemptId: '',
        status: 'denied',
        denialCode: 'TRUST_NOT_APPROVED',
        denialMessage: `Listing trust "settled" is not accepted by policy`,
      },
      'TRUST_NOT_APPROVED'
    );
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
    return withOutcome(
      {
        success: false,
        paymentAttemptId: '',
        status: 'denied',
        denialCode: 'REQUEST_LIMIT_REACHED',
        denialMessage: `Service ${serviceKey} call limit reached for this mission`,
      },
      'REQUEST_LIMIT_REACHED'
    );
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

  // Personal-wallet mode: the SDK will delegate authorization-entry signing to
  // the user's browser wallet through the session-scoped bridge. The policy
  // gate still runs and reserves budget before that signer is ever invoked.
  const walletPayer =
    runOptions.paymentWallet === 'personal' &&
    runOptions.walletSessionId &&
    runOptions.walletAddress
      ? createWalletBridgeSigner({
          missionId,
          sessionId: runOptions.walletSessionId,
          walletAddress: runOptions.walletAddress,
          describe: () =>
            `Purchase "${serviceKey}" — OrbitGuard has validated the seller's payment request and reserved mission budget. Your wallet will be asked to sign the exact payment authorization.`,
        })
      : undefined;

  try {
    const result = await executeGuardedPayment({
      missionId,
      requestId,
      serviceKey,
      httpMethod,
      resourceUrl,
      resourceType: svc.resourceType as 'http' | 'mcp',
      body,
      ...(walletPayer ? { walletPayer } : {}),
    });

    const attempt = result.paymentAttemptId
      ? await db.query.paymentAttempts.findFirst({
          where: eq(schema.paymentAttempts.id, result.paymentAttemptId),
        })
      : undefined;

    if (!result.success) {
      const code = attempt?.denialCode ?? 'NO_PAYMENT_CHALLENGE';
      return withOutcome(
        {
          success: false,
          paymentAttemptId: result.paymentAttemptId,
          status: attempt?.status === 'DENIED' ? 'denied' : 'error',
          denialCode: attempt?.denialCode ?? undefined,
          denialMessage: attempt?.denialCode
            ? `Denied by OrbitGuard policy: ${attempt.denialCode}`
            : result.error,
          transactionHash: attempt?.transactionHash ?? undefined,
          amountUnits: attempt?.amountUnits ?? undefined,
        },
        code
      );
    }

    return withOutcome(
      {
        success: true,
        paymentAttemptId: result.paymentAttemptId,
        status: 'settled',
        transactionHash: result.transactionHash ?? attempt?.transactionHash ?? undefined,
        chainVerified: attempt?.chainVerified ?? true,
        amountUnits: attempt?.amountUnits ?? 0,
        responseData: result.responseData,
      },
      'PURCHASE_SETTLED'
    );
  } catch (error) {
    if (error instanceof PolicyDeniedError) {
      const attempt = await db.query.paymentAttempts.findFirst({
        where: eq(schema.paymentAttempts.id, error.paymentAttemptId),
      });
      return withOutcome(
        {
          success: false,
          paymentAttemptId: error.paymentAttemptId,
          status: 'denied',
          denialCode: error.code,
          denialMessage: `Purchase denied by OrbitGuard policy: ${error.code}`,
          amountUnits: attempt?.amountUnits ?? 0,
        },
        error.code
      );
    }
    if (error instanceof PaymentStatusUncertainError) {
      return withOutcome(
        {
          success: false,
          paymentAttemptId: error.paymentAttemptId,
          status: 'uncertain',
          denialMessage: 'Settlement outcome uncertain; reservation retained',
        },
        'PAYMENT_STATUS_UNCERTAIN'
      );
    }
    // Wallet-level failures surface as pre-signing errors: nothing signed,
    // reservation released by the payment layer.
    const message = error instanceof Error ? error.message : String(error);
    const walletCode = message.startsWith('WALLET_')
      ? message.split(':')[0]
      : undefined;
    if (walletCode) {
      return withOutcome(
        {
          success: false,
          paymentAttemptId: '',
          status: 'error',
          denialCode: walletCode,
          error: message,
        },
        walletCode
      );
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
 * Build the final mission report.
 *
 * The body is the model's actual Markdown answer to the user's original
 * mission, informed by the data it purchased. The backend then appends the
 * authoritative Sources & Payment Receipts, denied attempts, budget summary,
 * and limitations sections from real ledger records. The model never supplies
 * transaction hashes, amounts, or settlement statuses — those come exclusively
 * from the database. Markdown is treated as text end-to-end; it is never
 * passed through JSON.parse.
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

  const settledAttempts = attempts.filter((a) => a.status === 'SETTLED');
  const deniedAttempts = attempts.filter((a) => a.status === 'DENIED');
  const uncertainAttempts = attempts.filter((a) => a.status === 'UNCERTAIN');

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

  // ---- The model's answer is the report body (Markdown text, not JSON) ----
  const modelAnswer =
    aiReport && aiReport.trim().length > 0
      ? aiReport.trim()
      : '_Nemotron did not produce a final written answer. The recorded tool outcomes, receipts, and budget summary below are the authoritative record of this mission._';

  const lines: string[] = [];
  lines.push(modelAnswer);
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## Sources & Payment Receipts');
  lines.push('');
  lines.push(
    '_Recorded by OrbitGuard from the actual payment ledger. Amounts, settlement statuses, and transaction hashes below are authoritative — they are not model-generated._'
  );
  lines.push('');

  if (settledAttempts.length === 0) {
    lines.push('_No purchases settled for this mission._');
    lines.push('');
  } else {
    settledAttempts.forEach((a, i) => {
      const interfaceLabel =
        a.httpMethod === 'POST' && (a.route || '').includes('/mcp')
          ? 'MCP tool call'
          : `HTTP ${a.httpMethod}`;
      lines.push(`### ${i + 1}. ${a.serviceKey} — purchased`);
      lines.push('');
      lines.push(`- **Resource:** \`${a.resourceUrl || a.route}\``);
      lines.push(`- **Interface:** ${interfaceLabel}`);
      lines.push(`- **Amount paid:** ${formatUSDC(a.amountUnits)} USDC (Stellar Testnet)`);
      lines.push(
        a.chainVerified
          ? `- **Settlement:** confirmed on-chain${a.chainLedger ? ` (ledger ${a.chainLedger})` : ''}`
          : '- **Settlement:** reported success; on-chain confirmation pending'
      );
      lines.push(
        a.transactionHash
          ? `- **Transaction:** [\`${a.transactionHash}\`](https://stellar.expert/explorer/testnet/tx/${a.transactionHash})`
          : '- **Transaction:** none recorded'
      );
      lines.push('');
    });
  }

  if (deniedAttempts.length > 0 || uncertainAttempts.length > 0) {
    lines.push('### Attempts that did not result in a purchase');
    lines.push('');
    deniedAttempts.forEach((a, i) => {
      const outcome = describeOutcome(a.denialCode ?? undefined);
      lines.push(
        `${i + 1}. **${a.serviceKey}** — denied before payment (${outcome.title}${a.denialCode ? `, code \`${a.denialCode}\`` : ''}). ${outcome.explanation} Requested amount: ${formatUSDC(a.amountUnits)} USDC. Signer invoked: no. Transaction: none.`
      );
    });
    uncertainAttempts.forEach((a, i) => {
      const outcome = describeOutcome('PAYMENT_STATUS_UNCERTAIN');
      lines.push(
        `${deniedAttempts.length + i + 1}. **${a.serviceKey}** — settlement uncertain. ${outcome.explanation} Transaction recorded: ${a.transactionHash ? `\`${a.transactionHash}\`` : 'none'}.`
      );
    });
    lines.push('');
  }

  const available = totalBudgetUnits - spentUnits - reservedUnits;
  lines.push('## Budget Summary');
  lines.push('');
  lines.push(`- Total authorized budget: ${formatUSDC(totalBudgetUnits)} USDC`);
  lines.push(`- Actual settled spend: ${formatUSDC(spentUnits)} USDC`);
  lines.push(`- Reserved (unconsumed): ${formatUSDC(reservedUnits)} USDC`);
  lines.push(`- Remaining available: ${formatUSDC(available)} USDC`);
  lines.push(`- Successful purchases: ${settledAttempts.length}`);
  lines.push(`- Denied purchases: ${deniedAttempts.length}`);
  if (uncertainAttempts.length > 0) {
    lines.push(`- Uncertain settlements: ${uncertainAttempts.length}`);
  }
  lines.push('');

  lines.push('## Limitations');
  lines.push('');
  lines.push('- The answer above is based only on data successfully purchased through OrbitGuard\'s guarded payment system, plus any general model knowledge the model explicitly labeled as such.');
  lines.push('- Denied or uncertain purchases returned no usable data and are not cited as sources.');
  lines.push('- Marketplace discovery metadata (listings, prices, descriptions) is not purchased data and should not be treated as verified.');
  lines.push('- Unverified transactions are not settled payments.');
  lines.push('');
  lines.push(
    `_Agent run ${runId} · activity events: ${activityTrace.length} · report generated ${createdAt}_`
  );

  await db.insert(schema.reports).values({
    id: reportId,
    missionId,
    title: mission.name,
    summary: `AI mission: ${settledAttempts.length} settled, ${deniedAttempts.length} denied`,
    bodyMarkdown: lines.join('\n'),
    sources: JSON.stringify(sources),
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