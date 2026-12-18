import { useEffect, useState } from 'react';
import { AlertCircle, Hash, ChevronLeft, ChevronRight } from 'lucide-react';
import { activityApi } from '../lib/api';
import type { PaymentStatus } from '@orbitguard/shared';
import { formatRelativeTime } from '@orbitguard/shared';

const paymentStatusConfig: Record<PaymentStatus, { label: string; color: string }> = {
  QUOTED: { label: 'Quoted', color: 'badge-neutral' },
  RESERVED: { label: 'Reserved', color: 'badge-warning' },
  SIGNING: { label: 'Signing', color: 'badge-info' },
  SETTLING: { label: 'Settling', color: 'badge-settling' },
  SETTLED: { label: 'Settled', color: 'badge-success' },
  FAILED: { label: 'Failed', color: 'badge-danger' },
  UNCERTAIN: { label: 'Uncertain', color: 'badge-uncertain' },
  DENIED: { label: 'Denied', color: 'badge-denied' },
};

// Run-event statuses (audit trail) are distinct from payment-attempt statuses.
const eventStatusConfig: Record<string, { label: string; color: string }> = {
  SUCCESS: { label: 'Success', color: 'badge-success' },
  PENDING: { label: 'Pending', color: 'badge-info' },
  DENIED: { label: 'Denied', color: 'badge-denied' },
  ERROR: { label: 'Error', color: 'badge-danger' },
  FAILED: { label: 'Failed', color: 'badge-danger' },
  UNCERTAIN: { label: 'Uncertain', color: 'badge-uncertain' },
};

export function ActivityPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({
    page: 1,
    pageSize: 50,
    missionId: '',
    status: '',
    service: '',
    search: '',
    fromDate: '',
    toDate: '',
  });
  
  useEffect(() => {
    loadActivity();
  }, [filters]);
  
  async function loadActivity() {
    try {
      setLoading(true);
      const result = await activityApi.list(filters);
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity');
    } finally {
      setLoading(false);
    }
  }
  
  function handleFilterChange(key: string, value: any) {
    setFilters(prev => ({ ...prev, [key]: value, page: 1 }));
  }
  
  function handlePageChange(delta: number) {
    setFilters(prev => ({ ...prev, page: Math.max(1, prev.page + delta) }));
  }
  
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="page-header">
          <span className="page-eyebrow">WORKSPACE / ACTIVITY</span>
          <h1 className="page-title">Activity Ledger</h1>
          <p className="page-subtitle">Payments, policy decisions, and audit events.</p>
        </div>
        <div className="skeleton h-80" />
      </div>
    );
  }
  
  if (error) {
    return (
      <div className="panel p-8 text-center">
        <AlertCircle className="w-12 h-12 text-danger mx-auto mb-4" />
        <h2 className="text-lg font-medium text-text mb-2">Failed to load activity</h2>
        <p className="text-text-secondary mb-4">{error}</p>
        <button onClick={loadActivity} className="btn-primary">Retry</button>
      </div>
    );
  }
  
  const items = data?.items || [];
  const total = data?.total || 0;
  const page = data?.page || 1;
  const totalPages = data?.totalPages || 1;
  
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="page-header flex-row flex-wrap gap-4">
        <div>
          <span className="page-eyebrow">WORKSPACE / ACTIVITY</span>
          <h1 className="page-title">Activity Ledger</h1>
          <p className="page-subtitle">Payments, policy decisions, and audit events.</p>
        </div>
      </div>
      
      {/* Filters */}
      <div className="panel p-4 space-y-4">
        <div className="flex flex-wrap gap-3 sm:gap-4">
          <div className="flex-1 min-w-0 basis-full sm:basis-48">
            <input
              type="text"
              placeholder="Search..."
              className="input"
              value={filters.search}
              onChange={(e) => handleFilterChange('search', e.target.value)}
              aria-label="Search activity"
            />
          </div>
          <div className="flex flex-wrap gap-2 flex-1 min-w-0 basis-full sm:basis-auto">
            <select
              className="input flex-1 sm:flex-none sm:w-[180px] min-w-0"
              value={filters.status}
              onChange={(e) => handleFilterChange('status', e.target.value)}
              aria-label="Filter by status"
            >
              <option value="">All Status</option>
              <option value="SUCCESS">Success</option>
              <option value="DENIED">Denied</option>
              <option value="ERROR">Error</option>
              <option value="FAILED">Failed</option>
              <option value="UNCERTAIN">Uncertain</option>
              <option value="PENDING">Pending</option>
            </select>
            <input
              type="text"
              className="input flex-1 sm:flex-none sm:w-[180px] min-w-0"
              placeholder="Filter by service…"
              value={filters.service}
              onChange={(e) => handleFilterChange('service', e.target.value)}
              aria-label="Filter by service"
            />
          </div>
          <div className="flex flex-wrap gap-2 flex-1 min-w-0 basis-full sm:basis-auto">
            <input
              type="date"
              className="input flex-1 sm:flex-none sm:w-[160px] min-w-0"
              value={filters.fromDate}
              onChange={(e) => handleFilterChange('fromDate', e.target.value)}
              aria-label="From date"
            />
            <input
              type="date"
              className="input flex-1 sm:flex-none sm:w-[160px] min-w-0"
              value={filters.toDate}
              onChange={(e) => handleFilterChange('toDate', e.target.value)}
              aria-label="To date"
            />
          </div>
        </div>
      </div>
      
      {/* Activity Table */}
      <div className="panel">
        {items.length === 0 ? (
          <div className="p-12 text-center">
            <Hash className="w-12 h-12 text-text-muted mx-auto mb-4" />
            <h3 className="text-text font-medium mb-2">No activity yet</h3>
            <p className="text-text-secondary">Run a mission to see activity here.</p>
          </div>
        ) : (
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-40">Time</th>
                  <th className="w-32">Mission</th>
                  <th className="w-24">Type</th>
                  <th className="w-24">Status</th>
                  <th>Message</th>
                  <th className="w-32">Amount</th>
                  <th className="w-48">Tx Hash</th>
                </tr>
              </thead>
              <tbody>
                {items.map((event: any) => {
                  const statusConfig =
                    eventStatusConfig[event.status as string] ||
                    paymentStatusConfig[event.status as PaymentStatus] ||
                    { label: String(event.status), color: 'badge-neutral' };
                  return (
                    <tr key={event.id}>
                      <td className="text-text-secondary text-sm">{formatRelativeTime(event.createdAt)}</td>
                      <td className="text-sm font-medium text-text truncate max-w-[150px]">{event.missionName || 'N/A'}</td>
                      <td className="text-sm text-text-secondary">{event.eventType}</td>
                      <td><span className={`badge ${statusConfig.color}`}>{statusConfig.label}</span></td>
                      <td className="text-text">{event.message}</td>
                      <td className="tabular-nums text-text">{event.paymentAmountUsdc || '-'}</td>
                      <td>
                        {event.transactionHash && (
                          <a href={`https://stellar.expert/explorer/testnet/tx/${event.transactionHash}`} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline text-sm font-mono tabular-nums">
                            {event.transactionHash.slice(0, 16)}...
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      
      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-text-secondary">
            Page {page} of {totalPages} ({total} total)
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => handlePageChange(-1)}
              disabled={page <= 1}
              className="btn-secondary btn-sm"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => handlePageChange(1)}
              disabled={page >= totalPages}
              className="btn-secondary btn-sm"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
