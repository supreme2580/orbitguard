import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle, Loader2, Shield, Key, ExternalLink, Copy, Wallet, Unplug } from 'lucide-react';
import { useWalletStore } from '../hooks/useWalletStore';
import { networkApi } from '../lib/api';

export function SettingsPage() {
  const {
    connected,
    publicAddress,
    usdcBalance,
    hasTrustline,
    xlmBalance,
    fetchWallet,
    payerMode,
    setPayerMode,
    personal,
    personalConnecting,
    connectPersonalWallet,
    disconnectPersonalWallet,
    refreshPersonalWallet,
  } = useWalletStore();
  const wallet = { connected, publicAddress, usdcBalance, hasTrustline, xlmBalance };
  const [network, setNetwork] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    loadNetwork();
    fetchWallet();
    refreshPersonalWallet();
  }, [fetchWallet, refreshPersonalWallet]);
  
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
      
      {/* Payment Wallet */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2 flex items-center gap-2">
          <Wallet className="w-5 h-5 text-accent" />
          Payment Wallet
        </h3>
        <p className="text-sm text-text-secondary">
          Choose which account actually funds mission purchases. The selected wallet is bound to each
          mission run and shown on the mission page. OrbitGuard checks every seller payment before any
          signature happens — with either wallet.
        </p>

        {/* Demo wallet */}
        <div
          className={`p-4 rounded-control border space-y-3 ${
            payerMode === 'demo' ? 'border-accent/40 bg-accent/5' : 'border-border'
          }`}
        >
          <div className="flex items-center gap-3">
            <Key className={`w-6 h-6 shrink-0 ${wallet.connected ? 'text-success' : 'text-warning'}`} />
            <div className="flex-1 min-w-0">
              <p className="font-medium text-text">OrbitGuard demo wallet</p>
              <p className="text-sm text-text-secondary">
                The project&apos;s Testnet payer. Signed automatically server-side after mission approval.
              </p>
            </div>
            <span className={`badge shrink-0 ${wallet.connected ? 'badge-success' : 'badge-warning'}`}>
              {wallet.connected ? 'Available' : 'Needs Setup'}
            </span>
          </div>
          {wallet.publicAddress && (
            <div className="p-3 bg-surface-raised rounded-control">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-text-secondary">Public Address</p>
                <button
                  onClick={() => copyToClipboard(wallet.publicAddress!, 'address')}
                  className="btn-ghost text-sm shrink-0"
                  aria-label="Copy demo wallet address"
                >
                  {copied === 'address' ? (
                    <CheckCircle className="w-4 h-4 text-success" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
              <code className="truncate-address tabular-nums text-sm break-all">{wallet.publicAddress}</code>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
                <div className="p-2 bg-surface rounded-control">
                  <p className="text-xs text-text-secondary">USDC Balance</p>
                  <p className="tabular-nums text-base font-semibold text-text">{wallet.usdcBalance || 'Unavailable'}</p>
                </div>
                <div className="p-2 bg-surface rounded-control">
                  <p className="text-xs text-text-secondary">Trustline</p>
                  <p className="flex items-center gap-1">
                    {wallet.hasTrustline ? (
                      <><CheckCircle className="w-4 h-4 text-success" /><span className="text-success text-sm">Active</span></>
                    ) : (
                      <><AlertCircle className="w-4 h-4 text-warning" /><span className="text-warning text-sm">Missing</span></>
                    )}
                  </p>
                </div>
                <div className="p-2 bg-surface rounded-control">
                  <p className="text-xs text-text-secondary">XLM Balance</p>
                  <p className="tabular-nums text-base font-semibold text-text">{wallet.xlmBalance || 'Unavailable'}</p>
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            className={`btn w-full ${payerMode === 'demo' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPayerMode('demo')}
            aria-pressed={payerMode === 'demo'}
          >
            {payerMode === 'demo' ? 'Using OrbitGuard demo wallet' : 'Use OrbitGuard demo wallet'}
          </button>
        </div>

        {/* Personal wallet */}
        <div
          className={`p-4 rounded-control border space-y-3 ${
            payerMode === 'personal' && personal.connected ? 'border-accent/40 bg-accent/5' : 'border-border'
          }`}
        >
          <div className="flex items-center gap-3">
            <Wallet className={`w-6 h-6 shrink-0 ${personal.connected ? 'text-success' : 'text-text-muted'}`} />
            <div className="flex-1 min-w-0">
              <p className="font-medium text-text">My Stellar wallet</p>
              <p className="text-sm text-text-secondary">
                Connect a Testnet wallet (Varial / Freighter). Each purchase asks your wallet to sign the
                exact payment OrbitGuard has already approved — your keys never leave the extension.
              </p>
            </div>
            <span className={`badge shrink-0 ${personal.connected ? 'badge-success' : 'badge-neutral'}`}>
              {personal.connected ? 'Connected' : 'Not connected'}
            </span>
          </div>

          {personal.connected && personal.publicKey && (
            <div className="p-3 bg-surface-raised rounded-control space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-text-secondary">Public Address</p>
                <button
                  onClick={() => copyToClipboard(personal.publicKey!, 'personal')}
                  className="btn-ghost text-sm shrink-0"
                  aria-label="Copy wallet address"
                >
                  {copied === 'personal' ? (
                    <CheckCircle className="w-4 h-4 text-success" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
              <code className="truncate-address tabular-nums text-sm break-all">{personal.publicKey}</code>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-2 bg-surface rounded-control">
                  <p className="text-xs text-text-secondary">Network</p>
                  <p className="text-sm text-success flex items-center gap-1">
                    <CheckCircle className="w-4 h-4" /> {personal.network === 'TESTNET' ? 'Stellar Testnet' : personal.network}
                  </p>
                </div>
                <div className="p-2 bg-surface rounded-control">
                  <p className="text-xs text-text-secondary">USDC Balance</p>
                  <p className="tabular-nums text-base font-semibold text-text">{personal.usdcBalance || 'Unavailable'}</p>
                </div>
                <div className="p-2 bg-surface rounded-control">
                  <p className="text-xs text-text-secondary">USDC Trustline</p>
                  <p className="flex items-center gap-1">
                    {personal.hasTrustline ? (
                      <><CheckCircle className="w-4 h-4 text-success" /><span className="text-success text-sm">Active</span></>
                    ) : (
                      <><AlertCircle className="w-4 h-4 text-warning" /><span className="text-warning text-sm">Missing</span></>
                    )}
                  </p>
                </div>
              </div>
              {!personal.hasTrustline && (
                <p className="text-xs text-warning break-words">
                  This wallet has no Testnet USDC trustline yet. Add one (issuer{' '}
                  <code className="bg-surface px-1 rounded break-all">GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5</code>)
                  and fund it from the Circle faucet before purchasing.
                </p>
              )}
            </div>
          )}

          {personal.error && (
            <p className="text-sm text-warning break-words" role="alert">{personal.error}</p>
          )}

          <div className="flex flex-wrap gap-2">
            {personal.connected ? (
              <>
                <button
                  type="button"
                  className={`btn flex-1 ${payerMode === 'personal' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setPayerMode('personal')}
                  aria-pressed={payerMode === 'personal'}
                >
                  {payerMode === 'personal' ? 'Using my wallet' : 'Use my wallet for purchases'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => void disconnectPersonalWallet()}
                >
                  <Unplug className="w-4 h-4" /> Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-secondary flex-1"
                disabled={personalConnecting}
                onClick={() => void connectPersonalWallet()}
              >
                {personalConnecting ? (
                  <><Loader2 className="w-4 h-4 animate-spin" /> Connecting...</>
                ) : (
                  <><Wallet className="w-4 h-4" /> Connect my Stellar wallet</>
                )}
              </button>
            )}
          </div>

          <p className="text-xs text-text-muted">
            Automatic network switching is not available in the wallet API: if your wallet is not on
            Testnet, switch it manually in the extension. OrbitGuard re-checks the network before every
            signature and refuses Mainnet.
          </p>
        </div>
      </div>

      {/* Demo Wallet Setup */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Demo Wallet Setup</h3>

        {wallet.publicAddress && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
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
            <p className="text-text-secondary break-words">The setup script can add this automatically, or use Stellar Laboratory with issuer <code className="bg-surface px-1 rounded break-all">GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5</code>.</p>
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
