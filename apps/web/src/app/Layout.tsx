import { Outlet, NavLink, useLocation } from 'react-router-dom';
import { LayoutDashboard, Server, Activity, Settings, Copy, ChevronRight, Shield, Menu, X } from 'lucide-react';
import { useWalletStore } from '../hooks/useWalletStore';
import { shortAddress } from '@orbitguard/shared';
import { useEffect, useState } from 'react';

const navigation = [
  { path: '/missions', label: 'Missions', icon: LayoutDashboard },
  { path: '/services', label: 'Services', icon: Server },
  { path: '/activity', label: 'Activity', icon: Activity },
];

export function Layout() {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { 
    connected, 
    publicAddress, 
    usdcBalance, 
    fetchWallet 
  } = useWalletStore();
  
  useEffect(() => {
    fetchWallet();
  }, [fetchWallet]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);
  
  return (
    <div className="min-h-screen bg-bg">
      {sidebarOpen && (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar: drawer on mobile, fixed rail on desktop */}
      <aside
        className={`sidebar flex flex-col transition-transform duration-fast lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        role="navigation"
        aria-label="Main navigation"
      >
        {/* Logo/Brand */}
        <div className="flex items-center gap-3 px-5 py-6 border-b border-border">
          <div className="flex items-center gap-2">
            <Shield className="w-6 h-6 text-accent" aria-hidden="true" />
            <span className="text-lg font-semibold text-text">OrbitGuard</span>
          </div>
          <span className="ml-auto px-2 py-0.5 text-xs font-medium text-accent bg-accent/10 border border-accent/20 rounded-control">
            TESTNET
          </span>
          <button
            type="button"
            className="btn-ghost p-1.5 lg:hidden"
            aria-label="Close navigation"
            onClick={() => setSidebarOpen(false)}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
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
                onClick={() => setSidebarOpen(false)}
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
            <span className={`badge ${connected ? 'badge-success' : 'badge-warning'}`}>
              {connected ? 'Connected' : 'Needs Setup'}
            </span>
          </div>
          
          {publicAddress && (
            <div className="flex items-center gap-2">
              <code className="truncate-address flex-1 tabular-nums">{shortAddress(publicAddress)}</code>
              <button
                onClick={() => navigator.clipboard.writeText(publicAddress)}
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
            <span className="tabular-nums font-medium text-text">{usdcBalance || 'Unavailable'}</span>
          </div>
          
          <a
            href={publicAddress ? `https://stellar.expert/explorer/testnet/account/${publicAddress}` : '#'}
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
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="btn-ghost p-2 lg:hidden"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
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
      <main className="main-content lg:pl-sidebar" role="main">
        <div className="page-container">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
