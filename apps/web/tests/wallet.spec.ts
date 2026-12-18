import { expect, test } from '@playwright/test';
import {
  PERSONAL_WALLET,
  VERIFIED_TX,
  initialState,
  mockApi,
} from './helpers';

const MISSION_ID = 'mission-wallet';

/**
 * Mock wallet provider installed before the app loads (no real extension).
 * The mock network is read live from localStorage so tests can switch it
 * without depending on init-script execution order across reloads.
 */
const WALLET_INIT = `
  window.__mockSignedCalls = [];
  window.__orbitguardWalletProvider = {
    isConnected: async () => ({ isConnected: true }),
    requestAccess: async () => ({ address: '${PERSONAL_WALLET}' }),
    getAddress: async () => ({ address: '${PERSONAL_WALLET}' }),
    getNetwork: async () =>
      localStorage.getItem('__mockWalletNetwork') === 'TESTNET'
        ? { network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015' }
        : { network: 'PUBLIC', networkPassphrase: 'Public Global Stellar Network ; September 2015' },
    signAuthEntry: async (entryXdr, opts) => {
      window.__mockSignedCalls.push({ entryXdr, opts });
      return { signedAuthEntry: 'SIGNED_AUTH_ENTRY_XDR', signerAddress: '${PERSONAL_WALLET}' };
    },
    disconnect: async () => ({}),
  };
`;

test('personal wallet: wrong network refused, Testnet connect works, purchases use the selected payer', async ({
  page,
}) => {
  const state = initialState(MISSION_ID);
  await mockApi(page, MISSION_ID, state);
  await page.addInitScript(WALLET_INIT);

  // ---- Settings: connect with a PUBLIC-network wallet is refused ----
  await page.goto('/settings');
  // Scope to <main>: on mobile the sidebar copy is off-canvas and not clickable.
  const settingsConnect = page
    .locator('main')
    .getByRole('button', { name: 'Connect my Stellar wallet' });
  await settingsConnect.click();
  await expect(page.getByText(/not on Stellar Testnet/i).first()).toBeVisible();
  await expect(page.getByText('Not connected')).toBeVisible();
  // The server was never asked to bind a non-Testnet wallet.
  expect(state.connectBody).toBeNull();

  // ---- Switch the mock wallet to Testnet, then connect ----
  await page.evaluate(() => {
    localStorage.setItem('__mockWalletNetwork', 'TESTNET');
  });
  await settingsConnect.click();
  await expect(page.getByRole('heading', { name: 'Payment Wallet' })).toBeVisible();
  await expect(page.getByText('Connected', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(PERSONAL_WALLET).first()).toBeVisible();
  await expect(page.getByText('Stellar Testnet', { exact: true }).first()).toBeVisible();
  expect(state.connectBody).toMatchObject({
    publicKey: PERSONAL_WALLET,
    network: 'TESTNET',
  });
  // No secret material is sent to the server.
  expect(JSON.stringify(state.connectBody)).not.toMatch(/S[A-Za-z0-9]{55,}/);

  // ---- Mission detail: personal payer is used for the run ----
  // Seed the persisted payer preference the way the store would.
  await page.evaluate(() => {
    localStorage.setItem(
      'orbitguard-wallet',
      JSON.stringify({ state: { payerMode: 'personal' }, version: 0 })
    );
  });

  state.missionStatus = 'APPROVED';
  state.reportReady = false;
  await page.goto(`/missions/${MISSION_ID}`);
  await expect(page.getByText(/Pays from:/)).toBeVisible();

  await page.getByRole('button', { name: 'Run mission' }).click();
  await expect.poll(() => state.runBody?.paymentWallet).toBe('personal');

  // ---- Signing modal: the wallet signs ONLY the backend-authorized preimage ----
  state.missionStatus = 'RUNNING';
  state.signRequests = [
    {
      id: 'sign-req-1',
      missionId: MISSION_ID,
      walletAddress: PERSONAL_WALLET,
      authEntryXdr: 'BASE64_PREIMAGE_FROM_BACKEND',
      networkPassphrase: 'Test SDF Network ; September 2015',
      address: PERSONAL_WALLET,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 120000).toISOString(),
      description: 'Purchase "weather" — OrbitGuard has validated the seller\'s payment request.',
    },
  ];

  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Wallet signature required' })).toBeVisible();
  await expect(page.getByText('BASE64_PREIMAGE_FROM_BACKEND')).toHaveCount(0); // preimage is never dumped raw
  await expect(page.getByText(/Purchase "weather"/)).toBeVisible();

  await page.getByRole('button', { name: 'Sign in wallet' }).click();
  await expect.poll(() => state.signCompleteBodies.length).toBe(1);
  expect(state.signCompleteBodies[0]).toEqual({
    signedAuthEntry: 'SIGNED_AUTH_ENTRY_XDR',
  });
  const signedCalls = await page.evaluate(() => window.__mockSignedCalls);
  expect(signedCalls[0]).toMatchObject({
    entryXdr: 'BASE64_PREIMAGE_FROM_BACKEND',
    opts: { networkPassphrase: 'Test SDF Network ; September 2015', address: PERSONAL_WALLET },
  });

  // ---- Reject path ----
  state.missionStatus = 'RUNNING';
  state.signRequests = [
    {
      id: 'sign-req-2',
      missionId: MISSION_ID,
      walletAddress: PERSONAL_WALLET,
      authEntryXdr: 'SECOND_PREIMAGE',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 120000).toISOString(),
      description: 'Purchase "air_quality"',
    },
  ];
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Wallet signature required' })).toBeVisible();
  await page.getByRole('button', { name: 'Reject' }).click();
  await expect
    .poll(() => state.signCompleteBodies.some((b) => typeof b.error === 'string'))
    .toBe(true);
});

test('personal wallet signing refuses when the wallet switched to a non-Testnet network', async ({
  page,
}) => {
  const state = initialState(MISSION_ID);
  await mockApi(page, MISSION_ID, state);
  await page.addInitScript(WALLET_INIT);
  // Seed the payer preference via an init script: localStorage is only
  // accessible once the page is on the app origin.
  await page.addInitScript(() => {
    localStorage.setItem(
      'orbitguard-wallet',
      JSON.stringify({ state: { payerMode: 'personal' }, version: 0 })
    );
    localStorage.setItem('__mockWalletNetwork', 'PUBLIC');
  });
  state.missionStatus = 'RUNNING';
  state.signRequests = [
    {
      id: 'sign-req-3',
      missionId: MISSION_ID,
      walletAddress: PERSONAL_WALLET,
      authEntryXdr: 'PREIMAGE',
      networkPassphrase: 'Test SDF Network ; September 2015',
      address: PERSONAL_WALLET,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 120000).toISOString(),
      description: 'Purchase "weather"',
    },
  ];

  await page.goto(`/missions/${MISSION_ID}`);
  await expect(page.getByRole('dialog', { name: 'Wallet signature required' })).toBeVisible();

  // The mock wallet is on PUBLIC: signing must be refused, never performed.
  await page.getByRole('button', { name: 'Sign in wallet' }).click();
  await expect
    .poll(() => state.signCompleteBodies.some((b) => /not on Stellar Testnet/i.test(String(b.error ?? ''))))
    .toBe(true);
  const signedCalls = await page.evaluate(() => window.__mockSignedCalls);
  expect(signedCalls).toHaveLength(0);
});

test('settlement links point at the Stellar Expert Testnet explorer', async ({ page }) => {
  const state = initialState(MISSION_ID);
  state.reportReady = true;
  state.missionStatus = 'COMPLETED';
  await mockApi(page, MISSION_ID, state);

  await page.goto(`/missions/${MISSION_ID}`);
  const link = page.getByRole('link', { name: new RegExp(VERIFIED_TX.slice(0, 12)) }).first();
  await expect(link).toHaveAttribute('href', `https://stellar.expert/explorer/testnet/tx/${VERIFIED_TX}`);
});
