import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Loader2, AlertCircle, CheckCircle, Clock, DollarSign, TrendingUp, FileText } from 'lucide-react';
import { missionsApi } from '../lib/api';
import type { MissionStatus } from '@orbitguard/shared';
import { formatUSDC, formatRelativeTime } from '@orbitguard/shared';

const statusConfig: Record<MissionStatus, { label: string; color: string; icon: React.ReactNode }> = {
  // Drafts are visually distinct: they are editable and not yet authorized.
  DRAFT: { label: 'Draft · editable', color: 'badge-info', icon: <Clock className="w-3 h-3" /> },
  APPROVED: { label: 'Approved', color: 'badge-success', icon: <CheckCircle className="w-3 h-3" /> },
  RUNNING: { label: 'Running', color: 'badge-info', icon: <Loader2 className="w-3 h-3 animate-spin" /> },
  COMPLETED: { label: 'Completed', color: 'badge-success', icon: <CheckCircle className="w-3 h-3" /> },
  PARTIALLY_COMPLETED: { label: 'Partially Completed', color: 'badge-warning', icon: <AlertCircle className="w-3 h-3" /> },
  PAUSED: { label: 'Paused', color: 'badge-warning', icon: <Clock className="w-3 h-3" /> },
  EXPIRED: { label: 'Expired', color: 'badge-danger', icon: <AlertCircle className="w-3 h-3" /> },
  FAILED: { label: 'Failed', color: 'badge-danger', icon: <AlertCircle className="w-3 h-3" /> },
};

export function MissionControl() {
  const [missions, setMissions] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  useEffect(() => {
    loadData();
  }, []);
  
  async function loadData() {
    try {
      setLoading(true);
      const [missionsData, summaryData] = await Promise.all([
        missionsApi.list({ pageSize: 20 }),
        missionsApi.summary(),
      ]);
      setMissions(missionsData.items || missionsData);
      setSummary(summaryData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load missions');
    } finally {
      setLoading(false);
    }
  }
  
  if (loading) {
    return (
      <div className="space-y-6">
        <div className="page-header">
          <div>
            <span className="page-eyebrow">WORKSPACE / MISSIONS</span>
            <h1 className="page-title">Mission control</h1>
            <p className="page-subtitle">Approve what your agents can buy. See what they deliver.</p>
          </div>
          <div className="flex gap-3">
            <div className="skeleton-button" />
            <div className="skeleton-button" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="skeleton h-20" />
          <div className="skeleton h-20" />
          <div className="skeleton h-20" />
        </div>
        <div className="skeleton h-40" />
      </div>
    );
  }
  
  if (error) {
    return (
      <div className="panel p-6 text-center">
        <AlertCircle className="w-12 h-12 text-danger mx-auto mb-4" />
        <h2 className="text-lg font-medium text-text mb-2">Failed to load missions</h2>
        <p className="text-text-secondary mb-4">{error}</p>
        <button onClick={loadData} className="btn-primary">Retry</button>
      </div>
    );
  }
  
  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="page-header">
        <div>
          <span className="page-eyebrow">WORKSPACE / MISSIONS</span>
          <h1 className="page-title">Mission control</h1>
          <p className="page-subtitle">Approve what your agents can buy. See what they deliver.</p>
        </div>
        <Link to="/missions/new" className="btn-primary">
          <Plus className="w-4 h-4" />
          New mission
        </Link>
      </div>
      
      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="panel p-5">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-accent/10 border border-accent/20 rounded-control">
              <DollarSign className="w-5 h-5 text-accent" />
            </div>
            <div>
              <p className="text-text-secondary text-sm">Testnet USDC Balance</p>
              <p className="tabular-nums text-xl font-semibold text-text">{summary?.testnetUsdcBalance || '0.00'}</p>
            </div>
          </div>
        </div>
        
        <div className="panel p-5">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-success/10 border border-success/20 rounded-control">
              <CheckCircle className="w-5 h-5 text-success" />
            </div>
            <div>
              <p className="text-text-secondary text-sm">Active Missions</p>
              <p className="tabular-nums text-xl font-semibold text-text">{summary?.activeMissions ?? 0}</p>
            </div>
          </div>
        </div>
        
        <div className="panel p-5">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-warning/10 border border-warning/20 rounded-control">
              <TrendingUp className="w-5 h-5 text-warning" />
            </div>
            <div>
              <p className="text-text-secondary text-sm">Total Missions</p>
              <p className="tabular-nums text-xl font-semibold text-text">{summary?.totalMissions ?? 0}</p>
            </div>
          </div>
        </div>
      </div>
      
      {/* Missions Table */}
      <div className="panel">
        {missions.length === 0 ? (
          <div className="p-12 text-center">
            <FileText className="w-12 h-12 text-text-muted mx-auto mb-4" />
            <h3 className="text-text font-medium mb-2">No missions yet</h3>
            <p className="text-text-secondary mb-6">Create your first research mission to get started.</p>
            <Link to="/missions/new" className="btn-primary inline-flex">
              <Plus className="w-4 h-4" />
              Create mission
            </Link>
          </div>
        ) : (
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-48">Mission</th>
                  <th className="w-32">Status</th>
                  <th className="w-48">Budget</th>
                  <th className="w-40">Progress</th>
                  <th className="w-40">Created</th>
                  <th className="w-32">Actions</th>
                </tr>
              </thead>
              <tbody>
                {missions.map((mission) => {
                  const config = statusConfig[mission.status as MissionStatus] || statusConfig.DRAFT;
                  const spent = Number(mission.spentUnits || 0);
                  const total = Number(mission.totalBudgetUnits || 0);
                  const reserved = Number(mission.reservedUnits || 0);
                  const progress = total > 0 ? (spent * 10000) / total / 100 : 0;
                  
                  return (
                    <tr key={mission.id}>
                      <td>
                        <div>
                          <p className="font-medium text-text">{mission.name}</p>
                          <p className="text-xs text-text-secondary truncate max-w-[200px]">{mission.goal}</p>
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${config.color} flex items-center gap-1.5`}>
                          {config.icon}
                          {config.label}
                        </span>
                      </td>
                      <td>
                        <div className="space-y-0.5">
                          <p className="tabular-nums text-sm font-medium text-text">
                            {formatUSDC(spent)} / {formatUSDC(total)}
                          </p>
                          <p className="tabular-nums text-xs text-text-secondary">
                            {formatUSDC(total - spent - reserved)} available
                          </p>
                        </div>
                      </td>
                      <td>
                        <div className="progress-bar w-32">
                          <div 
                            className="progress-fill" 
                            style={{ width: `${Math.min(progress, 100)}%` }}
                          />
                        </div>
                        <p className="text-xs text-text-secondary mt-1 tabular-nums">{progress.toFixed(1)}%</p>
                      </td>
                      <td className="text-text-secondary text-sm">
                        {formatRelativeTime(mission.createdAt)}
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          {mission.status === 'DRAFT' && (
                            <Link
                              to={`/missions/new?draft=${mission.id}`}
                              className="btn-ghost text-sm text-accent"
                              title="Edit this draft"
                            >
                              Edit
                            </Link>
                          )}
                          <Link to={`/missions/${mission.id}`} className="btn-ghost text-sm">
                            Open
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
