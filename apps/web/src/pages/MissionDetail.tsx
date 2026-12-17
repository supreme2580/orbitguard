import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Brain,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  DollarSign,
  Download,
  ExternalLink,
  List,
  Loader2,
  Play,
  Shield,
  Terminal,
  XCircle,
  Zap,
} from 'lucide-react';
import { aiApi, missionsApi, networkApi, type AiProviderStatus } from '../lib/api';
import { getSessionLlmKey } from '../lib/sessionKey';
import type { MissionStatus, PaymentStatus } from '@orbitguard/shared';
import { formatUSDC, formatRelativeTime } from '@orbitguard/shared';

const statusConfig: Record<MissionStatus, { label: string; color: string; icon: React.ReactNode }> = {
  DRAFT: { label: 'Draft', color: 'badge-neutral', icon: <Clock className="w-3 h-3" /> },
  APPROVED: { label: 'Approved', color: 'badge-success', icon: <CheckCircle className="w-3 h-3" /> },
  RUNNING: { label: 'Running', color: 'badge-info', icon: <Loader2 className="w-3 h-3 animate-spin" /> },
  COMPLETED: { label: 'Completed', color: 'badge-success', icon: <CheckCircle className="w-3 h-3" /> },
  PARTIALLY_COMPLETED: {
    label: 'Partially Completed',
    color: 'badge-warning',
    icon: <AlertTriangle className="w-3 h-3" />,
  },
  PAUSED: { label: 'Paused', color: 'badge-warning', icon: <Clock className="w-3 h-3" /> },
  EXPIRED: { label: 'Expired', color: 'badge-danger', icon: <XCircle className="w-3 h-3" /> },
  FAILED: { label: 'Failed', color: 'badge-danger', icon: <AlertCircle className="w-3 h-3" /> },
};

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

interface ActivityEvent {
  id?: string;
  type: string;
  status?: string;
  message?: string;
  timestamp?: string;
  metadata?: Record<string, any>;
}

function shortArgs(value: unknown, length = 200): string {
  try {
    const json = JSON.stringify(value ?? {});
    return json.length > length ? `${json.slice(0, length)}…` : json;
  } catch {
    return '{}';
  }
}

export function MissionDetail() {
  const { id } = useParams<{ id: string }>();
  const [mission, setMission] = useState<any>(null);
  const [report, setReport] = useState<any>(null);
  const [activityTrace, setActivityTrace] = useState<ActivityEvent[]>([]);
  const [wallet, setWallet] = useState<any>(null);
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null);
  const [hasSessionKey, setHasSessionKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    if (!id) return;

    const missionData = await missionsApi.get(id);
    if (!mountedRef.current) return;
    setMission(missionData);

    const [activityResult, walletResult, reportResult] = await Promise.allSettled([
      missionsApi.getActivity(id),
      networkApi.wallet(),
      missionData.report ? missionsApi.getReport(id) : Promise.resolve(null),
    ]);

    if (!mountedRef.current) return;
    if (activityResult.status === 'fulfilled') {
      setActivityTrace(activityResult.value.items || []);
    }
    if (walletResult.status === 'fulfilled') {
      setWallet(walletResult.value);
    }
    if (reportResult.status === 'fulfilled') {
      setReport(reportResult.value);
    } else if (!missionData.report) {
      setReport(null);
    }
  }, [id]);

  useEffect(() => {
    mountedRef.current = true;
    if (!id) return;
    setLoading(true);
    load()
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load mission'))
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });
    return () => {
      mountedRef.current = false;
    };
  }, [id, load]);

  // Polling is the live-update channel: status, spend, receipts, policy events,
  // settlements, and report availability all refresh from the audit ledger.
  useEffect(() => {
    if (!mission) return;
    const interval = window.setInterval(
      () => {
        load().catch(() => {
          // Keep the last known state visible; the next poll will retry.
        });
      },
      mission.status === 'RUNNING' || executing ? 2000 : 6000
    );
    return () => window.clearInterval(interval);
  }, [mission?.status, executing, load]);

  useEffect(() => {
    aiApi
      .getProviderStatus()
      .then(setProviderStatus)
      .catch(() => setProviderStatus(null));
  }, []);

  useEffect(() => {
    if (id) setHasSessionKey(Boolean(getSessionLlmKey(id)));
  }, [id]);

  async function handleRun() {
    if (!id) return;
    setExecuting(true);
    setError(null);
    setActivityTrace([]);
    try {
      const result = await missionsApi.run(id, getSessionLlmKey(id));
      if (!result.success) {
        setError(result.error || 'Mission execution failed');
      }
      if (Array.isArray(result.activityTrace) && result.activityTrace.length > 0) {
        setActivityTrace(result.activityTrace);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run mission');
      await load().catch(() => undefined);
    } finally {
      setExecuting(false);
    }
  }

  async function downloadReport(format: 'markdown' | 'json') {
    if (!id) return;
    try {
      const content = await missionsApi.getReport(id, format);
      const blob = new Blob(
        [typeof content === 'string' ? content : JSON.stringify(content, null, 2)],
        { type: format === 'markdown' ? 'text/markdown' : 'application/json' }
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `orbitguard-report-${id}.${format === 'markdown' ? 'md' : 'json'}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download report');
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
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
      <div className="panel p-8 text-center">
        <AlertCircle className="w-12 h-12 text-danger mx-auto mb-4" />
        <h2 className="text-lg font-medium text-text mb-2">Mission not found</h2>
        <p className="text-text-secondary mb-4">{error}</p>
        <Link to="/missions" className="btn-primary">
          Back to missions
        </Link>
      </div>
    );
  }

  if (!mission) return null;

  const config = statusConfig[mission.status as MissionStatus] || statusConfig.DRAFT;
  const spent = Number(mission.spentUnits || 0);
  const total = Number(mission.totalBudgetUnits || 0);
  const reserved = Number(mission.reservedUnits || 0);
  const available = total - spent - reserved;
  const progress = total > 0 ? (spent * 100) / total : 0;
  const attempts = mission.paymentAttempts || [];
  const settledCount = attempts.filter((p: any) => p.status === 'SETTLED').length;
  const deniedCount = attempts.filter((p: any) => p.status === 'DENIED').length;
  const keySource = hasSessionKey
    ? 'Your session NVIDIA key'
    : providerStatus?.defaultProviderAvailable
      ? 'OrbitGuard demo NVIDIA key'
      : 'No NVIDIA key configured';

  return (
    <div className="space-y-6">
      <div className="page-header flex-row flex-wrap gap-4">
        <div>
          <Link to="/missions" className="btn-ghost mb-4">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="page-title m-0">{mission.name}</h1>
            <span className={`badge ${config.color} flex items-center gap-1.5`}>
              {config.icon}
              {config.label}
            </span>
          </div>
          <p className="page-subtitle">{mission.goal}</p>
        </div>

        <div className="flex flex-wrap gap-2 ml-auto items-center">
          {mission.status === 'APPROVED' && (
            <button onClick={handleRun} disabled={executing} className="btn-primary">
              {executing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {executing ? 'Running...' : 'Run mission'}
            </button>
          )}
          {mission.report && (
            <button onClick={() => setShowReport(!showReport)} className="btn-secondary">
              {showReport ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              {showReport ? 'Hide report' : 'View report'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="panel p-4 border-danger/30 bg-danger/5 flex items-start gap-2 text-danger">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-text-secondary text-sm">Budget Spent / Authorized</p>
            <p className="tabular-nums text-3xl font-semibold text-text">
              {formatUSDC(spent)} / {formatUSDC(total)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-text-secondary text-sm">Available in Mission</p>
            <p className="tabular-nums text-2xl font-semibold text-text">{formatUSDC(available)}</p>
          </div>
          <div className="text-right">
            <p className="text-text-secondary text-sm">Wallet USDC</p>
            <p className="tabular-nums text-xl font-semibold text-text">
              {wallet?.balancesAvailable ? wallet.usdcBalance : 'Unavailable'}
            </p>
          </div>
        </div>

        <div className="progress-bar" aria-label="Mission budget utilization">
          <div className="progress-fill" style={{ width: `${Math.min(progress, 100)}%` }} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
          <div className="flex items-center gap-2 text-text-secondary">
            <CreditCard className="w-4 h-4" />
            <span>Reserved: {formatUSDC(reserved)} USDC</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary">
            <Clock className="w-4 h-4" />
            <span>Expires {formatRelativeTime(mission.expiresAt)}</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary">
            <Zap className="w-4 h-4" />
            <span>{keySource}</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary">
            <List className="w-4 h-4" />
            <span>
              {settledCount} settled · {deniedCount} denied
            </span>
          </div>
        </div>
      </div>

      <div className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-medium text-text flex items-center gap-2">
            <Brain className="w-5 h-5 text-accent" />
            Live Agent Activity
          </h3>
          <div className="flex flex-wrap gap-2">
            <span className="badge badge-accent">
              {activityTrace.filter((e) => e.type === 'tool_call').length} tool calls
            </span>
            <span className="badge badge-warning">
              {activityTrace.filter((e) => e.type === 'policy_decision' && e.status === 'DENIED').length}{' '}
              policy denials
            </span>
            <span className="badge badge-success">
              {activityTrace.filter((e) => e.type === 'settlement').length} settlements
            </span>
          </div>
        </div>
        <p className="text-xs text-text-muted">
          Model tool calls, backend discovery, OrbitGuard policy decisions, and confirmed settlements are
          recorded separately. Raw model reasoning is never stored or displayed.
        </p>

        {activityTrace.length === 0 ? (
          <p className="text-text-secondary text-center py-6">
            No activity yet. Run the mission to start the agent.
          </p>
        ) : (
          <div className="space-y-2 max-h-[520px] overflow-y-auto">
            {activityTrace.map((event, index) => {
              const data = event.metadata || {};
              const time = event.timestamp ? new Date(event.timestamp).toLocaleTimeString() : '';
              const isModel = ['model_start', 'model_reasoning', 'model_error', 'report_generation'].includes(
                event.type
              );
              const isPolicy = event.type === 'policy_decision';
              const isSettlement = event.type === 'settlement';
              const isTool = ['tool_call', 'tool_result'].includes(event.type);

              let icon: React.ReactNode = <Terminal className="w-3 h-3" />;
              let borderColor = 'border-border';
              let bgColor = 'bg-surface-raised';
              if (isModel) {
                icon = <Brain className="w-3 h-3 text-accent" />;
                borderColor = 'border-accent/30';
                bgColor = 'bg-accent/5';
              } else if (isPolicy) {
                icon = <Shield className="w-3 h-3 text-warning" />;
                borderColor = 'border-warning/30';
                bgColor = 'bg-warning/5';
              } else if (isSettlement) {
                icon = <CheckCircle className="w-3 h-3 text-success" />;
                borderColor = 'border-success/30';
                bgColor = 'bg-success/5';
              } else if (isTool) {
                icon = <Zap className="w-3 h-3 text-info" />;
                borderColor = 'border-info/30';
                bgColor = 'bg-info/5';
              }

              let content: React.ReactNode = event.message || event.type.replace(/_/g, ' ');
              switch (event.type) {
                case 'model_start':
                  content = (
                    <p className="text-text-secondary">
                      Nemotron started · {data.model || 'nvidia/nemotron-3-ultra-550b-a55b'}
                    </p>
                  );
                  break;
                case 'model_reasoning':
                  content = (
                    <div>
                      {data.summary && <p className="text-text-secondary">{String(data.summary)}</p>}
                      {Array.isArray(data.toolCalls) && (
                        <div className="mt-1 space-y-1">
                          {data.toolCalls.map((tc: any, i: number) => (
                            <p key={i} className="text-xs font-mono text-text-muted">
                              → {tc.name}({shortArgs(tc.args, 160)})
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                  break;
                case 'tool_call':
                  content = (
                    <div>
                      <p className="text-text-secondary">
                        Nemotron called <span className="font-mono">{String(data.name)}</span>
                      </p>
                      <p className="text-xs text-text-muted">Args: {shortArgs(data.args ?? data.validatedArgs)}</p>
                    </div>
                  );
                  break;
                case 'tool_result':
                  content = (
                    <div>
                      <p className="text-text-secondary">
                        Backend tool <span className="font-mono">{String(data.name)}</span> returned
                      </p>
                      {data.validatedArgs && (
                        <p className="text-xs text-text-muted">
                          Validated args: {shortArgs(data.validatedArgs)}
                        </p>
                      )}
                    </div>
                  );
                  break;
                case 'policy_decision':
                  content = (
                    <div>
                      <p
                        className={`font-medium ${
                          data.status === 'DENIED' || data.status === 'denied'
                            ? 'text-danger'
                            : data.status === 'settled'
                              ? 'text-success'
                              : 'text-text'
                        }`}
                      >
                        OrbitGuard policy: {String(data.status || '').toUpperCase()}
                        {data.denialCode ? ` (${String(data.denialCode)})` : ''}
                      </p>
                      {data.denialMessage && (
                        <p className="text-xs text-text-secondary mt-1">{String(data.denialMessage)}</p>
                      )}
                      {data.amountUnits !== undefined && (
                        <p className="text-xs text-text-secondary">
                          Amount: {formatUSDC(Number(data.amountUnits))} USDC · signer invoked:{' '}
                          {data.status === 'DENIED' || data.status === 'denied' ? 'No' : 'Yes'}
                        </p>
                      )}
                      {data.transactionHash && (
                        <p className="text-xs font-mono text-text-muted mt-1">
                          Tx: {String(data.transactionHash).slice(0, 20)}…
                        </p>
                      )}
                    </div>
                  );
                  break;
                case 'settlement':
                  content = (
                    <div>
                      <p className="font-medium text-success">Payment settled on-chain</p>
                      {data.transactionHash && (
                        <p className="text-xs text-text-secondary">
                          <a
                            href={`https://stellar.explorer/testnet/tx/${data.transactionHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent hover:underline font-mono"
                          >
                            {String(data.transactionHash)}
                          </a>
                        </p>
                      )}
                      {data.amountUnits !== undefined && (
                        <p className="text-xs text-text-secondary">
                          {formatUSDC(Number(data.amountUnits))} USDC · verified:{' '}
                          {data.chainVerified ? 'yes' : 'pending'}
                        </p>
                      )}
                    </div>
                  );
                  break;
                case 'model_error':
                  content = <p className="text-danger">{String(data.error || event.message || 'Model error')}</p>;
                  break;
                default:
                  content = <pre className="text-xs text-text-muted">{shortArgs(data, 320)}</pre>;
              }

              return (
                <div key={event.id || index} className={`flex gap-3 p-3 rounded-control border ${borderColor} ${bgColor}`}>
                  <div className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center">
                    {icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono tabular-nums text-text-muted">{time}</span>
                      <span className="text-xs text-text-muted uppercase tracking-wide">
                        {event.type.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="mt-1">{content}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text">Purchases, Denials, and Receipts</h3>
        {attempts.length === 0 ? (
          <p className="text-text-secondary text-center py-8">No payment attempts yet.</p>
        ) : (
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Route</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Reason</th>
                  <th>Receipt / Tx</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {attempts.map((attempt: any) => {
                  const pConfig = paymentStatusConfig[attempt.status as PaymentStatus] || paymentStatusConfig.QUOTED;
                  return (
                    <tr key={attempt.id}>
                      <td className="font-mono text-sm font-medium text-text">{attempt.serviceKey}</td>
                      <td className="text-sm font-mono text-text-secondary">
                        {attempt.httpMethod} {attempt.route}
                      </td>
                      <td className="tabular-nums text-text">{formatUSDC(attempt.amountUnits)}</td>
                      <td>
                        <span className={`badge ${pConfig.color}`}>{pConfig.label}</span>
                      </td>
                      <td className="text-sm text-text-secondary">{attempt.denialCode || '—'}</td>
                      <td>
                        {attempt.transactionHash ? (
                          <a
                            href={`https://stellar.explorer/testnet/tx/${attempt.transactionHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent hover:underline text-sm font-mono"
                          >
                            {attempt.transactionHash.slice(0, 12)}…
                          </a>
                        ) : (
                          <span className="text-text-muted text-sm">—</span>
                        )}
                      </td>
                      <td className="text-text-secondary text-sm">
                        {formatRelativeTime(attempt.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {mission.report && (
        <div className="panel p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-medium text-text flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-success" />
              Research report available
            </h3>
            <div className="flex gap-2">
              <button onClick={() => downloadReport('markdown')} className="btn-secondary btn-sm">
                <Download className="w-4 h-4" /> Markdown
              </button>
              <button onClick={() => downloadReport('json')} className="btn-secondary btn-sm">
                <Download className="w-4 h-4" /> JSON
              </button>
            </div>
          </div>

          {showReport && report && (
            <div className="space-y-4">
              <div className="border-t border-border pt-4">
                <h4 className="font-medium text-text mb-2">Summary</h4>
                <p className="text-text-secondary whitespace-pre-wrap">{report.summary}</p>
              </div>
              <div className="border-t border-border pt-4">
                <h4 className="font-medium text-text mb-2">Full report</h4>
                <pre className="text-sm text-text-secondary whitespace-pre-wrap font-sans">
                  {report.bodyMarkdown}
                </pre>
              </div>
              {report.sources?.length > 0 && (
                <div className="border-t border-border pt-4">
                  <h4 className="font-medium text-text mb-2">Purchased sources</h4>
                  <ul className="space-y-2">
                    {report.sources.map((source: any, i: number) => (
                      <li key={i} className="text-sm text-text-secondary">
                        <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                          {source.title}
                        </a>
                        <span className="text-text-muted"> ({source.sourceDomain})</span>
                        {source.transactionHash && (
                          <a
                            href={`https://stellar.explorer/testnet/tx/${source.transactionHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-accent ml-2 inline-flex items-center gap-1"
                          >
                            receipt <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 text-xs text-text-muted">
        <DollarSign className="w-3 h-3" />
        Live audit data · Stellar Testnet USDC only · amounts from actual x402 payment challenges
      </div>
    </div>
  );
}
