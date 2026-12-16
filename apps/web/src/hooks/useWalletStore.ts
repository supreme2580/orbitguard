import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface WalletState {
  connected: boolean;
  publicAddress: string | null;
  usdcBalance: string;
  usdcBalanceUnits: bigint;
  hasTrustline: boolean;
  xlmBalance: string;
  loading: boolean;
  error: string | null;
  fetchWallet: () => Promise<void>;
}

const API_BASE = '/api';

export const useWalletStore = create<WalletState>()(
  persist(
    (set, get) => ({
      connected: false,
      publicAddress: null,
      usdcBalance: '0.00',
      usdcBalanceUnits: 0n,
      hasTrustline: false,
      xlmBalance: '0.0000000',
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
            usdcBalance: data.usdcBalance || '0.00',
            usdcBalanceUnits: BigInt(data.usdcBalanceUnits || 0),
            hasTrustline: data.hasTrustline,
            xlmBalance: data.xlmBalance || '0.0000000',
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
        usdcBalanceUnits: state.usdcBalanceUnits.toString(),
        hasTrustline: state.hasTrustline,
        xlmBalance: state.xlmBalance,
      }),
    }
  )
);
