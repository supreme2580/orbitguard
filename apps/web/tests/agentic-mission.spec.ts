import { expect, test } from '@playwright/test';

/**
 * Browser-level proof of the simplified agentic flow. The API is fully mocked:
 * no NVIDIA key leaves the browser except on the explicit validate/run actions,
 * no network calls reach Rail402, and no payment is attempted. The transaction
 * hash below is a previously verified Testnet settlement used as a fixture —
 * not a fabricated hash.
 */
const E2E_KEY = 'nvapi-e2e-placeholder-not-a-real-key';
const VERIFIED_TX = '46524e876028e362cf000ea546bf45fad3db2395e803da5abe7a0e393a813d4f';
const MISSION_ID = 'mission-e2e';
const now = new Date().toISOString();

test('create → approve → run → live audit and report', async ({ page }) => {
  let status = 'DRAFT';
  let reportReady = false;
  let createBody: Record<string, unknown> | null = null;
  let runBody: Record<string, unknown> | null = null;

  const mission = {
    id: MISSION_ID,
    name: 'Lagos city brief',
    goal: 'Find current weather for Lagos and explain any gaps.',
    status,
    totalBudgetUnits: 10000,
    spentUnits: 1000,
    reservedUnits: 0,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt: now,
    services: [],
    approvedRecipients: [],
    paymentAttempts: [],
    report: null,
  };

  const settledAttempt = {
    id: 'attempt-e2e',
    serviceKey: 'weather',
    httpMethod: 'GET',
    route: '/weather?city=Lagos',
    resourceUrl: `https://demo.rail402.dev/weather?city=Lagos`,
    amountUnits: 1000,
    status: 'SETTLED',
    denialCode: null,
    transactionHash: VERIFIED_TX,
    createdAt: now,
  };

  const activityItems = [
    {
      id: 'evt-1',
      type: 'tool_call',
      status: 'INFO',
      timestamp: now,
      metadata: {
        name: 'discover_available_services',
        args: { query: 'weather Lagos' },
      },
    },
    {
      id: 'evt-2',
      type: 'policy_decision',
      status: 'SETTLED',
      timestamp: now,
      metadata: {
        serviceKey: 'weather',
        status: 'settled',
        amountUnits: 1000,
        transactionHash: VERIFIED_TX,
      },
    },
    {
      id: 'evt-3',
      type: 'settlement',
      status: 'SUCCESS',
      timestamp: now,
      metadata: {
        serviceKey: 'weather',
        transactionHash: VERIFIED_TX,
        amountUnits: 1000,
        chainVerified: true,
      },
    },
  ];

  const report = {
    id: 'report-e2e',
    summary: 'AI mission completed with 1 settled purchase.',
    bodyMarkdown: [
      '## Validated Tool Calls',
      '',
      '1. `purchase_service` — args: `{"serviceKey":"weather","parameters":{"city":"Lagos"}}`',
      '',
      '## Limitations',
      '',
      '- Only the settled weather resource is cited.',
    ].join('\n'),
    sources: [
      {
        title: 'weather purchased resource',
        url: 'https://demo.rail402.dev/weather?city=Lagos',
        sourceDomain: 'demo.rail402.dev',
        transactionHash: VERIFIED_TX,
      },
    ],
  };

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (path === '/api/wallet') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          configured: true,
          publicAddress: 'GCUD33K2KNFI65MUZRE3GBSQ4J6TRTMOXYFAMDXMOZIDL72FM3ZOVMKE',
          usdcBalance: '230.7548648',
          usdcBalanceUnits: 230754864800,
          balancesAvailable: true,
          hasTrustline: true,
        }),
      });
    }

    if (path === '/api/ai/provider') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          provider: 'NVIDIA',
          model: 'nvidia/nemotron-3-ultra-550b-a55b',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          defaultProviderAvailable: false,
          defaultProviderConfigured: false,
          notice: 'Bring your own NVIDIA key for this test.',
          budgetNotice: 'Inference usage is separate from USDC purchases.',
        }),
      });
    }

    if (path === '/api/ai/validate-key' && method === 'POST') {
      expect(request.postDataJSON()).toMatchObject({ apiKey: E2E_KEY });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ valid: true, model: 'nvidia/nemotron-3-ultra-550b-a55b' }),
      });
    }

    if (path === '/api/services' || path.startsWith('/api/services/search')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ services: [], count: 0, network: 'stellar:testnet' }),
      });
    }

    if (path === '/api/missions/summary') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ testnetUsdcBalance: '230.7548648', activeMissions: 0, totalMissions: 1 }),
      });
    }

    if (path === '/api/missions' && method === 'POST') {
      createBody = request.postDataJSON() as Record<string, unknown>;
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ missionId: MISSION_ID, status: 'DRAFT' }),
      });
    }

    if (path === `/api/missions/${MISSION_ID}/approve` && method === 'POST') {
      status = 'APPROVED';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, status }),
      });
    }

    if (path === `/api/missions/${MISSION_ID}/run` && method === 'POST') {
      runBody = request.postDataJSON() as Record<string, unknown>;
      status = 'COMPLETED';
      reportReady = true;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          status,
          reportId: 'report-e2e',
          paymentAttemptIds: ['attempt-e2e'],
          error: null,
          activityTrace: activityItems,
          runId: 'run-e2e',
        }),
      });
    }

    if (path === `/api/missions/${MISSION_ID}/activity`) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: reportReady ? activityItems : [] }),
      });
    }

    if (path === `/api/missions/${MISSION_ID}/report`) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(report),
      });
    }

    if (path === `/api/missions/${MISSION_ID}` && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...mission,
          status,
          paymentAttempts: reportReady ? [settledAttempt] : [],
          report: reportReady ? { id: 'report-e2e' } : null,
        }),
      });
    }

    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'E2E_UNMOCKED', message: `Unmocked ${method} ${path}` } }),
    });
  });

  await page.goto('/missions/new');
  await expect(page.getByRole('heading', { name: 'Create mission' })).toBeVisible();

  await page.locator('#userApiKey').fill(E2E_KEY);
  await page.getByRole('button', { name: 'Validate connection' }).click();
  await expect(page.getByText('Connection validated')).toBeVisible();

  await page.getByRole('button', { name: 'Create mission' }).click();
  await expect(page).toHaveURL(/\/missions\/mission-e2e\/approval$/);
  expect(Object.keys(createBody ?? {}).sort()).toEqual(['expiryMinutes', 'goal', 'totalBudgetUsdc']);
  expect(createBody).not.toHaveProperty('userLlmApiKey');
  expect(
    await page.evaluate(() => sessionStorage.getItem('orbitguard:nvidia-key:mission-e2e'))
  ).toBe(E2E_KEY);

  await expect(page.getByRole('heading', { name: /Lagos city brief/ })).toBeVisible();
  await expect(page.getByText('The AI agent will discover and choose')).toBeVisible();
  await page.getByRole('button', { name: 'Approve mission' }).click();
  await expect(page).toHaveURL(/\/missions\/mission-e2e$/);

  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Run mission' }).click();
  await expect.poll(() => runBody?.userLlmApiKey).toBe(E2E_KEY);

  await expect(page.getByText('Live Agent Activity')).toBeVisible();
  for (const text of [
    'Nemotron called',
    'OrbitGuard policy: SETTLED',
    'Payment settled on-chain',
    'Research report available',
  ]) {
    const event = page.getByText(text);
    await event.scrollIntoViewIfNeeded();
    await expect(event).toBeVisible();
  }
  await expect(page.getByText('weather', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'View report' }).click();
  await page.getByText('Validated Tool Calls').scrollIntoViewIfNeeded();
  await expect(page.getByText('Validated Tool Calls')).toBeVisible();
  await expect(page.getByText(/Only the settled weather resource is cited/)).toBeVisible();

  // 390px mobile projects must not introduce horizontal scrolling.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(1);
});
