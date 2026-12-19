import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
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
  Database,
  DollarSign,
  Download,
  ExternalLink,
  KeyRound,
  List,
  Loader2,
  Play,
  Shield,
  Terminal,
  Wallet,
  XCircle,
  Zap,
} from 'lucide-react';
import { aiApi, missionsApi, networkApi, walletApi, type AiProviderStatus, type WalletSignRequest } from '../lib/api';
import { getSessionLlmKey } from '../lib/sessionKey';
import { getWalletProvider, STELLAR_TESTNET_NETWORK } from '../lib/walletProvider';
import { useWalletStore } from '../hooks/useWalletStore';
import type { MissionStatus, PaymentStatus } from '@orbitguard/shared';
import { formatUSDC, formatRelativeTime } from '@orbitguard/shared';

const statusConfig: Record<MissionStatus, { label: string; color: string; icon: React.ReactNode }> = {
  DRAFT: { label: 'Draft · editable', color: 'badge-info', icon: <Clock className="w-3 h-3" /> },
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

/** Fallback plain-language explanations when the backend event lacks one. */
const FALLBACK_EXPLANATIONS: Record<string, string> = {
  MISSION_BUDGET_EXHAUSTED:
    'OrbitGuard prevented this purchase because the remaining mission budget was insufficient.',
  RECIPIENT_NOT_APPROVED:
    'OrbitGuard rejected the payment destination because it did not satisfy the payment security rules.',
  NETWORK_NOT_ALLOWED:
    'The seller requested payment on an unsupported network, so OrbitGuard rejected it.',
  ASSET_NOT_ALLOWED:
    'The seller requested an unsupported payment asset, so OrbitGuard rejected it.',
  TRUST_NOT_APPROVED:
    'This marketplace listing has a trust level OrbitGuard does not accept for autonomous purchasing.',
  PAYMENT_STATUS_UNCERTAIN:
    'Payment confirmation could not be established; OrbitGuard will not automatically retry.',
  PROVIDER_UNAVAILABLE:
    'The marketplace provider could not be reached, so the information could not be retrieved.',
};

function explanationFor(code: string | null | undefined, fallback?: string | null): string {
  if (fallback) return fallback;
  if (code && FALLBACK_EXPLANATIONS[code]) return FALLBACK_EXPLANATIONS[code]!;
  if (code) return `OrbitGuard blocked this action (${code}). The technical reason is in the audit record.`;
  return '';
}

function shortArgs(value: unknown, length = 200): string {
  try {
    const json = JSON.stringify(value ?? {});
    return json.length > length ? `${json.slice(0, length)}…` : json;
  } catch {
    return '{}';
  }
}

/** Human-readable title for a tool call. */
function toolTitle(name: string): string {
  switch (name) {
    case 'discover_available_services':
      return 'Marketplace search';
    case 'inspect_service':
      return 'Service inspection';
    case 'purchase_service':
      return 'Purchase requested';
    default:
      return name.replace(/_/g, ' ');
  }
}

/** Pretty-print a parameter key: city → City, air_quality → Air quality. */
function prettyKey(key: string): string {
  const spaced = key.replace(/_/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Readable rendering of an actual purchased payload. Shows only data the paid
 * service returned; complex/nested values fall back to raw JSON in a details
 * block that remains available for inspection.
 */
function PurchasedPayloadView({ payload }: { payload: unknown }) {
  if (payload === null || payload === undefined) {
    return (
      <p className="text-sm text-text-muted">
        No response data was recorded for this purchase.
      </p>
    );
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { __truncated?: boolean }).__truncated === true
  ) {
    const trunc = payload as { __truncated: boolean; __sizeBytes?: number; content?: string };
    return (
      <div className="space-y-2">
        <p className="text-xs text-warning">
          Response was large ({trunc.__sizeBytes?.toLocaleString?.() ?? 'unknown'} bytes) and is stored
          truncated. The raw stored content is available below.
        </p>
        <details className="text-xs">
          <summary className="cursor-pointer text-text-secondary hover:text-text">Raw stored content</summary>
          <pre className="mt-2 p-3 bg-bg rounded-control overflow-x-auto whitespace-pre-wrap break-all text-text-muted">
            {trunc.content}
          </pre>
        </details>
      </div>
    );
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { __raw?: string }).__raw !== undefined
  ) {
    return (
      <pre className="text-xs p-3 bg-bg rounded-control overflow-x-auto whitespace-pre-wrap break-all text-text-muted">
        {(payload as { __raw: string }).__raw}
      </pre>
    );
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return (
      <pre className="text-xs p-3 bg-bg rounded-control overflow-x-auto whitespace-pre-wrap break-all text-text-secondary">
        {JSON.stringify(payload, null, 2)}
      </pre>
    );
  }

  const record = payload as Record<string, unknown>;
  const scalarEntries = Object.entries(record).filter(
    ([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
  );
  const complexEntries = Object.entries(record).filter(([, v]) => {
    const t = typeof v;
    return t === 'object' && v !== null;
  });

  return (
    <div className="space-y-3">
      {scalarEntries.length > 0 && (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
          {scalarEntries.map(([key, value]) => (
            <div key={key} className="p-2.5 bg-surface-raised rounded-control min-w-0">
              <dt className="text-xs text-text-muted">{prettyKey(key)}</dt>
              <dd className="text-sm text-text font-medium break-words">{String(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {complexEntries.map(([key, value]) => (
        <details key={key} className="text-xs">
          <summary className="cursor-pointer text-text-secondary hover:text-text">
            {prettyKey(key)} (nested data)
          </summary>
          <pre className="mt-2 p-3 bg-bg rounded-control overflow-x-auto whitespace-pre-wrap break-all text-text-muted">
            {JSON.stringify(value, null, 2)}
          </pre>
        </details>
      ))}
      <details className="text-xs">
        <summary className="cursor-pointer text-text-muted hover:text-text-secondary">Raw response</summary>
        <pre className="mt-2 p-3 bg-bg rounded-control overflow-x-auto whitespace-pre-wrap break-all text-text-muted">
          {JSON.stringify(payload, null, 2)}
        </pre>
      </details>
    </div>
  );
}

/** Readable activity card for a model tool call, built from validated args only. */
function ToolCallCard({ data }: { data: Record<string, any> }) {
  const name = String(data.name ?? '');
  const args = (data.args ?? data.validatedArgs ?? {}) as Record<string, any>;
  const rationale = typeof data.rationale === 'string' ? data.rationale : null;

  const paramEntries =
    args && typeof args === 'object' && args.parameters && typeof args.parameters === 'object'
      ? Object.entries(args.parameters as Record<string, unknown>)
      : Object.entries(args ?? {}).filter(([k]) => k !== 'serviceKey' && k !== 'parameters');

  return (
    <div className="space-y-2 min-w-0">
      <p className="text-sm font-medium text-text">
        {toolTitle(name)}
        {typeof args.serviceKey === 'string' && (
          <span className="ml-2 font-mono text-accent">{args.serviceKey}</span>
        )}
      </p>

      {typeof args.query === 'string' && (
        <p className="text-sm text-text-secondary">
          Search: <span className="text-text">{args.query}</span>
        </p>
      )}

      {paramEntries.length > 0 && (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {paramEntries.map(([key, value]) => (
            <div key={key} className="p-2 bg-surface-raised rounded-control min-w-0">
              <dt className="text-xs text-text-muted">{prettyKey(key)}</dt>
              <dd className="text-sm text-text break-words">{String(value)}</dd>
            </div>
          ))}
        </dl>
      )}

      {rationale && (
        <p className="text-sm text-text-secondary">
          <span className="text-text-muted">Purpose:</span> {rationale}
        </p>
      )}

      <details className="text-xs">
        <summary className="cursor-pointer text-text-muted hover:text-text-secondary">
          Technical details
        </summary>
        <pre className="mt-2 p-2 bg-bg rounded-control overflow-x-auto whitespace-pre-wrap break-all text-text-muted">
          {toolTitle(name)}: {shortArgs(args, 600)}
        </pre>
      </details>
    </div>
  );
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
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Personal-wallet signing flow
  const { payerMode } = useWalletStore();
  const [signRequests, setSignRequests] = useState<WalletSignRequest[]>([]);
  const [signBusy, setSignBusy] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  // Smart auto-scroll state
  const activityContainerRef = useRef<HTMLDivElement>(null);
  const [pinnedToBottom, setPinnedToBottom] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);
  const lastEventCountRef = useRef(0);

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

  // While running with a personal wallet, poll for signing requests the
  // backend produced AFTER its policy gate approved a purchase.
  useEffect(() => {
    if (!id || mission?.status !== 'RUNNING' || payerMode !== 'personal') {
      setSignRequests([]);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const result = await walletApi.signRequests();
        if (!cancelled) setSignRequests(result.items);
      } catch {
        // Transient; next poll retries.
      }
    };
    poll();
    const interval = window.setInterval(poll, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [id, mission?.status, payerMode]);

  // Smart auto-scroll: follow the latest event only while the user is near the
  // bottom; never fight an upward scroll. New events still arrive either way.
  useEffect(() => {
    const container = activityContainerRef.current;
    if (!container) return;
    if (activityTrace.length > lastEventCountRef.current) {
      if (pinnedToBottom) {
        container.scrollTop = container.scrollHeight;
        setUnseenCount(0);
      } else {
        setUnseenCount((c) => c + (activityTrace.length - lastEventCountRef.current));
      }
    }
    lastEventCountRef.current = activityTrace.length;
  }, [activityTrace, pinnedToBottom]);

  function handleActivityScroll() {
    const container = activityContainerRef.current;
    if (!container) return;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    const nearBottom = distanceFromBottom < 48;
    setPinnedToBottom(nearBottom);
    if (nearBottom) setUnseenCount(0);
  }

  function jumpToLatest() {
    const container = activityContainerRef.current;
    if (container) container.scrollTop = container.scrollHeight;
    setPinnedToBottom(true);
    setUnseenCount(0);
  }

  async function handleRun() {
    if (!id) return;
    setExecuting(true);
    setError(null);
    setActivityTrace([]);
    lastEventCountRef.current = 0;
    try {
      const result = await missionsApi.run(id, {
        userLlmApiKey: getSessionLlmKey(id),
        paymentWallet: payerMode,
      });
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
    setDownloadError(null);
    try {
      if (format === 'markdown') {
        // Raw TEXT download: never JSON-parsed, UTF-8, .md filename.
        const content = await missionsApi.downloadReportMarkdown(id);
        const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
        triggerDownload(blob, `orbitguard-report-${id}.md`);
      } else {
        const envelope = await missionsApi.downloadReportJson(id);
        const blob = new Blob([JSON.stringify(envelope, null, 2)], {
          type: 'application/json;charset=utf-8',
        });
        triggerDownload(blob, `orbitguard-report-${id}.json`);
      }
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Failed to download report');
    }
  }

  function triggerDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  /** Sign a backend-authorized payment request with the connected wallet. */
  async function handleSignRequest(request: WalletSignRequest, reject: boolean) {
    setSignBusy(true);
    setSignError(null);
    try {
      if (reject) {
        await walletApi.completeSignRequest(request.id, {
          error: 'The user rejected this request.',
        });
      } else {
        const provider = await getWalletProvider();
        if (!provider) {
          throw new Error('Wallet extension not available in this browser.');
        }

        // Re-check the wallet's ACTUAL network immediately before signing.
        const network = await provider.getNetwork();
        if (network.error || network.network !== STELLAR_TESTNET_NETWORK) {
          await walletApi.completeSignRequest(request.id, {
            error:
              'Wallet is not on Stellar Testnet. Switch the network in your wallet extension and try again.',
          });
          throw new Error('Wallet is not on Stellar Testnet — signing refused.');
        }

        const signed = await provider.signAuthEntry(request.authEntryXdr, {
          networkPassphrase: request.networkPassphrase,
          address: request.address ?? request.walletAddress,
        });
        if (signed.error || !signed.signedAuthEntry) {
          await walletApi.completeSignRequest(request.id, {
            error: signed.error?.message ?? 'Wallet returned no signature.',
          });
          throw new Error(signed.error?.message ?? 'Wallet returned no signature.');
        }
        await walletApi.completeSignRequest(request.id, {
          signedAuthEntry: signed.signedAuthEntry,
        });
      }
      setSignRequests((current) => current.filter((r) => r.id !== request.id));
    } catch (err) {
      setSignError(err instanceof Error ? err.message : 'Signing failed');
    } finally {
      setSignBusy(false);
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
  const attempts: any[] = mission.paymentAttempts || [];
  const settledAttempts = attempts.filter((p) => p.status === 'SETTLED');
  const deniedCount = attempts.filter((p) => p.status === 'DENIED').length;
  const keySource = hasSessionKey
    ? 'Your session NVIDIA key'
    : providerStatus?.defaultProviderAvailable
      ? "OrbitGuard's NVIDIA key"
      : 'No NVIDIA key configured';
  const payerLabel =
    mission.paymentWallet === 'personal' && mission.paymentWalletAddress
      ? `Your wallet ${String(mission.paymentWalletAddress).slice(0, 8)}…`
      : 'OrbitGuard demo wallet';
  const isRunning = mission.status === 'RUNNING' || executing;
  const pendingSignRequest = signRequests[0] ?? null;
  const toolCallCount = activityTrace.filter((e) => e.type === 'tool_call').length;

  return (
    <div className="space-y-6 min-w-0">
      <div className="page-header flex-row flex-wrap gap-4">
        <div className="min-w-0">
          <Link to="/missions" className="btn-ghost mb-4">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="page-title m-0 break-words">{mission.name}</h1>
            <span className={`badge ${config.color} flex items-center gap-1.5`}>
              {config.icon}
              {config.label}
            </span>
          </div>
          <p className="page-subtitle break-words">{mission.goal}</p>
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
          <span className="break-words">{error}</span>
        </div>
      )}

      <div className="panel p-5 space-y-4 min-w-0">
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
          <div className="flex items-center gap-2 text-text-secondary min-w-0">
            <CreditCard className="w-4 h-4 shrink-0" />
            <span className="truncate">Reserved: {formatUSDC(reserved)} USDC</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary min-w-0">
            <Clock className="w-4 h-4 shrink-0" />
            <span className="truncate">Expires {formatRelativeTime(mission.expiresAt)}</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary min-w-0">
            <Zap className="w-4 h-4 shrink-0" />
            <span className="truncate">{keySource}</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary min-w-0">
            <Wallet className="w-4 h-4 shrink-0" />
            <span className="truncate" title={payerLabel}>
              Pays from: {payerLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary min-w-0">
            <List className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {settledAttempts.length} settled · {deniedCount} denied
            </span>
          </div>
        </div>
      </div>

      {/* Wallet signing modal — personal wallet only */}
      {pendingSignRequest && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Wallet signature required"
        >
          <div className="panel w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center gap-3">
              <KeyRound className="w-6 h-6 text-accent shrink-0" />
              <h3 className="font-medium text-text">Your wallet signature is required</h3>
            </div>
            <p className="text-sm text-text-secondary break-words">
              OrbitGuard has already checked this purchase against your budget and payment policy. Your
              wallet will now be asked to sign the exact payment authorization for:{' '}
              <span className="text-text">{pendingSignRequest.description}</span>
            </p>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
              <div className="p-2.5 bg-surface-raised rounded-control min-w-0">
                <dt className="text-xs text-text-muted">Signing wallet</dt>
                <dd className="font-mono text-xs text-text break-all">{pendingSignRequest.walletAddress}</dd>
              </div>
              <div className="p-2.5 bg-surface-raised rounded-control min-w-0">
                <dt className="text-xs text-text-muted">Network</dt>
                <dd className="text-text">
                  {pendingSignRequest.networkPassphrase ?? 'Stellar Testnet'}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-text-muted">
              The request expires {formatRelativeTime(pendingSignRequest.expiresAt)}. Your wallet will
              verify the network is Testnet before signing. If you reject or ignore it, no payment is
              made and OrbitGuard will not retry automatically.
            </p>
            {signError && (
              <p className="text-sm text-danger break-words">{signError}</p>
            )}
            <div className="flex flex-wrap gap-2 justify-end">
              <button
                type="button"
                className="btn-secondary"
                disabled={signBusy}
                onClick={() => handleSignRequest(pendingSignRequest, true)}
              >
                Reject
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={signBusy}
                onClick={() => handleSignRequest(pendingSignRequest, false)}
              >
                {signBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Signing...
                  </>
                ) : (
                  <>
                    <Wallet className="w-4 h-4" /> Sign in wallet
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="panel p-5 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-medium text-text flex items-center gap-2">
            <Brain className="w-5 h-5 text-accent" />
            Live Agent Activity
          </h3>
          <div className="flex flex-wrap gap-2">
            <span className="badge badge-accent">{toolCallCount} tool calls</span>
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
            {isRunning ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Nemotron is working — activity will appear here.
              </span>
            ) : (
              'No activity yet. Run the mission to start the agent.'
            )}
          </p>
        ) : (
          <div className="relative">
            <div
              ref={activityContainerRef}
              onScroll={handleActivityScroll}
              className="space-y-2 max-h-[520px] overflow-y-auto pr-1"
            >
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
                        {data.paymentWallet === 'personal' && data.paymentWalletAddress
                          ? ` · paying from ${String(data.paymentWalletAddress).slice(0, 8)}…`
                          : ''}
                      </p>
                    );
                    break;
                  case 'model_reasoning':
                    // Never render a blank reasoning event: only meaningful,
                    // model-generated content reaches this branch.
                    content = data.summary ? (
                      <p className="text-text-secondary break-words">{String(data.summary)}</p>
                    ) : null;
                    break;
                  case 'tool_call':
                    content = <ToolCallCard data={data} />;
                    break;
                  case 'tool_result': {
                    const result = (data.result ?? {}) as Record<string, any>;
                    const outcomeLine =
                      typeof result.explanation === 'string'
                        ? result.explanation
                        : typeof result.reason === 'string'
                          ? result.reason
                          : null;
                    const stateLine =
                      typeof result.status === 'string'
                        ? result.status
                        : typeof result.outcome === 'string'
                          ? result.outcome
                          : null;
                    content = (
                      <div className="min-w-0">
                        <p className="text-text-secondary">
                          Result for <span className="font-mono">{String(data.name)}</span>
                          {stateLine ? ` · ${String(stateLine)}` : ''}
                        </p>
                        {outcomeLine && (
                          <p className="text-xs text-text-secondary mt-1 break-words">{outcomeLine}</p>
                        )}
                        {typeof result.count === 'number' && Array.isArray(result.serviceKeys) && (
                          <p className="text-xs text-text-muted mt-1">
                            Found {result.count} service(s): {result.serviceKeys.join(', ')}
                          </p>
                        )}
                      </div>
                    );
                    break;
                  }
                  case 'policy_decision': {
                    const denied = data.status === 'DENIED' || data.status === 'denied';
                    const explanation = explanationFor(
                      data.denialCode ? String(data.denialCode) : null,
                      data.explanation ? String(data.explanation) : null
                    );
                    content = (
                      <div className="min-w-0">
                        <p
                          className={`font-medium ${
                            denied ? 'text-danger' : data.status === 'settled' ? 'text-success' : 'text-text'
                          }`}
                        >
                          {denied
                            ? 'OrbitGuard blocked this purchase'
                            : data.status === 'settled'
                              ? 'OrbitGuard approved this purchase'
                              : `OrbitGuard policy: ${String(data.status || '').toUpperCase()}`}
                        </p>
                        {explanation && (
                          <p className="text-sm text-text-secondary mt-1 break-words">{explanation}</p>
                        )}
                        {data.amountUnits !== undefined && (
                          <p className="text-xs text-text-secondary mt-1">
                            Amount: {formatUSDC(Number(data.amountUnits))} USDC · signer invoked:{' '}
                            {denied ? 'No' : 'Yes'}
                            {data.payer === 'personal' && data.payerAddress
                              ? ` · wallet ${String(data.payerAddress).slice(0, 8)}…`
                              : ''}
                          </p>
                        )}
                        {data.transactionHash && (
                          <p className="text-xs font-mono text-text-muted mt-1 break-all">
                            Tx: {String(data.transactionHash)}
                          </p>
                        )}
                        {data.denialCode && (
                          <details className="text-xs mt-1">
                            <summary className="cursor-pointer text-text-muted hover:text-text-secondary">
                              Technical details
                            </summary>
                            <p className="mt-1 font-mono text-text-muted break-all">
                              {String(data.denialCode)}
                            </p>
                          </details>
                        )}
                      </div>
                    );
                    break;
                  }
                  case 'settlement':
                    content = (
                      <div className="min-w-0">
                        <p className="font-medium text-success">Payment settled on-chain</p>
                        {data.transactionHash && (
                          <p className="text-xs text-text-secondary break-all">
                            <a
                              href={`https://stellar.expert/explorer/testnet/tx/${data.transactionHash}`}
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
                    content = (
                      <p className="text-danger break-words">
                        {String(data.error || event.message || 'Model error')}
                      </p>
                    );
                    break;
                  case 'report_generation':
                    content = (
                      <p className="text-text-secondary">Nemotron finished and produced the final answer.</p>
                    );
                    break;
                  default:
                    content = <pre className="text-xs text-text-muted break-all">{shortArgs(data, 320)}</pre>;
                }

                // Blank reasoning events are never rendered.
                if (event.type === 'model_reasoning' && content === null) return null;

                return (
                  <div
                    key={event.id || index}
                    className={`flex gap-3 p-3 rounded-control border ${borderColor} ${bgColor}`}
                  >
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

            {!pinnedToBottom && (
              <button
                type="button"
                onClick={jumpToLatest}
                className="btn-secondary btn-sm absolute bottom-2 left-1/2 -translate-x-1/2 shadow-lg"
              >
                <ChevronDown className="w-4 h-4" />
                {unseenCount > 0 ? `New activity (${unseenCount}) — jump to latest` : 'Jump to latest'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Purchased Information — the actual data paid for, from real payloads */}
      <div className="panel p-5 space-y-4 min-w-0">
        <h3 className="font-medium text-text flex items-center gap-2">
          <Database className="w-5 h-5 text-accent" />
          Purchased Information
        </h3>
        <p className="text-xs text-text-muted">
          Only data actually returned by paid services is shown here. Denied or failed requests never
          display a payload.
        </p>
        {settledAttempts.length === 0 ? (
          <p className="text-text-secondary text-center py-6">No settled purchases yet.</p>
        ) : (
          <div className="space-y-4">
            {settledAttempts.map((attempt) => {
              const params = extractRequestParams(attempt);
              return (
                <div key={attempt.id} className="p-4 rounded-control border border-border bg-surface-raised space-y-3 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-medium text-text">{attempt.serviceKey}</span>
                    <span className="badge badge-neutral uppercase">
                      {attempt.httpMethod === 'POST' && String(attempt.route || '').includes('/mcp')
                        ? 'MCP'
                        : `HTTP ${attempt.httpMethod}`}
                    </span>
                    <span className="badge badge-success">Settled</span>
                    <span className="text-xs text-text-muted ml-auto">
                      {formatRelativeTime(attempt.createdAt)}
                    </span>
                  </div>

                  <p className="text-xs font-mono text-text-secondary break-all">
                    {attempt.httpMethod} {attempt.resourceUrl || attempt.route}
                  </p>

                  {params.length > 0 && (
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {params.map(([key, value]) => (
                        <div key={key} className="p-2 bg-surface rounded-control min-w-0">
                          <dt className="text-xs text-text-muted">{prettyKey(key)}</dt>
                          <dd className="text-sm text-text break-words">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}

                  <PurchasedPayloadView payload={attempt.responsePayload} />

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary border-t border-border pt-3">
                    <span className="tabular-nums">Paid: {formatUSDC(attempt.amountUnits)} USDC</span>
                    {attempt.transactionHash ? (
                      <a
                        href={`https://stellar.expert/explorer/testnet/tx/${attempt.transactionHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent hover:underline font-mono break-all inline-flex items-center gap-1"
                      >
                        {attempt.transactionHash.slice(0, 16)}…
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="text-text-muted">Transaction: none recorded</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Purchases, Denials, and Receipts */}
      <div className="panel p-5 space-y-4 min-w-0">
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
                {attempts.map((attempt) => {
                  const pConfig =
                    paymentStatusConfig[attempt.status as PaymentStatus] || paymentStatusConfig.QUOTED;
                  const reason =
                    attempt.status === 'DENIED' || attempt.status === 'UNCERTAIN'
                      ? explanationFor(attempt.denialCode, attempt.denialExplanation)
                      : '—';
                  return (
                    <tr key={attempt.id}>
                      <td className="font-mono text-sm font-medium text-text">{attempt.serviceKey}</td>
                      <td className="text-sm font-mono text-text-secondary break-all max-w-[220px]">
                        {attempt.httpMethod} {attempt.route}
                      </td>
                      <td className="tabular-nums text-text">{formatUSDC(attempt.amountUnits)}</td>
                      <td>
                        <span className={`badge ${pConfig.color}`}>{pConfig.label}</span>
                      </td>
                      <td className="text-sm text-text-secondary max-w-[260px]">
                        <span className="break-words">{reason}</span>
                        {attempt.denialCode && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-xs text-text-muted">Code</summary>
                            <span className="font-mono text-xs text-text-muted break-all">
                              {attempt.denialCode}
                            </span>
                          </details>
                        )}
                      </td>
                      <td>
                        {attempt.transactionHash ? (
                          <a
                            href={`https://stellar.expert/explorer/testnet/tx/${attempt.transactionHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent hover:underline text-sm font-mono break-all"
                          >
                            {attempt.transactionHash.slice(0, 12)}…
                          </a>
                        ) : (
                          <span className="text-text-muted text-sm">—</span>
                        )}
                      </td>
                      <td className="text-text-secondary text-sm whitespace-nowrap">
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

      {mission.report && report && (
        <div className="panel p-5 space-y-4 min-w-0">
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

          {downloadError && (
            <p className="text-sm text-danger break-words">{downloadError}</p>
          )}

          {showReport && (
            <div className="space-y-4">
              <div className="border-t border-border pt-4">
                <p className="text-xs text-text-muted mb-2">{report.reportMetadata?.summary ?? report.summary}</p>
                {/* The model's Markdown answer, rendered as text — never JSON-parsed. */}
                <div className="markdown-body">
                  <ReactMarkdown>{String(report.content ?? '')}</ReactMarkdown>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 text-xs text-text-muted">
        <DollarSign className="w-3 h-3 shrink-0" />
        <span className="break-words">
          Live audit data · Stellar Testnet USDC only · amounts from actual x402 payment challenges
        </span>
      </div>
    </div>
  );
}

/** Extract request parameters from a settled attempt's recorded route/URL. */
function extractRequestParams(attempt: any): Array<[string, string]> {
  const url = attempt.resourceUrl || attempt.route || '';
  try {
    const parsed = new URL(url, 'https://placeholder.invalid');
    const entries = [...parsed.searchParams.entries()];
    return entries.map(([k, v]) => [k, v] as [string, string]);
  } catch {
    return [];
  }
}
