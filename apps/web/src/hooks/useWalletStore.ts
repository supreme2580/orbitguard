import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  getWalletProvider,
  STELLAR_TESTNET_NETWORK,
} from '../lib/walletProvider';
import { API_BASE } from '../lib/api';

export interface PersonalWalletState {
  connected: boolean;
  publicKey: string | null;
  network: string | null;
  usdcBalance: string | null;
  usdcBalanceUnits: number;
  balancesAvailable: boolean;
  hasTrustline: boolean;
  xlmBalance: string | null;
  loading: boolean;
  error: string | null;
}

interface WalletState {
  // Demo wallet (backend-configured OrbitGuard payer)
  connected: boolean;
  publicAddress: string | null;
  /** Formatted USDC balance; null when Horizon could not be read. */
  usdcBalance: string | null;
  usdcBalanceUnits: number;
  /** True only when balances were actually read from the chain. */
  balancesAvailable: boolean;
  hasTrustline: boolean;
  /** Formatted XLM balance; null when Horizon could not be read. */
  xlmBalance: string | null;
  loading: boolean;
  error: string | null;
  fetchWallet: () => Promise<void>;

  // Payment wallet selection: which account actually funds mission purchases
  payerMode: 'demo' | 'personal';
  setPayerMode: (mode: 'demo' | 'personal') => void;

  // Personal (connected) wallet — public data only; the extension holds keys
  personal: PersonalWalletState;
  personalConnecting: boolean;
  connectPersonalWallet: () => Promise<{ ok: boolean; message?: string }>;
  disconnectPersonalWallet: () => Promise<void>;
  refreshPersonalWallet: () => Promise<void>;
}

const initialPersonal: PersonalWalletState = {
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
};

export const useWalletStore = create<WalletState>()(
  persist(
    (set) => ({
      connected: false,
      publicAddress: null,
      usdcBalance: null,
      usdcBalanceUnits: 0,
      balancesAvailable: false,
      hasTrustline: false,
      xlmBalance: null,
      loading: false,
      error: null,

      fetchWallet: async () => {
        set({ loading: true, error: null });
        try {
          const response = await fetch(`${API_BASE}/wallet`);
          if (!response.ok) throw new Error('Failed to fetch wallet');

          const data = await response.json();
          set({
            connected: data.configured,
            publicAddress: data.publicAddress,
            usdcBalance: data.usdcBalance ?? null,
            usdcBalanceUnits: Number(data.usdcBalanceUnits || 0),
            balancesAvailable: Boolean(data.balancesAvailable),
            hasTrustline: data.hasTrustline,
            xlmBalance: data.xlmBalance ?? null,
            loading: false,
          });
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : 'Failed to fetch wallet',
            connected: false,
          });
        }
      },

      payerMode: 'demo',
      setPayerMode: (mode) => set({ payerMode: mode }),

      personal: initialPersonal,
      personalConnecting: false,

      connectPersonalWallet: async () => {
        set((s) => ({
          personalConnecting: true,
          personal: { ...s.personal, error: null },
        }));
        try {
          const provider = await getWalletProvider();
          if (!provider) {
            const message =
              'No Stellar wallet extension detected. Install Varial (formerly Freighter) to connect a personal wallet.';
            set((s) => ({
              personalConnecting: false,
              personal: { ...s.personal, error: message },
            }));
            return { ok: false, message };
          }

          // The extension SDK can hang waiting for an extension that is not
          // there; check availability explicitly before requesting access.
          const installed = await provider.isConnected();
          if (!installed?.isConnected) {
            const message =
              'No Stellar wallet extension detected. Install Varial (formerly Freighter) to connect a personal wallet.';
            set((s) => ({
              personalConnecting: false,
              personal: { ...s.personal, error: message },
            }));
            return { ok: false, message };
          }

          const access = await provider.requestAccess();
          if (access.error || !access.address) {
            const message = access.error?.message ?? 'Wallet access was not granted.';
            set((s) => ({
              personalConnecting: false,
              personal: { ...s.personal, error: message },
            }));
            return { ok: false, message };
          }

          // Verify the wallet's ACTUAL active network before enabling anything.
          const network = await provider.getNetwork();
          if (network.error || network.network !== STELLAR_TESTNET_NETWORK) {
            const message =
              'Your wallet is not on Stellar Testnet. Open your wallet extension and switch the network to Testnet manually — OrbitGuard cannot switch it for you, and purchasing stays disabled on any other network.';
            set((s) => ({
              personalConnecting: false,
              personal: {
                ...s.personal,
                publicKey: access.address!,
                network: network.network ?? null,
                error: message,
              },
            }));
            return { ok: false, message };
          }

          // Bind the PUBLIC key + network to this server session. No secret
          // material is sent, stored, or logged.
          const response = await fetch(`${API_BASE}/wallet/personal/connect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              publicKey: access.address,
              network: network.network,
              networkPassphrase: network.networkPassphrase,
            }),
          });
          const data = await response.json();
          if (!response.ok) {
            const message = data?.error?.message ?? 'Wallet connection failed.';
            set((s) => ({
              personalConnecting: false,
              personal: { ...s.personal, error: message },
            }));
            return { ok: false, message };
          }

          set({
            personalConnecting: false,
            personal: {
              connected: true,
              publicKey: data.publicKey,
              network: data.network,
              usdcBalance: data.usdcBalance ?? null,
              usdcBalanceUnits: Number(data.usdcBalanceUnits || 0),
              balancesAvailable: Boolean(data.balancesAvailable),
              hasTrustline: Boolean(data.hasTrustline),
              xlmBalance: data.xlmBalance ?? null,
              loading: false,
              error: null,
            },
            payerMode: 'personal',
          });
          return { ok: true };
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Wallet connection failed.';
          set((s) => ({
            personalConnecting: false,
            personal: { ...s.personal, error: message },
          }));
          return { ok: false, message };
        }
      },

      disconnectPersonalWallet: async () => {
        try {
          await fetch(`${API_BASE}/wallet/personal/disconnect`, {
            method: 'POST',
            credentials: 'include',
          });
        } catch {
          // Best effort; local state clears regardless.
        }
        const provider = await getWalletProvider();
        if (provider) {
          try {
            await provider.disconnect();
          } catch {
            // Extension may already be disconnected.
          }
        }
        set({ personal: { ...initialPersonal }, payerMode: 'demo' });
      },

      refreshPersonalWallet: async () => {
        try {
          const response = await fetch(`${API_BASE}/wallet/personal`, {
            credentials: 'include',
          });
          if (!response.ok) return;
          const data = await response.json();
          if (!data.connected) {
            set({ personal: { ...initialPersonal } });
            return;
          }
          set({
            personal: {
              connected: true,
              publicKey: data.publicKey,
              network: data.network,
              usdcBalance: data.usdcBalance ?? null,
              usdcBalanceUnits: Number(data.usdcBalanceUnits || 0),
              balancesAvailable: Boolean(data.balancesAvailable),
              hasTrustline: Boolean(data.hasTrustline),
              xlmBalance: data.xlmBalance ?? null,
              loading: false,
              error: null,
            },
          });
        } catch {
          // Keep the last known state; the next poll retries.
        }
      },
    }),
    {
      name: 'orbitguard-wallet',
      // Only the payer-mode preference persists. Wallet balances and personal
      // connection state are session data, re-read from the server.
      partialize: (state) => ({
        payerMode: state.payerMode,
      }),
    }
  )
);
