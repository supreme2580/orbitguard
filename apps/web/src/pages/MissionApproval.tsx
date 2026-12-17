import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle,
  AlertCircle,
  Loader2,
  Shield,
  Clock,
  Layers,
  UserCheck,
} from 'lucide-react';
import { missionsApi } from '../lib/api';
import type { MissionStatus } from '@orbitguard/shared';
import { formatUSDC } from '@orbitguard/shared';

const statusConfig: Record<MissionStatus, { label: string; color: string }> = {
  DRAFT: { label: 'Draft', color: 'badge-neutral' },
  APPROVED: { label: 'Approved', color: 'badge-success' },
  RUNNING: { label: 'Running', color: 'badge-info' },
  COMPLETED: { label: 'Completed', color: 'badge-success' },
  PARTIALLY_COMPLETED: { label: 'Partially Completed', color: 'badge-warning' },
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

  if (error && !mission) {
    return (
      <div className="max-w-3xl mx-auto panel p-8 text-center">
        <AlertCircle className="w-12 h-12 text-danger mx-auto mb-4" />
        <h2 className="text-lg font-medium text-text mb-2">Mission not found</h2>
        <p className="text-text-secondary mb-4">{error}</p>
        <Link to="/missions" className="btn-primary">Back to missions</Link>
      </div>
    );
  }

  const config = statusConfig[mission.status as MissionStatus] || statusConfig.DRAFT;
  const total = Number(mission.totalBudgetUnits || 0);
  const available = total - Number(mission.spentUnits || 0) - Number(mission.reservedUnits || 0);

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
          <p className="page-subtitle">
            Review the mission and authorize the spending budget. The AI agent will discover and choose
            relevant services from the Rail402 marketplace at runtime.
          </p>
        </div>
        <span className={`badge ${config.color} self-end`}>{config.label}</span>
      </div>

      {/* Task */}
      <div className="panel p-5">
        <h3 className="font-medium text-text mb-3">Mission Prompt</h3>
        <p className="text-text-secondary whitespace-pre-wrap">{mission.goal}</p>
      </div>

      {/* Budget */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Spending Authorization</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Total budget</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(total)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Spent so far</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(mission.spentUnits || 0)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Reserved</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(mission.reservedUnits || 0)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Available now</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(available)}</p>
          </div>
        </div>
        <p className="text-sm text-text-secondary">
          OrbitGuard enforces this budget at payment time. The AI agent's purchase requests are validated
          against their actual x402 payment requirements. Any purchase exceeding the remaining budget is
          rejected <span className="font-medium">before the Stellar signer is invoked</span>. Every denial is
          written to the audit ledger.
        </p>
      </div>

      {/* What approval grants */}
      <div className="panel p-5 space-y-3">
        <h3 className="font-medium text-text mb-1">What approval grants</h3>
        <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
          <Shield className="w-5 h-5 text-accent" />
          <p className="text-sm text-text-secondary">
            Pre-signing policy enforcement: every x402 challenge is checked against this mission's
            budget, network (stellar:testnet), asset (Testnet USDC), scheme (exact), and approved recipients
            before the signer runs.
          </p>
        </div>
        <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
          <UserCheck className="w-5 h-5 text-info" />
          <p className="text-sm text-text-secondary">
            The AI agent will discover services from the live Rail402 Testnet Bazaar at runtime
            and choose which to purchase based on your mission prompt.
          </p>
        </div>
        <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
          <Clock className="w-5 h-5 text-warning" />
          <p className="text-sm text-text-secondary">
            Expires {new Date(mission.expiresAt).toLocaleString()}
          </p>
        </div>
        <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
          <Layers className="w-5 h-5 text-success" />
          <p className="text-sm text-text-secondary">
            Stellar Testnet only · Circle Testnet USDC · exact scheme · no mainnet, no retries after
            uncertain settlement
          </p>
        </div>
      </div>

      {/* Actions */}
      <div className="flex gap-3">
        <Link to="/missions" className="btn-secondary flex-1">
          <ArrowLeft className="w-4 h-4" />
          Back to missions
        </Link>
        {mission.status === 'DRAFT' ? (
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
        Approving authorizes OrbitGuard to let the AI agent perform this mission and request purchases
        from available marketplace services, subject to this total spending budget and OrbitGuard's
        backend payment policies.
      </p>
    </div>
  );
}