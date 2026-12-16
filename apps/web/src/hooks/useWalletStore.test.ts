/**
 * Wallet store tests.
 *
 * The wallet store is the frontend's view of the server-side testnet wallet.
 * These tests prove it starts in a safe disconnected state, populates from
 * /api/wallet, and fails safe (disconnected + error) when the API is down.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useWalletStore } from './useWalletStore';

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
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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