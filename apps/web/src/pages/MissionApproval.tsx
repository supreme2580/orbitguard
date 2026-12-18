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
  DRAFT: { label: 'Draft · editable', color: 'badge-info' },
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

      {/* Task — exactly the text the user submitted; internal agent instructions
          are never appended, merged, or displayed here. */}
      <div className="panel p-5">
        <h3 className="font-medium text-text mb-3">Your mission (as you wrote it)</h3>
        <p className="text-text-secondary whitespace-pre-wrap break-words">{mission.goal}</p>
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
          This total budget is your spending control. Nothing is purchased until you approve, and every
          purchase is checked against what remains before any payment is signed. Every decision — allowed
          or blocked — is written to an audit ledger you can inspect.
        </p>
      </div>

      {/* What approval grants — plain language, outcome-focused */}
      <div className="panel p-5 space-y-3">
        <h3 className="font-medium text-text mb-1">Your spending protection</h3>
        <div className="flex items-start gap-3 p-3 bg-surface-raised rounded-control">
          <Shield className="w-5 h-5 text-accent mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-sm text-text-secondary">
            Approving this mission lets Nemotron obtain information from available marketplace services
            using your authorized budget. Before each purchase, OrbitGuard checks the seller&apos;s actual
            charge and verifies that the payment is allowed. Purchases that exceed your remaining budget
            or fail security checks are blocked before payment signing.
          </p>
        </div>
        <div className="flex items-start gap-3 p-3 bg-surface-raised rounded-control">
          <UserCheck className="w-5 h-5 text-info mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-sm text-text-secondary">
            Nemotron will discover services from the live Rail402 Testnet marketplace at runtime and
            choose which to purchase based on your mission. You approve the budget — not a fixed shopping
            list.
          </p>
        </div>
        <div className="flex items-start gap-3 p-3 bg-surface-raised rounded-control">
          <Clock className="w-5 h-5 text-warning mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-sm text-text-secondary">
            Expires {new Date(mission.expiresAt).toLocaleString()}
          </p>
        </div>
        <div className="flex items-start gap-3 p-3 bg-surface-raised rounded-control">
          <Layers className="w-5 h-5 text-success mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-sm text-text-secondary">
            Payments use Stellar Testnet and Testnet USDC only. OrbitGuard never sends payments on
            Mainnet. If a payment&apos;s final status cannot be confirmed, it will not automatically try
            to pay again.
          </p>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        <Link to="/missions" className="btn-secondary flex-1">
          <ArrowLeft className="w-4 h-4" />
          Back to missions
        </Link>
        {mission.status === 'DRAFT' ? (
          <>
            <Link to={`/missions/new?draft=${id}`} className="btn-secondary">
              Edit draft
            </Link>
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
          </>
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