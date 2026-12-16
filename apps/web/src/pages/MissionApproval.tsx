import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle, AlertCircle, Loader2, Shield, Clock, FileText, Layers, UserCheck } from 'lucide-react';
import { missionsApi } from '../lib/api';
import type { MissionStatus } from '@orbitguard/shared';
import { formatUSDC } from '@orbitguard/shared';

const statusConfig: Record<MissionStatus, { label: string; color: string }> = {
  DRAFT: { label: 'Draft', color: 'badge-neutral' },
  AWAITING_APPROVAL: { label: 'Awaiting Approval', color: 'badge-warning' },
  APPROVED: { label: 'Approved', color: 'badge-success' },
  RUNNING: { label: 'Running', color: 'badge-info' },
  COMPLETED: { label: 'Completed', color: 'badge-success' },
  PAUSED: { label: 'Paused', color: 'badge-warning' },
  EXPIRED: { label: 'Expired', color: 'badge-danger' },
  FAILED: { label: 'Failed', color: 'badge-danger' },
};

export function MissionApproval() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [mission, setMission] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  useEffect(() => {
    if (id) loadMission();
  }, [id]);
  
  async function loadMission() {
    try {
      setLoading(true);
      const data = await missionsApi.get(id!);
      setMission(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load mission');
    } finally {
      setLoading(false);
    }
  }
  
  async function handleApprove() {
    setApproving(true);
    setError(null);
    try {
      await missionsApi.approve(id!);
      navigate(`/missions/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve mission');
    } finally {
      setApproving(false);
    }
  }
  
  if (loading) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="page-header">
          <Link to="/missions" className="btn-ghost mb-4">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <div className="skeleton-title" />
          <div className="skeleton-text" />
        </div>
        <div className="skeleton h-80" />
      </div>
    );
  }
  
  if (error || !mission) {
    return (
      <div className="max-w-3xl mx-auto panel p-8 text-center">
        <AlertCircle className="w-12 h-12 text-danger mx-auto mb-4" />
        <h2 className="text-lg font-medium text-text mb-2">Mission not found</h2>
        <p className="text-text-secondary mb-4">{error || 'Unknown error'}</p>
        <Link to="/missions" className="btn-primary">Back to missions</Link>
      </div>
    );
  }
  
  const config = statusConfig[mission.status as MissionStatus] || statusConfig.DRAFT;
  const spent = Number(mission.spentUnits || 0);
  const total = Number(mission.totalBudgetUnits || 0);
  const reserved = Number(mission.reservedUnits || 0);
  const available = total - spent - reserved;
  
  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="page-header flex-row flex-wrap gap-4">
        <div>
          <Link to="/missions" className="btn-ghost mb-4">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <span className="page-eyebrow">MISSION / APPROVAL</span>
          <h1 className="page-title">{mission.name}</h1>
          <p className="page-subtitle">Review and approve the purchase plan before execution.</p>
        </div>
        <span className={`badge ${config.color} flex items-center gap-1.5 self-end`}>
          {config.label}
        </span>
      </div>
      
      {/* Mission Goal */}
      <div className="panel p-5">
        <h3 className="font-medium text-text mb-3">Research Goal</h3>
        <p className="text-text-secondary whitespace-pre-wrap">{mission.goal}</p>
      </div>
      
      {/* Budget Overview */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Budget</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Total Budget</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(total)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Per Request Cap</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(mission.maxPerRequestUnits)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Available</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(available)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Max Articles</p>
            <p className="tabular-nums text-xl font-semibold text-text">{mission.maxArticles}</p>
          </div>
        </div>
      </div>
      
      {/* Permissions */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Permissions</h3>
        <div className="space-y-3">
          <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
            <Shield className="w-5 h-5 text-accent" />
            <div>
              <p className="font-medium text-text">Policy Enforcement</p>
              <p className="text-sm text-text-secondary">Backend validates every x402 challenge before signing. Agent cannot bypass.</p>
            </div>
          </div>
          
          <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
            <Clock className="w-5 h-5 text-warning" />
            <div>
              <p className="font-medium text-text">Expiry</p>
              <p className="text-sm text-text-secondary">Mission expires {new Date(mission.expiresAt).toLocaleString()}</p>
            </div>
          </div>
          
          <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
            <UserCheck className="w-5 h-5 text-info" />
            <div>
              <p className="font-medium text-text">Source Approval Required</p>
              <p className="text-sm text-text-secondary">Owner must approve article domains before extraction.</p>
            </div>
          </div>
          
          <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
            <Layers className="w-5 h-5 text-success" />
            <div>
              <p className="font-medium text-text">Allowed Services</p>
              <p className="text-sm text-text-secondary">
                {mission.services?.map((s: any) => `${s.httpMethod} ${s.routeTemplate}`).join(', ') || 'News API, Public-page Extraction'}
              </p>
            </div>
          </div>
        </div>
      </div>
      
      {/* Expected Plan */}
      <div className="panel p-5 space-y-3 border-accent/30 bg-accent/5">
        <div className="flex items-center gap-2 text-accent">
          <FileText className="w-5 h-5" />
          <span className="font-medium">Expected Purchase Plan</span>
        </div>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-text-secondary">1 News request</span>
            <span className="tabular-nums text-text">~$0.01 USDC</span>
          </div>
          <div className="flex justify-between">
            <span className="text-text-secondary">Up to {mission.maxArticles} Article extractions</span>
            <span className="tabular-nums text-text">~${(0.03 * mission.maxArticles).toFixed(2)} USDC</span>
          </div>
          <div className="flex justify-between border-t border-accent/30 pt-2 font-medium">
            <span className="text-text">Estimated maximum</span>
            <span className="tabular-nums text-text">${(0.01 + 0.03 * mission.maxArticles).toFixed(2)} USDC</span>
          </div>
          <p className="text-xs text-text-muted">Actual x402 quotes are revalidated at runtime before each payment.</p>
        </div>
      </div>
      
      {/* Actions */}
      <div className="flex gap-3">
        <Link to={`/missions/${id}/edit`} className="btn-secondary flex-1">
          <ArrowLeft className="w-4 h-4" />
          Edit mission
        </Link>
        {mission.status === 'DRAFT' || mission.status === 'AWAITING_APPROVAL' ? (
          <button
            onClick={handleApprove}
            disabled={approving}
            className="btn-primary flex-1"
          >
            {approving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Approving...
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4" />
                Approve mission
              </>
            )}
          </button>
        ) : (
          <Link to={`/missions/${id}`} className="btn-primary flex-1">
            View mission
          </Link>
        )}
      </div>
      
      {error && (
        <div className="panel p-4 border-danger/30 bg-danger/5">
          <div className="flex items-center gap-2 text-danger">
            <AlertCircle className="w-5 h-5" />
            <span>{error}</span>
          </div>
        </div>
      )}
      
      <p className="text-xs text-text-muted text-center">
        Approving this mission enables the agent to make paid API calls within the defined budget and limits.
        The agent does not receive a general wallet — only approved purchasing permissions.
      </p>
    </div>
  );
}
