import { useCallback, useEffect, useState } from 'react';
import {
  Shield,
  AlertCircle,
  Globe,
  DollarSign,
  Search,
  ChevronDown,
  ChevronUp,
  Server,
  Boxes,
} from 'lucide-react';
import { servicesApi, type DiscoveredService, type ServicesResponse } from '../lib/api';
import { formatUSDC } from '@orbitguard/shared';

function trustBadge(trust: DiscoveredService['trust']) {
  switch (trust) {
    case 'domain_verified':
      return <span className="badge badge-success">domain verified</span>;
    case 'origin_verified':
      return <span className="badge badge-info">origin verified</span>;
    default:
      return (
        <span className="badge badge-warning" title="Weakest trust level: requires explicit owner approval before purchase">
          settled only
        </span>
      );
  }
}

function shortAddr(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

function ServiceCard({ service }: { service: DiscoveredService }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="panel p-5">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="flex items-start gap-4 flex-1 min-w-0">
          <div className="p-3 rounded-control bg-surface-raised border border-border shrink-0">
            {service.resourceType === 'mcp' ? (
              <Boxes className="w-6 h-6 text-accent" />
            ) : (
              <Server className="w-6 h-6 text-accent" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium text-text font-mono text-sm truncate">{service.serviceKey}</h3>
              {trustBadge(service.trust)}
              <span className="badge badge-neutral uppercase">{service.resourceType}</span>
              <span className="badge badge-neutral">{service.method}</span>
            </div>
            <p className="text-sm text-text-secondary mt-1">{service.description}</p>
            <div className="flex flex-wrap gap-4 mt-2 text-sm text-text-secondary">
              <span className="flex items-center gap-1">
                <DollarSign className="w-3 h-3" /> {formatUSDC(service.priceUnits)} USDC
              </span>
              <span className="flex items-center gap-1 font-mono text-xs">
                <Globe className="w-3 h-3" /> {new URL(service.resourceUrl).host}
              </span>
              <span className="flex items-center gap-1 font-mono text-xs">
                <Shield className="w-3 h-3" /> seller {shortAddr(service.sellerOwner)}
              </span>
              <span className="text-xs text-text-muted">
                {service.settlements.toLocaleString()} settlements
              </span>
            </div>
          </div>
        </div>
        <button
          onClick={() => setOpen((v) => !v)}
          className="btn-ghost text-sm flex items-center gap-1 shrink-0"
          aria-expanded={open}
        >
          Details
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {open && (
        <div className="mt-4 pt-4 border-t border-border grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-text-muted text-xs uppercase tracking-wide mb-1">Resource</p>
            <p className="font-mono text-xs text-text break-all">{service.resourceUrl}</p>
          </div>
          <div>
            <p className="text-text-muted text-xs uppercase tracking-wide mb-1">Payment option</p>
            <p className="text-text-secondary">
              {service.scheme} · {service.network} · USDC (SAC{' '}
              <span className="font-mono text-xs">{shortAddr(service.asset)}</span>)
            </p>
            <p className="text-text-secondary font-mono text-xs mt-1 break-all">
              payTo {service.payTo}
            </p>
          </div>
          <div>
            <p className="text-text-muted text-xs uppercase tracking-wide mb-1">Listing</p>
            <p className="text-text-secondary">
              id <span className="font-mono text-xs">{service.listingId}</span> · v{service.listingVersion}
            </p>
            {service.toolName && (
              <p className="text-text-secondary mt-1">
                MCP tool <span className="font-mono text-xs">{service.toolName}</span>
              </p>
            )}
          </div>
          <div>
            <p className="text-text-muted text-xs uppercase tracking-wide mb-1">Seller-declared input example</p>
            <pre className="font-mono text-xs text-text-secondary bg-surface-raised border border-border rounded-control p-2 overflow-x-auto">
              {service.inputExample ? JSON.stringify(service.inputExample, null, 2) : '—'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function ServicesPage() {
  const [data, setData] = useState<ServicesResponse | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    try {
      setLoading(true);
      setError(null);
      const result = q.trim()
        ? await servicesApi.search(q.trim())
        : await servicesApi.list();
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load marketplace');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="page-header">
        <span className="page-eyebrow">WORKSPACE / MARKETPLACE</span>
        <h1 className="page-title">Rail402 Bazaar</h1>
        <p className="page-subtitle">
          Live Stellar Testnet service catalog. Listings are discovered from the hosted Bazaar;
          OrbitGuard purchases only what the mission owner approves.
        </p>
      </div>

      {/* Marketplace status */}
      <div className="panel p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Globe className="w-6 h-6 text-text-secondary shrink-0" />
          <div className="min-w-0">
            <p className="font-medium text-text">{data?.marketplace ?? 'Rail402 Bazaar'}</p>
            <p className="text-sm text-text-secondary truncate">
              {data?.network ?? 'stellar:testnet'} · hosted facilitator + discovery
            </p>
          </div>
        </div>
        {data ? (
          <span className="badge badge-success shrink-0">{data.count} listings</span>
        ) : (
          <span className="badge badge-warning shrink-0">unavailable</span>
        )}
      </div>

      {/* Search */}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          load(query);
        }}
      >
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the Bazaar — e.g. “current weather for a city”, “air quality”, “translate text”"
            className="input pl-9 w-full"
            aria-label="Search marketplace services"
          />
        </div>
        <button type="submit" className="btn-primary" disabled={loading}>
          Search
        </button>
      </form>

      {/* Results */}
      {loading ? (
        <div className="space-y-4">
          <div className="skeleton h-32" />
          <div className="skeleton h-32" />
        </div>
      ) : error ? (
        <div className="panel p-8 text-center">
          <AlertCircle className="w-12 h-12 text-danger mx-auto mb-4" />
          <h2 className="text-lg font-medium text-text mb-2">Marketplace unavailable</h2>
          <p className="text-text-secondary mb-4">{error}</p>
          <button onClick={() => load(query)} className="btn-primary">
            Retry
          </button>
        </div>
      ) : (data?.services.length ?? 0) === 0 ? (
        <div className="panel p-8 text-center">
          <Shield className="w-12 h-12 text-text-muted mx-auto mb-4" />
          <h3 className="text-text font-medium mb-2">No services match this search</h3>
          <p className="text-text-secondary">
            The Testnet Bazaar currently lists no purchasable resources for this query. OrbitGuard
            never invents services — try a broader search.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {data!.services.map((service) => (
            <ServiceCard key={`${service.listingId}:${service.resourceUrl}`} service={service} />
          ))}
        </div>
      )}
    </div>
  );
}