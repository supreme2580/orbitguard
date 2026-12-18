import type { Page, Route } from '@playwright/test';

/**
 * Shared E2E API mocks. Every /api route is mocked: no NVIDIA key leaves the
 * browser except on explicit validate/run actions, no network calls reach
 * Rail402 or NVIDIA, and no payment is attempted. The transaction hash below is
 * a previously verified Testnet settlement used as a fixture — not fabricated.
 */

export const E2E_KEY = 'nvapi-e2e-placeholder-not-a-real-key';
export const VERIFIED_TX = '46524e876028e362cf000ea546bf45fad3db2395e803da5abe7a0e393a813d4f';
export const DEMO_WALLET = 'GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE';
export const PERSONAL_WALLET = 'GCONNECTEDPERSONALWALLETADDRESSXXXXXXXXXXXXXXXXXXXXXXX';

export const USER_PROMPT =
  'Prepare a Lagos city intelligence report using current weather and air-quality information.';

export const MARKDOWN_REPORT = [
  '# Lagos City Intelligence Report',
  '',
  '## Current weather',
  '',
  'Purchased data from the **weather** service shows sunny conditions in Lagos at 21°C.',
  '',
  '## Air quality',
  '',
  '- OrbitGuard blocked the air-quality purchase: the remaining budget was insufficient.',
  '- I therefore cannot provide a verified current air-quality reading.',
  '',
  '## Provenance',
  '',
  'Weather figures come from the purchased service payload; the air-quality gap is explained by a policy denial.',
].join('\n');

/**
 * The authoritative receipts appendix the backend appends to the model's
 * answer before storing it. The stored/downloaded report body is the model
 * answer PLUS this appendix — mirroring the real generateAiReport output.
 */
export const RECEIPTS_APPENDIX = [
  '---',
  '',
  '## Sources & Payment Receipts',
  '',
  '_Recorded by OrbitGuard from the actual payment ledger. Amounts, settlement statuses, and transaction hashes below are authoritative — they are not model-generated._',
  '',
  '### 1. weather — purchased',
  '',
  '- **Resource:** `https://demo.rail402.dev/weather?city=Lagos`',
  '- **Interface:** HTTP GET',
  '- **Amount paid:** 0.0010000 USDC (Stellar Testnet)',
  '- **Settlement:** confirmed on-chain (ledger 6286706)',
  `- **Transaction:** [\`${VERIFIED_TX}\`](https://stellar.expert/explorer/testnet/tx/${VERIFIED_TX})`,
  '',
  '### Attempts that did not result in a purchase',
  '',
  '1. **air_quality** — denied before payment (Budget exhausted, code `MISSION_BUDGET_EXHAUSTED`). OrbitGuard prevented this purchase because the remaining mission budget was insufficient. Requested amount: 0.0010000 USDC. Signer invoked: no. Transaction: none.',
  '',
  '## Budget Summary',
  '',
  '- Total authorized budget: 0.0100000 USDC',
  '- Actual settled spend: 0.0010000 USDC',
  '- Reserved (unconsumed): 0.0000000 USDC',
  '- Remaining available: 0.0090000 USDC',
  '- Successful purchases: 1',
  '- Denied purchases: 1',
].join('\n');

export const MARKDOWN_FULL = `${MARKDOWN_REPORT}\n\n${RECEIPTS_APPENDIX}`;

export interface MockState {
  missionStatus: string;
  reportReady: boolean;
  personalWalletConnected: boolean;
  createBody: Record<string, unknown> | null;
  runBody: Record<string, unknown> | null;
  patchBodies: Array<Record<string, unknown>>;
  connectBody: Record<string, unknown> | null;
  signCompleteBodies: Array<Record<string, unknown>>;
  signRequests: Array<Record<string, unknown>>;
  patchedIds: string[];
}

export function initialState(missionId: string): MockState {
  return {
    missionStatus: 'DRAFT',
    reportReady: false,
    personalWalletConnected: false,
    createBody: null,
    runBody: null,
    patchBodies: [],
    connectBody: null,
    signCompleteBodies: [],
    signRequests: [],
    patchedIds: [],
  };
}

export const MISSION_ID_FALLBACK = 'mission-e2e';

function missionFixture(id: string, state: MockState) {
  const now = new Date().toISOString();
  const attempts = state.reportReady
    ? [
        {
          id: 'attempt-e2e',
          missionId: id,
          serviceKey: 'weather',
          httpMethod: 'GET',
          route: '/weather?city=Lagos',
          resourceUrl: 'https://demo.rail402.dev/weather?city=Lagos',
          amountUnits: 10000,
          amountUsdc: '0.0010000',
          status: 'SETTLED',
          denialCode: null,
          denialExplanation: null,
          transactionHash: VERIFIED_TX,
          chainVerified: true,
          chainLedger: 6286706,
          responsePayload: { location: 'Lagos', temperature: 21, conditions: 'Sunny', unit: 'C' },
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'attempt-denied',
          missionId: id,
          serviceKey: 'air_quality',
          httpMethod: 'GET',
          route: '/air-quality?city=Lagos',
          resourceUrl: 'https://demo.rail402.dev/air-quality?city=Lagos',
          amountUnits: 10000,
          amountUsdc: '0.0010000',
          status: 'DENIED',
          denialCode: 'MISSION_BUDGET_EXHAUSTED',
          denialExplanation:
            "OrbitGuard prevented this purchase because the remaining mission budget was insufficient to cover the seller's actual charge.",
          transactionHash: null,
          chainVerified: null,
          chainLedger: null,
          responsePayload: null,
          createdAt: now,
          updatedAt: now,
        },
      ]
    : [];

  return {
    id,
    name: 'Lagos city brief',
    goal: USER_PROMPT,
    status: state.missionStatus,
    totalBudgetUnits: 100000,
    spentUnits: state.reportReady ? 10000 : 0,
    reservedUnits: 0,
    totalBudgetUsdc: '0.0100000',
    spentUsdc: state.reportReady ? '0.0010000' : '0.0000000',
    paymentWallet: state.personalWalletConnected ? 'personal' : 'demo',
    paymentWalletAddress: state.personalWalletConnected ? PERSONAL_WALLET : null,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt: now,
    services: [],
    approvedRecipients: [],
    paymentAttempts: attempts,
    reportId: state.reportReady ? 'report-e2e' : null,
    report: state.reportReady ? { id: 'report-e2e', title: 'Lagos city brief' } : null,
  };
}

function activityFixture(state: MockState) {
  const now = new Date().toISOString();
  if (!state.reportReady) return { items: [] };
  return {
    items: [
      {
        id: 'evt-1',
        type: 'model_start',
        status: 'SUCCESS',
        timestamp: now,
        metadata: { model: 'nvidia/nemotron-3-ultra-550b-a55b', provider: 'NVIDIA' },
      },
      {
        id: 'evt-2',
        type: 'tool_call',
        status: 'INFO',
        timestamp: now,
        metadata: {
          name: 'purchase_service',
          args: { serviceKey: 'weather', parameters: { city: 'Lagos' } },
          rationale: 'Retrieve current weather conditions for the requested city.',
        },
      },
      {
        id: 'evt-3',
        type: 'policy_decision',
        status: 'SUCCESS',
        timestamp: now,
        metadata: {
          serviceKey: 'weather',
          status: 'settled',
          explanation:
            'The purchase completed: OrbitGuard verified the payment on Stellar Testnet and received the data.',
          amountUnits: 10000,
          transactionHash: VERIFIED_TX,
          payer: 'demo',
        },
      },
      {
        id: 'evt-4',
        type: 'settlement',
        status: 'SUCCESS',
        timestamp: now,
        metadata: {
          serviceKey: 'weather',
          transactionHash: VERIFIED_TX,
          amountUnits: 10000,
          chainVerified: true,
        },
      },
      {
        id: 'evt-5',
        type: 'policy_decision',
        status: 'DENIED',
        timestamp: now,
        metadata: {
          serviceKey: 'air_quality',
          status: 'denied',
          denialCode: 'MISSION_BUDGET_EXHAUSTED',
          explanation:
            "OrbitGuard prevented this purchase because the remaining mission budget was insufficient to cover the seller's actual charge.",
          amountUnits: 10000,
        },
      },
      {
        id: 'evt-6',
        type: 'report_generation',
        status: 'SUCCESS',
        timestamp: now,
        metadata: {},
      },
    ],
  };
}

function reportFixture(state: MockState) {
  return {
    format: 'markdown',
    content: MARKDOWN_FULL,
    reportMetadata: {
      id: 'report-e2e',
      missionId: MISSION_ID_FALLBACK,
      title: 'Lagos city brief',
      summary: 'AI mission: 1 settled, 1 denied',
      agentMode: 'ai_assisted',
      createdAt: new Date().toISOString(),
      sources: [],
      paymentReceipts: [
        {
          serviceKey: 'weather',
          resource: 'https://demo.rail402.dev/weather?city=Lagos',
          interface: 'HTTP GET',
          amountUsdc: '0.0010000',
          status: 'SETTLED',
          chainVerified: true,
          chainLedger: 6286706,
          denialCode: null,
          denialExplanation: null,
          transactionHash: VERIFIED_TX,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${VERIFIED_TX}`,
          purchased: true,
        },
      ],
      budget: {
        totalUsdc: '0.0100000',
        spentUsdc: '0.0010000',
        reservedUsdc: '0.0000000',
        remainingUsdc: '0.0090000',
        settledCount: 1,
        deniedCount: 1,
        uncertainCount: 0,
      },
    },
  };
}

/** Install the full /api mock surface for a mission id. */
export async function mockApi(page: Page, missionId: string, state: MockState): Promise<void> {
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/api/wallet') {
      return json({
        configured: true,
        publicAddress: DEMO_WALLET,
        usdcBalance: '230.7548648',
        usdcBalanceUnits: 2307548648,
        balancesAvailable: true,
        hasTrustline: true,
        xlmBalance: '9999.0000000',
      });
    }

    if (path === '/api/wallet/personal') {
      if (!state.personalWalletConnected) return json({ connected: false });
      return json({
        connected: true,
        publicKey: PERSONAL_WALLET,
        network: 'TESTNET',
        networkPassphrase: 'Test SDF Network ; September 2015',
        usdcBalance: '12.3400000',
        usdcBalanceUnits: 123400000,
        balancesAvailable: true,
        hasTrustline: true,
        xlmBalance: '9999.0000000',
        testnetOnly: true,
      });
    }

    if (path === '/api/wallet/personal/connect' && method === 'POST') {
      state.connectBody = request.postDataJSON() as Record<string, unknown>;
      state.personalWalletConnected = true;
      return json({
        connected: true,
        publicKey: state.connectBody.publicKey,
        network: state.connectBody.network,
        usdcBalance: '12.3400000',
        usdcBalanceUnits: 123400000,
        balancesAvailable: true,
        hasTrustline: true,
        xlmBalance: '9999.0000000',
      });
    }

    if (path === '/api/wallet/personal/disconnect' && method === 'POST') {
      state.personalWalletConnected = false;
      return json({ connected: false });
    }

    if (path === '/api/wallet/sign-requests') {
      return json({ items: state.signRequests, timeoutMs: 180000 });
    }

    if (path.startsWith('/api/wallet/sign-requests/') && path.endsWith('/complete') && method === 'POST') {
      state.signCompleteBodies.push(request.postDataJSON() as Record<string, unknown>);
      state.signRequests = [];
      return json({ completed: true });
    }

    if (path === '/api/network') {
      return json({
        network: 'stellar:testnet',
        rpcUrl: 'https://soroban-testnet.stellar.org',
        horizonUrl: 'https://horizon-testnet.stellar.org',
        testnetOnly: true,
      });
    }

    if (path === '/api/ai/provider') {
      return json({
        provider: 'NVIDIA',
        model: 'nvidia/nemotron-3-ultra-550b-a55b',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        defaultProviderAvailable: true,
        defaultProviderConfigured: true,
        notice: 'E2E mock provider.',
        budgetNotice: 'Inference usage is separate from USDC purchases.',
      });
    }

    if (path === '/api/ai/validate-key' && method === 'POST') {
      return json({ valid: true, model: 'nvidia/nemotron-3-ultra-550b-a55b' });
    }

    if (path === '/api/services' || path.startsWith('/api/services/search')) {
      return json({
        marketplace: 'Rail402 Bazaar',
        network: 'stellar:testnet',
        query: null,
        services: [
          {
            serviceKey: 'weather',
            resourceUrl: 'https://demo.rail402.dev/weather',
            resourceType: 'http',
            method: 'GET',
            description: 'Current weather for a city',
            priceUnits: 10000,
            asset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
            network: 'stellar:testnet',
            scheme: 'exact',
            payTo: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
            sellerOwner: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
            trust: 'domain_verified',
            settlements: 12,
            listingId: 'listing-1',
            listingVersion: 1,
          },
        ],
        count: 1,
        checkedAt: new Date().toISOString(),
      });
    }

    if (path === '/api/activity') {
      return json({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 });
    }

    if (path === '/api/missions/summary') {
      return json({ testnetUsdcBalance: '230.7548648', activeMissions: 0, totalMissions: 1 });
    }

    if (path === '/api/missions' && method === 'GET') {
      return json({
        items: [missionFixture(missionId, state)],
        total: 1,
        page: 1,
        pageSize: 20,
        totalPages: 1,
      });
    }

    if (path === '/api/missions' && method === 'POST') {
      state.createBody = request.postDataJSON() as Record<string, unknown>;
      state.missionStatus = 'DRAFT';
      return json({ missionId, status: 'DRAFT' }, 201);
    }

    if (path === `/api/missions/${missionId}` && method === 'GET') {
      return json(missionFixture(missionId, state));
    }

    if (path === `/api/missions/${missionId}` && method === 'PATCH') {
      state.patchBodies.push(request.postDataJSON() as Record<string, unknown>);
      state.patchedIds.push(missionId);
      return json({ success: true });
    }

    if (path === `/api/missions/${missionId}/approve` && method === 'POST') {
      state.missionStatus = 'APPROVED';
      return json({ success: true, status: 'APPROVED' });
    }

    if (path === `/api/missions/${missionId}/run` && method === 'POST') {
      state.runBody = request.postDataJSON() as Record<string, unknown>;
      state.missionStatus = 'COMPLETED';
      state.reportReady = true;
      return json({
        success: true,
        status: 'COMPLETED',
        reportId: 'report-e2e',
        paymentAttemptIds: ['attempt-e2e'],
        error: null,
        activityTrace: [],
        runId: 'run-e2e',
      });
    }

    if (path === `/api/missions/${missionId}/activity`) {
      return json(activityFixture(state));
    }

    if (path === `/api/missions/${missionId}/report`) {
      if (!state.reportReady) {
        return json(
          { error: { code: 'NOT_FOUND', message: 'Report not found', recoverable: false } },
          404
        );
      }
      const url = new URL(request.url());
      if (url.searchParams.get('format') === 'markdown') {
        return route.fulfill({
          status: 200,
          contentType: 'text/markdown; charset=utf-8',
          body: MARKDOWN_FULL,
        });
      }
      return json(reportFixture(state));
    }

    return json(
      { error: { code: 'E2E_UNMOCKED', message: `Unmocked ${method} ${path}`, recoverable: false } },
      404
    );
  });
}
