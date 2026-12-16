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
  TriangleAlert,
} from 'lucide-react';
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

function TrustBadge({ trust }: { trust: string }) {
  if (trust === 'domain_verified') return <span className="badge badge-success">domain verified</span>;
  if (trust === 'origin_verified') return <span className="badge badge-info">origin verified</span>;
  return <span className="badge badge-warning">settled only</span>;
}

export function MissionApproval() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [mission, setMission] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptSettled, setAcceptSettled] = useState(false);

  useEffect(() => {
    if (id) loadMission();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      await missionsApi.approve(id!, acceptSettled);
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
  const spent = Number(mission.spentUnits || 0);
  const reserved = Number(mission.reservedUnits || 0);
  const available = total - spent - reserved;
  const services: any[] = mission.services ?? [];
  const settledOnly = services.filter((s) => s.trust === 'settled');
  const listedTotal = services.reduce((sum: number, s: any) => sum + Number(s.priceUnits || 0), 0);
  const canApprove = mission.status === 'DRAFT' || mission.status === 'AWAITING_APPROVAL';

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
            Review exactly what the agent intends to buy, from whom, and for how much. Approving
            enables spending within these limits — nothing else.
          </p>
        </div>
        <span className={`badge ${config.color} self-end`}>{config.label}</span>
      </div>

      {/* Goal */}
      <div className="panel p-5">
        <h3 className="font-medium text-text mb-3">Task</h3>
        <p className="text-text-secondary whitespace-pre-wrap">{mission.goal}</p>
        {mission.note && (
          <p className="text-sm text-text-muted mt-3 border-t border-border pt-3">
            Owner note: {mission.note}
          </p>
        )}
      </div>

      {/* Budget */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Spending limits</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Total budget</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(total)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Max per purchase</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(mission.maxPerRequestUnits)}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Max purchases</p>
            <p className="tabular-nums text-xl font-semibold text-text">{mission.maxPurchases}</p>
          </div>
          <div className="p-3 bg-surface-raised rounded-control">
            <p className="text-xs text-text-secondary">Available now</p>
            <p className="tabular-nums text-xl font-semibold text-text">{formatUSDC(available)}</p>
          </div>
        </div>
        <p className="text-sm text-text-secondary">
          When the budget or the purchase cap is reached, OrbitGuard denies further payments
          <span className="text-text"> before the Stellar signer is invoked</span>. Every denial is
          written to the audit ledger.
        </p>
      </div>

      {/* Intended purchases */}
      <div className="panel p-5 space-y-3">
        <h3 className="font-medium text-text mb-1">Intended purchases</h3>
        {services.length === 0 ? (
          <p className="text-sm text-text-secondary">No services selected.</p>
        ) : (
          services.map((s: any) => (
            <div key={s.id} className="p-3 bg-surface-raised rounded-control space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm text-text">{s.serviceKey}</span>
                <TrustBadge trust={s.trust} />
                <span className="badge badge-neutral uppercase">{s.resourceType}</span>
                <span className="badge badge-neutral">
                  {s.httpMethod}
                  {s.toolName ? ` · ${s.toolName}` : ''}
                </span>
              </div>
              <p className="text-xs font-mono text-text-secondary break-all">{s.routeTemplate}</p>
              <div className="flex flex-wrap gap-4 text-xs text-text-muted">
                <span className="tabular-nums">listed price {formatUSDC(s.priceUnits)} USDC</span>
                <span className="font-mono break-all">seller {s.payTo}</span>
                <span>max {s.maxCalls} call(s)</span>
                {Object.keys(s.params ?? {}).length > 0 && (
                  <span className="font-mono">
                    params {JSON.stringify(s.params)}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
        {services.length > 0 && (
          <div className="flex justify-between border-t border-border pt-2 text-sm font-medium">
            <span className="text-text">Listed total</span>
            <span className="tabular-nums text-text">{formatUSDC(listedTotal)} USDC</span>
          </div>
        )}
        <p className="text-xs text-text-muted">
          Listed prices are discovery metadata. At purchase time the seller's live x402 challenge is
          the authoritative amount; OrbitGuard re-validates network, asset, recipient, trust and caps
          against it before signing.
        </p>
      </div>

      {/* Settled trust warning */}
      {settledOnly.length > 0 && (
        <div className="panel p-5 border-warning/30 bg-warning/5 space-y-3">
          <div className="flex items-center gap-2 text-warning">
            <TriangleAlert className="w-5 h-5" />
            <span className="font-medium">
              {settledOnly.length} selected listing(s) have only "settled" trust
            </span>
          </div>
          <p className="text-sm text-text-secondary">
            A "settled" listing has been paid for on-chain but not verified against the seller's
            domain or origin. OrbitGuard will deny purchases from these listings unless you
            explicitly accept them here.
          </p>
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-4 h-4 mt-0.5 accent-warning border-border bg-surface-raised rounded-control"
              checked={acceptSettled}
              onChange={(e) => setAcceptSettled(e.target.checked)}
            />
            <span className="text-sm text-text">
              I understand the risk and accept settled-only listings for this mission
            </span>
          </label>
        </div>
      )}

      {/* Permissions summary */}
      <div className="panel p-5 space-y-3">
        <h3 className="font-medium text-text mb-1">What approval grants</h3>
        <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
          <Shield className="w-5 h-5 text-accent" />
          <p className="text-sm text-text-secondary">
            Pre-signing policy enforcement: every x402 challenge is checked against this mission's
            budget, caps, seller approvals and trust rules before the signer runs.
          </p>
        </div>
        <div className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
          <UserCheck className="w-5 h-5 text-info" />
          <p className="text-sm text-text-secondary">
            Seller recipients approved: {services.length > 0
              ? [...new Set(services.map((s: any) => s.payTo))].length
              : 0}{' '}
            address(es)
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
        {canApprove ? (
          <button
            onClick={handleApprove}
            disabled={approving || (settledOnly.length > 0 && !acceptSettled)}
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
        Approving enables the agent to make paid calls within these limits. The agent never receives
        a general wallet — only the purchasing permissions defined above.
      </p>
    </div>
  );
}