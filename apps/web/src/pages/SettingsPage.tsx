import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle, Loader2, Shield, Key, ExternalLink, Copy } from 'lucide-react';
import { useWalletStore } from '../hooks/useWalletStore';
import { networkApi } from '../lib/api';

export function SettingsPage() {
  const { connected, publicAddress, usdcBalance, hasTrustline, xlmBalance, fetchWallet } = useWalletStore();
  const wallet = { connected, publicAddress, usdcBalance, hasTrustline, xlmBalance };
  const [network, setNetwork] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  
  useEffect(() => {
    loadNetwork();
    fetchWallet();
  }, [fetchWallet]);
  
  async function loadNetwork() {
    try {
      setLoading(true);
      const data = await networkApi.get();
      setNetwork(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load network info');
    } finally {
      setLoading(false);
    }
  }
  
  function copyToClipboard(text: string, key: string) {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  }
  
  if (loading && !network) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="page-header">
          <span className="page-eyebrow">WORKSPACE / SETTINGS</span>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Testnet configuration and setup status.</p>
        </div>
        <div className="skeleton h-80" />
      </div>
    );
  }
  
  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="page-header">
        <span className="page-eyebrow">WORKSPACE / SETTINGS</span>
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle">Testnet configuration and setup status.</p>
      </div>
      
      {/* Network Status */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Network Configuration</h3>
        
        {loading ? (
          <div className="flex items-center gap-3">
            <Loader2 className="w-5 h-5 animate-spin text-accent" />
            <span className="text-text-secondary">Loading...</span>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
              <Shield className="w-5 h-5 text-accent" />
              <div>
                <p className="font-medium text-text">Stellar Network</p>
                <p className="text-sm text-text-secondary">{network?.network || 'stellar:testnet'}</p>
              </div>
              <span className="ml-auto badge badge-success">Testnet Only</span>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 bg-surface-raised rounded-control">
                <p className="text-xs text-text-secondary">RPC Endpoint</p>
                <p className="text-sm font-mono text-text truncate">{network?.rpcUrl || 'https://soroban-testnet.stellar.org'}</p>
              </div>
              <div className="p-3 bg-surface-raised rounded-control">
                <p className="text-xs text-text-secondary">Horizon Endpoint</p>
                <p className="text-sm font-mono text-text truncate">{network?.horizonUrl || 'https://horizon-testnet.stellar.org'}</p>
              </div>
            </div>
            
            <div className="p-3 bg-danger/5 border border-danger/20 rounded-control">
              <div className="flex items-center gap-2 text-danger">
                <AlertCircle className="w-5 h-5" />
                <span className="font-medium">Testnet Only</span>
              </div>
              <p className="text-sm text-text-secondary mt-1">
                This application only operates on Stellar Testnet. Mainnet is rejected at the code level.
                Testnet assets have no real-world value.
              </p>
            </div>
          </>
        )}
      </div>
      
      {/* Wallet Setup */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Testnet Wallet Setup</h3>
        
        <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
          <Key className={`w-6 h-6 ${wallet.connected ? 'text-success' : 'text-warning'}`} />
          <div className="flex-1">
            <p className="font-medium text-text">Payer Wallet</p>
            <p className="text-sm text-text-secondary">
              {wallet.connected ? 'Connected' : 'Needs setup'}
            </p>
          </div>
          <span className={`badge ${wallet.connected ? 'badge-success' : 'badge-warning'}`}>
            {wallet.connected ? 'Connected' : 'Needs Setup'}
          </span>
        </div>
        
        {wallet.publicAddress && (
          <div className="space-y-3">
            <div className="p-3 bg-surface-raised rounded-control">
              <div className="flex items-center justify-between">
                <p className="text-xs text-text-secondary">Public Address</p>
                <button
                  onClick={() => copyToClipboard(wallet.publicAddress!, 'address')}
                  className="btn-ghost text-sm"
                >
                  {copied === 'address' ? (
                    <CheckCircle className="w-4 h-4 text-success" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
              <code className="truncate-address tabular-nums text-sm break-all">{wallet.publicAddress}</code>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3 bg-surface rounded-control">
                <p className="text-xs text-text-secondary">USDC Balance</p>
                <p className="tabular-nums text-lg font-semibold text-text">{wallet.usdcBalance || 'Unavailable'}</p>
              </div>
              <div className="p-3 bg-surface rounded-control">
                <p className="text-xs text-text-secondary">Trustline</p>
                <p className="flex items-center gap-1">
                  {wallet.hasTrustline ? (
                    <>
                      <CheckCircle className="w-4 h-4 text-success" />
                      <span className="text-success text-sm">Active</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-warning" />
                      <span className="text-warning text-sm">Missing</span>
                    </>
                  )}
                </p>
              </div>
              <div className="p-3 bg-surface rounded-control">
                <p className="text-xs text-text-secondary">XLM Balance</p>
                <p className="tabular-nums text-lg font-semibold text-text">{wallet.xlmBalance || 'Unavailable'}</p>
              </div>
            </div>
            
            <div className="flex gap-2">
              <a
                href={`https://stellar.expert/explorer/testnet/account/${wallet.publicAddress}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary"
              >
                <ExternalLink className="w-4 h-4" />
                View on Explorer
              </a>
              <a
                href="https://friendbot.stellar.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-ghost"
              >
                Get Testnet XLM (Friendbot)
              </a>
              <a
                href="https://faucet.circle.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-ghost"
              >
                Get Testnet USDC (Circle Faucet)
              </a>
            </div>
          </div>
        )}
      </div>
      
      {/* Setup Instructions */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Manual Setup Instructions</h3>
        
        <div className="space-y-4 text-sm">
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="font-medium text-text mb-2">1. Create a dedicated testnet account</p>
            <p className="text-text-secondary">Run <code className="bg-surface px-1 rounded">pnpm setup:testnet</code> to generate a keypair and save it to <code className="bg-surface px-1 rounded">.env</code>.</p>
          </div>
          
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="font-medium text-text mb-2">2. Fund with Friendbot (XLM)</p>
            <p className="text-text-secondary">Visit <a href="https://friendbot.stellar.org/" target="_blank" rel="noopener noreferrer" className="text-accent">friendbot.stellar.org</a> and enter your public key (G...).</p>
          </div>
          
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="font-medium text-text mb-2">3. Add USDC Trustline</p>
            <p className="text-text-secondary">The setup script can add this automatically, or use Stellar Laboratory with issuer <code className="bg-surface px-1 rounded">GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5</code>.</p>
          </div>
          
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="font-medium text-text mb-2">4. Get Testnet USDC from Circle Faucet</p>
            <p className="text-text-secondary">Visit <a href="https://faucet.circle.com/" target="_blank" rel="noopener noreferrer" className="text-accent">faucet.circle.com</a>, select "Stellar Testnet", enter your public key, and complete the CAPTCHA.</p>
          </div>
          
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="font-medium text-text mb-2">5. Verify</p>
            <p className="text-text-secondary">Run <code className="bg-surface px-1 rounded">pnpm setup:testnet</code> to verify all components are ready.</p>
          </div>
        </div>
      </div>
      
      {/* Security Notice */}
      <div className="panel p-5 border-warning/30 bg-warning/5">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-warning mt-0.5" />
          <div>
            <p className="font-medium text-text">Security Reminder</p>
            <ul className="text-sm text-text-secondary mt-2 space-y-1 list-disc list-inside">
              <li>Never share your <code className="bg-surface px-1 rounded">STELLAR_SECRET_KEY</code> (starts with S...)</li>
              <li>The secret key never leaves the backend server</li>
              <li>Frontend only receives the public address (G...)</li>
              <li>This is a hackathon prototype — testnet tokens have no real value</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
