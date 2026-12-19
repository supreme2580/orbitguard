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
  status: 'SETTLED' | 'DENIED' | 'UNCERTAIN',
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
    let discoverModelResult: any;
    let purchaseModelResult: any;
    mocks.executeAgentLoop.mockImplementation(async (_client: unknown, _context: unknown, executeTool: any) => {
      discoverModelResult = await executeTool('discover_available_services', { query: 'weather Lagos' });
      purchaseModelResult = await executeTool('purchase_service', { serviceKey: 'weather', parameters: { city: 'Lagos' } });
      return {
        success: true,
        report: 'Final report: weather was purchased for Lagos.',
        activityTrace: [activity('purchase_service', { serviceKey: 'weather', parameters: { city: 'Lagos' } })],
      };
    });

    const result = await executeAiMission(missionId);

    expect(result.success).toBe(true);
    expect(result.paymentAttemptIds).toEqual([attemptId]);

    // ---- Model-facing purchase result: research only, zero financial metadata ----
    expect(purchaseModelResult).toMatchObject({
      outcome: 'purchased',
      serviceKey: 'weather',
      resourceType: 'http',
      requestParameters: { city: 'Lagos' },
      dataRetrieved: true,
      payload: { weather: 'sunny' },
    });
    const purchaseJson = JSON.stringify(purchaseModelResult);
    expect(purchaseJson).not.toContain('paymentAttemptId');
    expect(purchaseJson).not.toContain('transactionHash');
    expect(purchaseJson).not.toContain('amountUnits');
    expect(purchaseJson).not.toContain(TX); // hash never reaches the model
    expect(purchaseJson).not.toContain('10000'); // raw atomic units never reach the model
    expect(purchaseJson).not.toMatch(/USDC/); // no financial figures of any kind
    expect(purchaseModelResult.paymentAttemptId).toBeUndefined();
    expect(purchaseModelResult.transactionHash).toBeUndefined();
    expect(purchaseModelResult.amountUnits).toBeUndefined();

    // ---- Discovery/inspection are sanitized too ----
    expect(discoverModelResult.services[0].listedPriceUsdc).toBe('0.001');
    expect(discoverModelResult.services[0].priceUnits).toBeUndefined();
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

  it('keeps discovery/inspection model-facing shapes free of payment plumbing', async () => {
    const missionId = await seedMission();

    let inspectModelResult: any;
    mocks.executeAgentLoop.mockImplementation(async (_client: unknown, _context: unknown, executeTool: any) => {
      inspectModelResult = await executeTool('inspect_service', { serviceKey: 'weather' });
      return { success: true, report: 'ok: inspected the weather service and answered the mission accordingly.', activityTrace: [] };
    });

    const result = await executeAiMission(missionId);
    expect(result.success).toBe(true);

    expect(inspectModelResult.listedPriceUsdc).toBe('0.001');
    expect(inspectModelResult.priceUnits).toBeUndefined();
    // Payment plumbing is never exposed to the model.
    expect(inspectModelResult.payTo).toBeUndefined();
    expect(inspectModelResult.asset).toBeUndefined();
    expect(inspectModelResult.network).toBeUndefined();
    expect(inspectModelResult.scheme).toBeUndefined();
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

    // The model receives a plain-language denial — never internal codes,
    // attempt ids, atomic amounts, or hashes.
    expect(deniedResult).toMatchObject({
      outcome: 'denied',
      serviceKey: 'weather',
      dataRetrieved: false,
      informationNotObtained: true,
    });
    expect(deniedResult.reason).toContain('remaining mission budget was insufficient');
    expect(deniedResult.nextAction).toContain('Continue with the data already purchased');
    const deniedJson = JSON.stringify(deniedResult);
    expect(deniedJson).not.toContain('MISSION_BUDGET_EXHAUSTED');
    expect(deniedJson).not.toContain(deniedId);
    expect(deniedJson).not.toContain('10000');
    expect(deniedResult.paymentAttemptId).toBeUndefined();
    expect(deniedResult.amountUnits).toBeUndefined();
    expect(deniedResult.transactionHash).toBeUndefined();
    expect(result.paymentAttemptIds).toEqual([settledId, deniedId]);

    const mission = await db.query.missions.findFirst({ where: eq(schema.missions.id, missionId) });
    expect(mission?.status).toBe('PARTIALLY_COMPLETED');
    const report = await db.query.reports.findFirst({ where: eq(schema.reports.missionId, missionId) });
    // The raw code stays in the audit record; the explanation is plain language.
    expect(report?.bodyMarkdown).toContain('MISSION_BUDGET_EXHAUSTED');
    expect(report?.bodyMarkdown).toContain('remaining mission budget was insufficient');
    expect(report?.bodyMarkdown).toContain('Signer invoked: no');
  });

  it('distinguishes provider failures, rejections, and uncertainty in model-facing outcomes', async () => {
    // Provider unavailable -> service_failed (NOT a policy denial).
    const missionA = await seedMission();
    mocks.discover.mockRejectedValue(new Error('network down'));
    let failedResult: any;
    mocks.executeAgentLoop.mockImplementationOnce(async (_c: unknown, _ctx: unknown, executeTool: any) => {
      failedResult = await executeTool('purchase_service', { serviceKey: 'weather', parameters: {} });
      return { success: true, report: 'The marketplace could not be reached, so no data was obtained for this mission.', activityTrace: [] };
    });
    await executeAiMission(missionA);
    expect(failedResult).toMatchObject({
      outcome: 'service_failed',
      dataRetrieved: false,
      informationNotObtained: true,
    });
    expect(failedResult.reason).toContain('marketplace provider');
    expect(JSON.stringify(failedResult)).not.toContain('denied');

    // Policy rejection of the payment destination -> denied, with the plain reason.
    const missionB = await seedMission();
    mocks.discover.mockResolvedValue([listing]);
    const attemptB = await seedAttempt(missionB, 'DENIED', { denialCode: 'RECIPIENT_NOT_APPROVED' });
    mocks.executeGuardedPayment.mockImplementationOnce(() => {
      throw new mocks.PolicyDeniedError('RECIPIENT_NOT_APPROVED', 'Recipient not approved', attemptB);
    });
    let deniedB: any;
    mocks.executeAgentLoop.mockImplementationOnce(async (_c: unknown, _ctx: unknown, executeTool: any) => {
      deniedB = await executeTool('purchase_service', { serviceKey: 'weather', parameters: {} });
      return { success: true, report: 'OrbitGuard rejected the payment destination, so no data was obtained for this mission.', activityTrace: [] };
    });
    await executeAiMission(missionB);
    expect(deniedB).toMatchObject({ outcome: 'denied', dataRetrieved: false, informationNotObtained: true });
    expect(deniedB.reason).toContain('payment security rules');
    expect(JSON.stringify(deniedB)).not.toContain('RECIPIENT_NOT_APPROVED');

    // Uncertain settlement -> settlement_uncertain with a do-not-retry action.
    const missionC = await seedMission();
    mocks.discover.mockResolvedValue([listing]);
    const attemptC = await seedAttempt(missionC, 'UNCERTAIN');
    mocks.executeGuardedPayment.mockImplementationOnce(() => {
      throw new mocks.PaymentStatusUncertainError('Settlement not confirmed on-chain', attemptC);
    });
    let uncertainC: any;
    mocks.executeAgentLoop.mockImplementationOnce(async (_c: unknown, _ctx: unknown, executeTool: any) => {
      uncertainC = await executeTool('purchase_service', { serviceKey: 'weather', parameters: {} });
      return { success: true, report: 'A settlement could not be confirmed, so this mission reports the uncertainty instead of the data.', activityTrace: [] };
    });
    await executeAiMission(missionC);
    expect(uncertainC).toMatchObject({ outcome: 'settlement_uncertain', dataRetrieved: false });
    expect(uncertainC.nextAction).toContain('Do not retry');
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

    // ---- Report composition: model answer first, backend sections after,
    // each authoritative section exactly once, no duplicated financials. ----
    const body = report!.bodyMarkdown;
    const idxAnswer = body.indexOf('# Lagos City Intelligence Report');
    const idxReceipts = body.indexOf('## Sources & Payment Receipts');
    const idxBudget = body.indexOf('## Budget Summary');
    const idxLimits = body.indexOf('## Limitations');
    expect(idxAnswer).toBeGreaterThanOrEqual(0);
    expect(idxAnswer).toBeLessThan(idxReceipts);
    expect(idxReceipts).toBeLessThan(idxBudget);
    expect(idxBudget).toBeLessThan(idxLimits);
    expect(body.split('## Sources & Payment Receipts').length).toBe(2);
    expect(body.split('## Budget Summary').length).toBe(2);
    expect(body.split('## Limitations').length).toBe(2);
    // ---- Financial accuracy: 10,000 atomic units render as 0.001 USDC and
    // the raw unit figure never appears anywhere in the report. ----
    expect(body).toContain('**Amount paid:** 0.001 USDC (Stellar Testnet)');
    expect(body).not.toContain('10000');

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
        amountUsdc: '0.001',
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
