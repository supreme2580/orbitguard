import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  class PolicyDeniedError extends Error {
    code: string;
    paymentAttemptId: string;
    constructor(code: string, message: string, paymentAttemptId: string) {
      super(message);
      this.name = 'PolicyDeniedError';
      this.code = code;
      this.paymentAttemptId = paymentAttemptId;
    }
  }

  class PaymentStatusUncertainError extends Error {
    paymentAttemptId: string;
    constructor(message: string, paymentAttemptId: string) {
      super(message);
      this.name = 'PaymentStatusUncertainError';
      this.paymentAttemptId = paymentAttemptId;
    }
  }

  const NemotronClient = Object.assign(vi.fn(() => ({})), {
    fromEnv: vi.fn(() => ({})),
  });

  return {
    PolicyDeniedError,
    PaymentStatusUncertainError,
    NemotronClient,
    executeAgentLoop: vi.fn(),
    executeGuardedPayment: vi.fn(),
    discover: vi.fn(),
    search: vi.fn(),
    approveRecipient: vi.fn(),
    registerMissionService: vi.fn(),
  };
});

vi.mock('../x402', () => ({
  executeGuardedPayment: mocks.executeGuardedPayment,
  PolicyDeniedError: mocks.PolicyDeniedError,
  PaymentStatusUncertainError: mocks.PaymentStatusUncertainError,
}));

vi.mock('../llm/nemotron', () => ({
  NemotronClient: mocks.NemotronClient,
  executeAgentLoop: mocks.executeAgentLoop,
}));

vi.mock('../providers/rail402/rail402.provider', () => ({
  rail402Provider: { discover: mocks.discover, search: mocks.search },
}));

vi.mock('../policy', () => ({
  approveRecipient: mocks.approveRecipient,
  registerMissionService: mocks.registerMissionService,
}));

import { eq } from 'drizzle-orm';
import { db, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { executeAiMission } from './ai-agent';

const SELLER = 'https://demo.rail402.dev';
const PAY_TO = 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const TX = 'a'.repeat(64);

const listing = {
  serviceKey: 'weather',
  resourceUrl: `${SELLER}/weather`,
  resourceType: 'http',
  method: 'GET',
  toolName: undefined,
  description: 'Current weather for a city',
  priceUnits: 10000,
  trust: 'domain_verified',
  inputExample: { city: 'Lagos' },
  payTo: PAY_TO,
  sellerOwner: PAY_TO,
  listingId: 'listing-weather',
  asset: USDC,
  network: 'stellar:testnet',
  scheme: 'exact',
};

async function seedMission(totalBudgetUnits = 100000): Promise<string> {
  const id = generateId();
  await db.insert(schema.missions).values({
    id,
    name: 'Lagos intelligence brief',
    goal: 'Find current weather for Lagos and explain any gaps.',
    status: 'APPROVED',
    totalBudgetUnits,
    maxPerRequestUnits: totalBudgetUnits,
    spentUnits: 0,
    reservedUnits: 0,
    maxPurchases: 10,
    allowSettledListings: false,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt: nowISO(),
    policyVersion: 1,
  });
  return id;
}

async function seedAttempt(
  missionId: string,
  status: 'SETTLED' | 'DENIED',
  options: { denialCode?: string; transactionHash?: string; amountUnits?: number } = {}
): Promise<string> {
  const id = generateId();
  await db.insert(schema.paymentAttempts).values({
    id,
    missionId,
    requestId: generateId(),
    providerOrigin: SELLER,
    serviceKey: 'weather',
    httpMethod: 'GET',
    route: '/weather',
    resourceUrl: `${SELLER}/weather?city=Lagos`,
    amountUnits: options.amountUnits ?? 10000,
    assetContract: USDC,
    network: 'stellar:testnet',
    scheme: 'exact',
    payToPublicAddress: PAY_TO,
    status,
    denialCode: options.denialCode ?? null,
    transactionHash: options.transactionHash ?? null,
    chainVerified: status === 'SETTLED',
    createdAt: nowISO(),
    updatedAt: nowISO(),
  });
  return id;
}

function activity(name: string, args: Record<string, unknown>) {
  return {
    type: 'tool_call' as const,
    timestamp: nowISO(),
    data: { name, args },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.discover.mockResolvedValue([listing]);
  mocks.search.mockResolvedValue([listing]);
  mocks.approveRecipient.mockResolvedValue(undefined);
  mocks.registerMissionService.mockResolvedValue(undefined);
  mocks.NemotronClient.fromEnv.mockReturnValue({} as any);
});

describe('AI procurement agent', () => {
  it('discovers, selects, and purchases from backend-resolved listings', async () => {
    const missionId = await seedMission();
    const attemptId = await seedAttempt(missionId, 'SETTLED', { transactionHash: TX });

    mocks.executeGuardedPayment.mockResolvedValue({
      success: true,
      paymentAttemptId: attemptId,
      transactionHash: TX,
      responseData: { weather: 'sunny' },
    });
    mocks.executeAgentLoop.mockImplementation(async (_client: unknown, _context: unknown, executeTool: any) => {
      await executeTool('discover_available_services', { query: 'weather Lagos' });
      await executeTool('purchase_service', { serviceKey: 'weather', parameters: { city: 'Lagos' } });
      return {
        success: true,
        report: 'Final report: weather was purchased for Lagos.',
        activityTrace: [activity('purchase_service', { serviceKey: 'weather', parameters: { city: 'Lagos' } })],
      };
    });

    const result = await executeAiMission(missionId);

    expect(result.success).toBe(true);
    expect(result.paymentAttemptIds).toEqual([attemptId]);
    expect(mocks.executeGuardedPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        missionId,
        serviceKey: 'weather',
        httpMethod: 'GET',
        resourceUrl: `${SELLER}/weather?city=Lagos`,
      })
    );
    expect(mocks.approveRecipient).toHaveBeenCalledWith({
      missionId,
      providerOrigin: SELLER,
      publicAddress: PAY_TO,
    });

    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, missionId) });
    expect(mission?.status).toBe('COMPLETED');
    const report = await db.query.reports.findFirst({ where: eq(schema.reports.missionId, missionId) });
    // The model's answer leads; the authoritative receipts section follows.
    expect(report?.bodyMarkdown).toContain('Final report: weather was purchased for Lagos.');
    expect(report?.bodyMarkdown).toContain('## Sources & Payment Receipts');
    expect(report?.bodyMarkdown).toContain(TX);
    expect(report?.bodyMarkdown).toContain('Total authorized budget');
  });

  it('returns policy denials to the model and marks useful work partially completed', async () => {
    const missionId = await seedMission();
    const settledId = await seedAttempt(missionId, 'SETTLED', { transactionHash: TX });
    const deniedId = await seedAttempt(missionId, 'DENIED', {
      denialCode: 'MISSION_BUDGET_EXHAUSTED',
      amountUnits: 10000,
    });

    mocks.executeGuardedPayment
      .mockResolvedValueOnce({
        success: true,
        paymentAttemptId: settledId,
        transactionHash: TX,
        responseData: { weather: 'sunny' },
      })
      .mockImplementationOnce(() => {
        throw new mocks.PolicyDeniedError(
          'MISSION_BUDGET_EXHAUSTED',
          'Budget exhausted',
          deniedId
        );
      });

    let deniedResult: any;
    mocks.executeAgentLoop.mockImplementation(async (_client: unknown, _context: unknown, executeTool: any) => {
      await executeTool('purchase_service', { serviceKey: 'weather', parameters: { city: 'Lagos' } });
      deniedResult = await executeTool('purchase_service', {
        serviceKey: 'weather',
        parameters: { city: 'Lagos' },
      });
      return {
        success: true,
        report: 'Final report: second request was denied after the budget was exhausted.',
        activityTrace: [activity('purchase_service', { serviceKey: 'weather', parameters: { city: 'Lagos' } })],
      };
    });

    const result = await executeAiMission(missionId);

    expect(deniedResult).toEqual(
      expect.objectContaining({
        success: false,
        status: 'denied',
        denialCode: 'MISSION_BUDGET_EXHAUSTED',
        paymentAttemptId: deniedId,
      })
    );
    expect(result.paymentAttemptIds).toEqual([settledId, deniedId]);

    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, missionId) });
    expect(mission?.status).toBe('PARTIALLY_COMPLETED');
    const report = await db.query.reports.findFirst({ where: eq(schema.reports.missionId, missionId) });
    // The raw code stays in the audit record; the explanation is plain language.
    expect(report?.bodyMarkdown).toContain('MISSION_BUDGET_EXHAUSTED');
    expect(report?.bodyMarkdown).toContain('remaining mission budget was insufficient');
    expect(report?.bodyMarkdown).toContain('Signer invoked: no');
    // The denial was returned to the model with a plain-language explanation.
    expect(deniedResult.explanation).toContain('remaining mission budget was insufficient');
  });

  it('stores and returns a Markdown report beginning with # without JSON parse errors', async () => {
    const missionId = await seedMission();
    await seedAttempt(missionId, 'SETTLED', { transactionHash: TX });

    const markdownAnswer = [
      '# Lagos City Intelligence Report',
      '',
      '## Current weather',
      '',
      'Purchased data shows **sunny** conditions in Lagos.',
      '',
      '## Gaps',
      '',
      '- Air quality was not obtained: the budget was insufficient.',
    ].join('\n');

    mocks.executeAgentLoop.mockResolvedValue({
      success: true,
      report: markdownAnswer,
      activityTrace: [],
    });

    const result = await executeAiMission(missionId);
    expect(result.success).toBe(true);

    const report = await db.query.reports.findFirst({ where: eq(schema.reports.missionId, missionId) });
    expect(report?.bodyMarkdown.startsWith('# Lagos City Intelligence Report')).toBe(true);
    // Markdown is text: it must NOT be parseable as the report's JSON envelope,
    // and the envelope API must return it verbatim as a string.
    expect(() => JSON.parse(report!.bodyMarkdown)).toThrow();

    const { getReportEnvelopeByMission } = await import('../reports/index.js');
    const envelope = await getReportEnvelopeByMission(missionId);
    expect(envelope?.format).toBe('markdown');
    expect(typeof envelope?.content).toBe('string');
    expect(envelope?.content.startsWith('# Lagos City Intelligence Report')).toBe(true);
    expect(envelope?.content).toContain('## Sources & Payment Receipts');
    expect(envelope?.reportMetadata.paymentReceipts[0]).toEqual(
      expect.objectContaining({
        serviceKey: 'weather',
        status: 'SETTLED',
        transactionHash: TX,
        purchased: true,
      })
    );
  });

  it('fails honestly on provider errors without a deterministic fallback', async () => {
    const missionId = await seedMission();
    mocks.executeAgentLoop.mockResolvedValue({
      success: false,
      report: '',
      activityTrace: [],
      error: 'Nemotron request failed: HTTP 401 invalid key',
    });

    const result = await executeAiMission(missionId);

    expect(result.success).toBe(false);
    expect(result.error).toContain('HTTP 401');
    expect(result.reportId).toBeUndefined();
    expect(mocks.executeGuardedPayment).not.toHaveBeenCalled();

    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, missionId) });
    expect(mission?.status).toBe('FAILED');
  });
});
