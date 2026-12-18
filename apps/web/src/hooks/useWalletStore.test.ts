/**
 * Wallet store tests.
 *
 * The wallet store is the frontend's view of the server-side testnet wallet.
 * These tests prove it starts in a safe disconnected state, populates from
 * /api/wallet, and fails safe (disconnected + error) when the API is down.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useWalletStore } from './useWalletStore';
import {
  setWalletProviderMockForTests,
  setWalletUnavailableForTests,
  type WalletProvider,
} from '../lib/walletProvider';

const TESTNET_ADDRESS = 'GCONNECTEDPERSONALWALLETADDRESSXXXXXXXXXXXXXXXXXXXXXXX';

function mockProvider(overrides: Partial<WalletProvider> = {}): WalletProvider {
  return {
    isConnected: async () => ({ isConnected: true }),
    requestAccess: async () => ({ address: TESTNET_ADDRESS }),
    getAddress: async () => ({ address: TESTNET_ADDRESS }),
    getNetwork: async () => ({ network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015' }),
    signAuthEntry: async () => ({ signedAuthEntry: null, signerAddress: TESTNET_ADDRESS }),
    disconnect: async () => ({}),
    ...overrides,
  };
}

const SAMPLE_WALLET = {
  configured: true,
  publicAddress: 'GAXK4BYIYE5NN6LCCHPF6H7P7O5XPNDGT4XJESNZVEQVXR56ZREEEJWE',
  usdcBalance: '233.9500000',
  usdcBalanceUnits: 2339500000,
  balancesAvailable: true,
  hasTrustline: true,
  xlmBalance: '9899.9900000',
};

describe('useWalletStore', () => {
  beforeEach(() => {
    useWalletStore.setState({
      connected: false,
      publicAddress: null,
      usdcBalance: null,
      usdcBalanceUnits: 0,
      balancesAvailable: false,
      hasTrustline: false,
      xlmBalance: null,
      loading: false,
      error: null,
      personal: {
        connected: false,
        publicKey: null,
        network: null,
        usdcBalance: null,
        usdcBalanceUnits: 0,
        balancesAvailable: false,
        hasTrustline: false,
        xlmBalance: null,
        loading: false,
        error: null,
      },
      personalConnecting: false,
      payerMode: 'demo',
    });
    setWalletProviderMockForTests(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setWalletProviderMockForTests(null);
  });

  it('starts disconnected with zero balances', () => {
    const state = useWalletStore.getState();
    expect(state.connected).toBe(false);
    expect(state.usdcBalanceUnits).toBe(0);
    expect(state.hasTrustline).toBe(false);
    expect(state.error).toBeNull();
  });

  it('fetchWallet populates state from /api/wallet', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => SAMPLE_WALLET,
    }));
    vi.stubGlobal('fetch', fetchMock);

    await useWalletStore.getState().fetchWallet();

    const state = useWalletStore.getState();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(state.connected).toBe(true);
    expect(state.publicAddress).toBe(SAMPLE_WALLET.publicAddress);
    expect(state.usdcBalanceUnits).toBe(SAMPLE_WALLET.usdcBalanceUnits);
    expect(state.hasTrustline).toBe(true);
    expect(state.loading).toBe(false);
    expect(state.error).toBeNull();
  });

  it('fetchWallet keeps balances null when the chain read is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          configured: true,
          publicAddress: 'GTESTPUBLICADDRESSXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
          usdcBalance: null,
          usdcBalanceUnits: 0,
          balancesAvailable: false,
          hasTrustline: true,
          xlmBalance: null,
        }),
      }))
    );

    await useWalletStore.getState().fetchWallet();

    const state = useWalletStore.getState();
    // Never masquerade an unread balance as 0.00.
    expect(state.usdcBalance).toBeNull();
    expect(state.xlmBalance).toBeNull();
    expect(state.balancesAvailable).toBe(false);
  });

  it('fetchWallet fails safe (disconnected + error) when the API errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false }))
    );

    await useWalletStore.getState().fetchWallet();

    const state = useWalletStore.getState();
    expect(state.connected).toBe(false);
    expect(state.loading).toBe(false);
    expect(state.error).toBeTruthy();
  });

  it('fetchWallet fails safe when the network throws', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      })
    );

    await useWalletStore.getState().fetchWallet();

    const state = useWalletStore.getState();
    expect(state.connected).toBe(false);
    expect(state.error).toContain('network down');
  });
});

describe('personal wallet connection', () => {
  beforeEach(() => {
    useWalletStore.setState({ payerMode: 'demo' });
    setWalletProviderMockForTests(null);
    setWalletUnavailableForTests(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setWalletProviderMockForTests(null);
    setWalletUnavailableForTests(false);
  });

  it('reports a clear error when no wallet extension is available', async () => {
    setWalletUnavailableForTests(true);
    const result = await useWalletStore.getState().connectPersonalWallet();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('wallet extension');
    expect(useWalletStore.getState().personal.connected).toBe(false);
  });

  it('reports a clear error when the extension reports itself disconnected', async () => {
    setWalletProviderMockForTests(mockProvider({ isConnected: async () => ({ isConnected: false }) }));
    const result = await useWalletStore.getState().connectPersonalWallet();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('wallet extension');
  });

  it('refuses to connect when the wallet is not on Testnet', async () => {
    setWalletProviderMockForTests(
      mockProvider({
        getNetwork: async () => ({ network: 'PUBLIC', networkPassphrase: 'Public Global Stellar Network ; September 2015' }),
      })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    );

    const result = await useWalletStore.getState().connectPersonalWallet();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('Stellar Testnet');
    const state = useWalletStore.getState();
    expect(state.personal.connected).toBe(false);
    // The server is never asked to bind a non-Testnet wallet.
    expect(state.payerMode).toBe('demo');
  });

  it('connects a Testnet wallet, binds it to the session, and selects it as payer', async () => {
    setWalletProviderMockForTests(mockProvider());
    const fetchMock = vi.fn(async (url: unknown, _init?: unknown) => {
      if (String(url).includes('/wallet/personal/connect')) {
        return {
          ok: true,
          json: async () => ({
            connected: true,
            publicKey: TESTNET_ADDRESS,
            network: 'TESTNET',
            usdcBalance: '12.3400000',
            usdcBalanceUnits: 123400000,
            balancesAvailable: true,
            hasTrustline: true,
            xlmBalance: '9999.0',
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await useWalletStore.getState().connectPersonalWallet();
    expect(result.ok).toBe(true);

    const state = useWalletStore.getState();
    expect(state.personal.connected).toBe(true);
    expect(state.personal.publicKey).toBe(TESTNET_ADDRESS);
    expect(state.personal.usdcBalance).toBe('12.3400000');
    expect(state.personal.hasTrustline).toBe(true);
    expect(state.payerMode).toBe('personal');

    // Only public data is sent to the server — never a secret.
    const connectCall = fetchMock.mock.calls.find((c) => String(c[0]).includes('/connect'));
    const body = JSON.parse(((connectCall?.[1] as { body?: string })?.body ?? '{}'));
    expect(body.publicKey).toBe(TESTNET_ADDRESS);
    expect(body.network).toBe('TESTNET');
    expect(JSON.stringify(body)).not.toMatch(/S[A-Za-z0-9]{55,}/);
  });
});