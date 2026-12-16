import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface WalletState {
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
}

const API_BASE = '/api';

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
    }),
    {
      name: 'orbitguard-wallet',
      partialize: (state) => ({
        connected: state.connected,
        publicAddress: state.publicAddress,
        usdcBalance: state.usdcBalance,
        usdcBalanceUnits: state.usdcBalanceUnits,
        balancesAvailable: state.balancesAvailable,
        hasTrustline: state.hasTrustline,
        xlmBalance: state.xlmBalance,
      }),
    }
  )
);
