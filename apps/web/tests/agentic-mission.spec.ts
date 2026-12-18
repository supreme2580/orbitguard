import { expect, test } from '@playwright/test';
import {
  E2E_KEY,
  MARKDOWN_REPORT,
  USER_PROMPT,
  VERIFIED_TX,
  initialState,
  mockApi,
} from './helpers';

const MISSION_ID = 'mission-e2e';

/**
 * Browser-level proof of the simplified agentic flow. The API is fully mocked:
 * no NVIDIA key leaves the browser except on the explicit validate/run actions,
 * no network calls reach Rail402 or NVIDIA, and no payment is attempted. The
 * transaction hash is a previously verified Testnet settlement used as a
 * fixture — not a fabricated hash.
 */
test('create → approve → run → readable activity → purchased data → markdown report', async ({
  page,
}) => {
  const state = initialState(MISSION_ID);
  await mockApi(page, MISSION_ID, state);

  // ---- 1. Create mission: default NVIDIA key UX ----
  await page.goto('/missions/new');
  await expect(page.getByRole('heading', { name: 'Create mission' })).toBeVisible();

  // The OrbitGuard key is selected by default with no interaction required.
  await expect(
    page.getByText("Use OrbitGuard's NVIDIA API key").first()
  ).toBeVisible();
  await expect(page.getByText('Selected', { exact: true }).first()).toBeVisible();
  // The personal key input is NOT exposed by default.
  await expect(page.locator('#userApiKey')).toHaveCount(0);

  // Prompt isolation: the default prompt must not contain internal agent
  // instructions (the old bug appended "Explain what you could not obtain…").
  const promptValue = await page.locator('#goal').inputValue();
  expect(promptValue).not.toContain('Explain what you could not obtain');
  expect(promptValue.trim().length).toBeGreaterThan(10);

  // Secondary expandable option reveals the masked input.
  await page.getByRole('button', { name: 'Have your own NVIDIA API key?' }).click();
  await expect(page.locator('#userApiKey')).toBeVisible();
  await expect(page.locator('#userApiKey')).toHaveAttribute('type', 'password');

  await page.locator('#userApiKey').fill(E2E_KEY);
  await page.getByRole('button', { name: 'Validate connection' }).click();
  await expect(page.getByText('Connection validated')).toBeVisible();
  await expect(page.getByText('Your NVIDIA API key (this browser tab)')).toBeVisible();

  // Clear way back to the default key.
  await page.getByRole('button', { name: 'Use OrbitGuard default key' }).click();
  await expect(page.locator('#userApiKey')).toHaveCount(0);
  await expect(page.getByText("OrbitGuard's configured NVIDIA key")).toBeVisible();

  // Re-select the personal key so the session-key path is exercised.
  await page.getByRole('button', { name: 'Have your own NVIDIA API key?' }).click();
  await page.locator('#userApiKey').fill(E2E_KEY);
  await page.getByRole('button', { name: 'Validate connection' }).click();
  await expect(page.getByText('Connection validated')).toBeVisible();

  // Enter the exact user prompt and create.
  await page.locator('#goal').fill(USER_PROMPT);
  await page.getByRole('button', { name: 'Create mission' }).click();

  await expect(page).toHaveURL(new RegExp(`/missions/${MISSION_ID}/approval$`));
  // The create payload contains ONLY the user's mission fields — never a key.
  expect(Object.keys(state.createBody ?? {}).sort()).toEqual([
    'expiryMinutes',
    'goal',
    'totalBudgetUsdc',
  ]);
  expect(state.createBody).not.toHaveProperty('userLlmApiKey');
  expect(JSON.stringify(state.createBody)).not.toContain(E2E_KEY);
  expect(
    await page.evaluate((id) => sessionStorage.getItem(`orbitguard:nvidia-key:${id}`), MISSION_ID)
  ).toBe(E2E_KEY);

  // ---- 2. Approval: exact user prompt + plain-language protection copy ----
  await expect(page.getByRole('heading', { name: /Lagos city brief/ })).toBeVisible();
  await expect(page.getByText('Your mission (as you wrote it)')).toBeVisible();
  await expect(page.getByText(USER_PROMPT, { exact: true })).toBeVisible();
  // Internal instructions must never leak into the approval view.
  await expect(page.getByText('Explain what you could not obtain')).toHaveCount(0);
  await expect(page.getByText('Your spending protection')).toBeVisible();
  await expect(
    page.getByText(/blocked before payment signing/i).first()
  ).toBeVisible();
  await expect(
    page.getByText(/never sends payments on\s*Mainnet/i).first()
  ).toBeVisible();
  // Old technical jargon is gone.
  await expect(page.getByText('Pre-signing policy enforcement')).toHaveCount(0);

  await page.getByRole('button', { name: 'Approve mission' }).click();
  await expect(page).toHaveURL(new RegExp(`/missions/${MISSION_ID}$`));

  // ---- 3. Run: session key + demo wallet payer ----
  await expect(page.getByText('Approved', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Run mission' }).click();
  await expect.poll(() => state.runBody?.userLlmApiKey).toBe(E2E_KEY);
  expect(state.runBody?.paymentWallet).toBe('demo');

  // ---- 4. Live activity: readable tool cards, no blank reasoning ----
  await expect(page.getByText('Live Agent Activity')).toBeVisible();
  for (const text of [
    'Purchase requested',
    'Retrieve current weather conditions for the requested city.',
    'OrbitGuard approved this purchase',
    'OrbitGuard blocked this purchase',
    'Payment settled on-chain',
  ]) {
    const event = page.getByText(text).first();
    await event.scrollIntoViewIfNeeded();
    await expect(event).toBeVisible();
  }
  // Parameters are rendered as readable rows, not JSON-escaped strings.
  await expect(page.getByText('City', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Lagos', { exact: true }).first()).toBeVisible();
  // The raw escaped-argument presentation is gone from the primary view.
  await expect(page.getByText('purchase_service(')).toHaveCount(0);
  // Plain-language denial, with the code only inside technical details.
  await expect(
    page.getByText(/remaining mission budget was insufficient/i).first()
  ).toBeVisible();

  // ---- 5. Purchased Information: the actual paid data ----
  await expect(page.getByRole('heading', { name: 'Purchased Information' })).toBeVisible();
  await expect(page.getByText('Temperature', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('21', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Sunny', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Lagos', { exact: true }).first()).toBeVisible();
  // Only the settled purchase shows a payload; the denied one shows none.
  await expect(page.getByText('Paid: 0.001 USDC').first()).toBeVisible();

  // ---- 6. Report: rendered Markdown, no JSON parse errors ----
  await expect(page.getByText('Research report available')).toBeVisible();
  await page.getByRole('button', { name: 'View report' }).click();
  await expect(page.getByRole('heading', { name: 'Lagos City Intelligence Report' })).toBeVisible();
  await expect(page.getByText(/sunny conditions in Lagos at 21°C/)).toBeVisible();
  await expect(page.getByText('Unexpected token')).toHaveCount(0);
  // Raw markdown source is not dumped as a <pre> blob.
  await expect(page.locator('pre', { hasText: '# Lagos City Intelligence Report' })).toHaveCount(0);

  // ---- 7. Markdown download: verify the actual file contents ----
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Markdown' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`orbitguard-report-${MISSION_ID}.md`);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream ?? []) chunks.push(chunk);
  const content = Buffer.concat(chunks).toString('utf-8');
  expect(content.startsWith('# Lagos City Intelligence Report')).toBe(true);
  expect(content).toContain('## Sources & Payment Receipts');
  expect(content).toContain(VERIFIED_TX);
  expect(content).toContain('Budget Summary');
  expect(() => JSON.parse(content)).toThrow(); // it is text, not JSON

  // ---- 8. No horizontal overflow at this viewport ----
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(1);
});

test('report markdown beginning with # is never JSON-parsed anywhere in the flow', async ({
  page,
}) => {
  const state = initialState(MISSION_ID);
  state.reportReady = true;
  state.missionStatus = 'COMPLETED';
  await mockApi(page, MISSION_ID, state);

  await page.goto(`/missions/${MISSION_ID}`);
  await page.getByRole('button', { name: 'View report' }).click();

  // The heading renders as an element, the raw text never appears in a <pre>,
  // and no JSON parse error is shown.
  await expect(page.getByRole('heading', { name: 'Lagos City Intelligence Report' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Current weather' })).toBeVisible();
  await expect(page.getByText('Unexpected token')).toHaveCount(0);
  expect(MARKDOWN_REPORT.startsWith('#')).toBe(true);
});
