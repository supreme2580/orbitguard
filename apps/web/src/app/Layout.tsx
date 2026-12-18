import { Outlet, NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Server,
  Activity,
  Settings,
  Copy,
  ChevronRight,
  Shield,
  Menu,
  X,
  Wallet,
  Loader2,
} from 'lucide-react';
import { useWalletStore } from '../hooks/useWalletStore';
import { shortAddress } from '@orbitguard/shared';
import { useEffect, useRef, useState } from 'react';

const navigation = [
  { path: '/missions', label: 'Missions', icon: LayoutDashboard },
  { path: '/services', label: 'Services', icon: Server },
  { path: '/activity', label: 'Activity', icon: Activity },
];

export function Layout() {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const {
    connected,
    publicAddress,
    usdcBalance,
    fetchWallet,
    payerMode,
    setPayerMode,
    personal,
    personalConnecting,
    connectPersonalWallet,
  } = useWalletStore();

  useEffect(() => {
    fetchWallet();
  }, [fetchWallet]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  // Drawer accessibility: Escape closes, focus moves into the drawer and
  // returns to the menu button, and the page behind is scroll-locked.
  useEffect(() => {
    if (!sidebarOpen) return;
    closeButtonRef.current?.focus();
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setSidebarOpen(false);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = '';
      // Restore focus to the menu button explicitly: touch devices do not
      // focus buttons on tap, so the captured activeElement is unreliable.
      menuButtonRef.current?.focus();
    };
  }, [sidebarOpen]);

  return (
    <div className="min-h-screen bg-bg">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          aria-hidden="true"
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
        aria-modal={sidebarOpen || undefined}
      >
        {/* Logo/Brand — brand truncates, badge never shrinks, no overflow */}
        <div className="flex items-center gap-2 px-4 py-6 border-b border-border min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="w-6 h-6 text-accent shrink-0" aria-hidden="true" />
            <span className="text-lg font-semibold text-text truncate">OrbitGuard</span>
          </div>
          <span className="ml-auto shrink-0 px-2 py-0.5 text-xs font-medium text-accent bg-accent/10 border border-accent/20 rounded-control whitespace-nowrap">
            TESTNET
          </span>
          <button
            ref={closeButtonRef}
            type="button"
            className="btn-ghost p-1.5 shrink-0 lg:hidden"
            aria-label="Close navigation"
            onClick={() => setSidebarOpen(false)}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main">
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

        {/* Payment wallet */}
        <div className="p-4 border-t border-border space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-text-muted uppercase tracking-wider flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
              Payment wallet
            </span>
            <span className={`badge ${payerMode === 'personal' && personal.connected ? 'badge-success' : connected ? 'badge-success' : 'badge-warning'}`}>
              {payerMode === 'personal' && personal.connected
                ? 'Your wallet'
                : connected
                  ? 'Demo wallet'
                  : 'Needs Setup'}
            </span>
          </div>

          {/* Demo wallet option */}
          <button
            type="button"
            onClick={() => setPayerMode('demo')}
            className={`w-full text-left p-2.5 rounded-control border transition-colors ${
              payerMode === 'demo'
                ? 'border-accent/40 bg-accent/5'
                : 'border-border hover:border-border-strong'
            }`}
            aria-pressed={payerMode === 'demo'}
          >
            <span className="block text-xs font-medium text-text">OrbitGuard demo wallet</span>
            {publicAddress && (
              <span className="block font-mono text-[11px] text-text-muted truncate">
                {shortAddress(publicAddress)}
              </span>
            )}
            <span className="block text-[11px] text-text-muted">
              USDC: {usdcBalance ?? 'Unavailable'} · Testnet only
            </span>
          </button>

          {/* Personal wallet option */}
          <button
            type="button"
            onClick={() => {
              if (personal.connected) {
                setPayerMode('personal');
              } else {
                void connectPersonalWallet();
              }
            }}
            disabled={personalConnecting}
            className={`w-full text-left p-2.5 rounded-control border transition-colors disabled:opacity-60 ${
              payerMode === 'personal' && personal.connected
                ? 'border-accent/40 bg-accent/5'
                : 'border-border hover:border-border-strong'
            }`}
            aria-pressed={payerMode === 'personal' && personal.connected}
          >
            <span className="block text-xs font-medium text-text">
              {personalConnecting ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Connecting...
                </span>
              ) : personal.connected ? (
                'My Stellar wallet'
              ) : (
                'Connect my Stellar wallet'
              )}
            </span>
            {personal.connected && personal.publicKey && (
              <span className="block font-mono text-[11px] text-text-muted truncate">
                {shortAddress(personal.publicKey)}
              </span>
            )}
            <span className="block text-[11px] text-text-muted">
              {personal.connected
                ? `USDC: ${personal.usdcBalance ?? 'Unavailable'} · ${personal.network ?? 'Testnet'}`
                : 'Varial / Freighter extension'}
            </span>
          </button>

          {personal.error && (
            <p className="text-[11px] text-warning break-words" role="alert">
              {personal.error}
            </p>
          )}

          {publicAddress && (
            <div className="flex items-center gap-2">
              <code className="truncate-address flex-1 tabular-nums min-w-0 truncate">
                {shortAddress(publicAddress)}
              </code>
              <button
                onClick={() => navigator.clipboard.writeText(publicAddress)}
                className="btn-ghost p-1.5 shrink-0"
                aria-label="Copy address"
                title="Copy address"
              >
                <Copy className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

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
        <div className="flex items-center gap-3 min-w-0">
          <button
            ref={menuButtonRef}
            type="button"
            className="btn-ghost p-2 lg:hidden shrink-0"
            aria-label="Open navigation"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(true)}
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
          <span className="text-xs font-medium text-text-muted uppercase tracking-wider truncate">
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
