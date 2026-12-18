/**
 * Stellar Wallet Provider Adapter
 *
 * Thin adapter over @stellar/varial-sdk (the current name of the Freighter
 * extension SDK; @stellar/freighter-api@6 remains compatible). Varial is the
 * officially documented Stellar browser wallet integration and exposes the
 * SEP-43 signing shapes (@stellar/stellar-sdk documents its signTransaction /
 * signAuthEntry callbacks as "Matches ... from Freighter").
 *
 * Security rules:
 *  - Only PUBLIC data crosses this boundary: the wallet's public address and
 *    network. Private keys never leave the extension.
 *  - The wallet is asked to sign ONLY the exact authorization preimage that
 *    OrbitGuard's backend produced after its policy gate approved the payment.
 *    The frontend never chooses recipient, amount, asset, or network.
 *  - Automated tests inject a mock via `window.__orbitguardWalletProvider`
 *    before the app loads; no real wallet or payment is ever touched in tests.
 */

export interface WalletApiError {
  message?: string;
}

export interface WalletProvider {
  isConnected: () => Promise<{ isConnected: boolean } & { error?: WalletApiError }>;
  requestAccess: () => Promise<{ address?: string } & { error?: WalletApiError }>;
  getAddress: () => Promise<{ address?: string } & { error?: WalletApiError }>;
  getNetwork: () => Promise<
    { network?: string; networkPassphrase?: string } & { error?: WalletApiError }
  >;
  signAuthEntry: (
    entryXdr: string,
    opts?: { networkPassphrase?: string; address?: string }
  ) => Promise<
    { signedAuthEntry?: string | null; signerAddress?: string } & { error?: WalletApiError }
  >;
  disconnect: () => Promise<{ error?: WalletApiError }>;
}

const MOCK_HOOK = '__orbitguardWalletProvider';
const UNAVAILABLE_HOOK = '__orbitguardWalletUnavailable';

/** Test/automation hook: inject a mock provider before the app loads. */
export function setWalletProviderMockForTests(mock: WalletProvider | null): void {
  (window as unknown as Record<string, unknown>)[MOCK_HOOK] = mock;
}

/**
 * Test/automation hook: simulate "no wallet extension installed" without
 * importing the real extension SDK (which waits on postMessage in tests).
 */
export function setWalletUnavailableForTests(unavailable: boolean): void {
  (window as unknown as Record<string, unknown>)[UNAVAILABLE_HOOK] = unavailable;
}

async function loadRealProvider(): Promise<WalletProvider> {
  const sdk = await import('@stellar/varial-sdk');
  return {
    isConnected: () => sdk.isConnected() as Promise<{ isConnected: boolean }>,
    requestAccess: () => sdk.requestAccess() as Promise<{ address?: string }>,
    getAddress: () => sdk.getAddress() as Promise<{ address?: string }>,
    getNetwork: () => sdk.getNetwork() as Promise<{ network?: string; networkPassphrase?: string }>,
    signAuthEntry: (entryXdr, opts) =>
      sdk.signAuthEntry(entryXdr, opts) as Promise<{
        signedAuthEntry?: string | null;
        signerAddress?: string;
      }>,
    disconnect: () => sdk.disconnect() as Promise<{ error?: WalletApiError }>,
  };
}

/** Resolve the active provider: test mock when injected, otherwise Varial. */
export async function getWalletProvider(): Promise<WalletProvider | null> {
  const mock = (window as unknown as Record<string, unknown>)[MOCK_HOOK] as
    | WalletProvider
    | undefined;
  if (mock) return mock;
  if ((window as unknown as Record<string, unknown>)[UNAVAILABLE_HOOK] === true) return null;
  try {
    return await loadRealProvider();
  } catch {
    // Extension SDK failed to load (e.g. SSR or blocked extension): report
    // "not installed" rather than crashing.
    return null;
  }
}

/** True when a Stellar wallet extension is available in this browser. */
export async function isWalletAvailable(): Promise<boolean> {
  const provider = await getWalletProvider();
  if (!provider) return false;
  try {
    const result = await provider.isConnected();
    return Boolean(result?.isConnected);
  } catch {
    return false;
  }
}

export const STELLAR_TESTNET_NETWORK = 'TESTNET';
export const STELLAR_TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
