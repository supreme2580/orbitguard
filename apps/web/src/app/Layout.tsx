import { Outlet, NavLink, useLocation } from 'react-router-dom';
import { LayoutDashboard, FileText, Server, Activity, Settings, Copy, ChevronRight, Shield } from 'lucide-react';
import { useWalletStore } from '../hooks/useWalletStore';
import { formatUSDC, shortAddress } from '@orbitguard/shared';
import { useEffect } from 'react';

const navigation = [
  { path: '/missions', label: 'Missions', icon: LayoutDashboard },
  { path: '/services', label: 'Services', icon: Server },
  { path: '/activity', label: 'Activity', icon: Activity },
];

export function Layout() {
  const location = useLocation();
  const { wallet, fetchWallet } = useWalletStore();
  
  useEffect(() => {
    fetchWallet();
  }, [fetchWallet]);
  
  return (
    <div className="min-h-screen bg-bg">
      {/* Sidebar */}
      <aside className="sidebar flex flex-col" role="navigation" aria-label="Main navigation">
        {/* Logo/Brand */}
        <div className="flex items-center gap-3 px-5 py-6 border-b border-border">
          <div className="flex items-center gap-2">
            <Shield className="w-6 h-6 text-accent" aria-hidden="true" />
            <span className="text-lg font-semibold text-text">OrbitGuard</span>
          </div>
          <span className="ml-auto px-2 py-0.5 text-xs font-medium text-accent bg-accent/10 border border-accent/20 rounded-control">
            TESTNET
          </span>
        </div>
        
        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" role="nav" aria-label="Main">
          {navigation.map((item) => {
            const isActive = location.pathname.startsWith(item.path);
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-control transition-colors duration-fast ${
                  isActive
                    ? 'bg-accent/10 text-accent border border-accent/20'
                    : 'text-text-secondary hover:bg-surface-raised hover:text-text'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
                <span className="font-medium">{item.label}</span>
                {isActive && <ChevronRight className="w-4 h-4 ml-auto text-accent" aria-hidden="true" />}
              </NavLink>
            );
          })}
        </nav>
        
        {/* Wallet Status */}
        <div className="p-4 border-t border-border space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-text-muted uppercase tracking-wider">Wallet</span>
            <span className={`badge ${wallet.connected ? 'badge-success' : 'badge-warning'}`}>
              {wallet.connected ? 'Connected' : 'Needs Setup'}
            </span>
          </div>
          
          {wallet.publicAddress && (
            <div className="flex items-center gap-2">
              <code className="truncate-address flex-1 tabular-nums">{shortAddress(wallet.publicAddress)}</code>
              <button
                onClick={() => navigator.clipboard.writeText(wallet.publicAddress!)}
                className="btn-ghost p-1.5"
                aria-label="Copy address"
                title="Copy address"
              >
                <Copy className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
          
          <div className="flex items-center justify-between text-sm">
            <span className="text-text-secondary">USDC Balance</span>
            <span className="tabular-nums font-medium text-text">{wallet.usdcBalance || 'Unavailable'}</span>
          </div>
          
          <a
            href={wallet.publicAddress ? `https://stellar.expert/explorer/testnet/account/${wallet.publicAddress}` : '#'}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-ghost w-full justify-start text-xs"
            aria-label="View on Stellar Explorer"
          >
            View on Explorer
          </a>
          
          <p className="text-xs text-text-muted text-center">
            Testnet tokens have no real-world value
          </p>
        </div>
      </aside>
      
      {/* Header */}
      <header className="header" role="banner">
        <div className="flex items-center gap-4">
          <span className="text-xs font-medium text-text-muted uppercase tracking-wider">
            STELLAR TESTNET
          </span>
        </div>
        <div className="flex items-center gap-4">
          <NavLink
            to="/settings"
            className="btn-ghost p-2"
            aria-label="Settings"
          >
            <Settings className="w-5 h-5" aria-hidden="true" />
          </NavLink>
        </div>
      </header>
      
      {/* Main Content */}
      <main className="main-content" role="main">
        <div className="page-container">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
