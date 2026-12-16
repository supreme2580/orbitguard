import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Play, Pause, Square, CheckCircle, AlertCircle, Loader2, XCircle, Clock, DollarSign, TrendingUp, FileText, ExternalLink, Download, ChevronDown, ChevronUp } from 'lucide-react';
import { missionsApi } from '../lib/api';
import type { MissionStatus, PaymentStatus } from '@orbitguard/shared';
import { formatUSDC, formatRelativeTime } from '@orbitguard/shared';

const statusConfig: Record<MissionStatus, { label: string; color: string; icon: React.ReactNode }> = {
  DRAFT: { label: 'Draft', color: 'badge-neutral', icon: <Clock className="w-3 h-3" /> },
  AWAITING_APPROVAL: { label: 'Awaiting Approval', color: 'badge-warning', icon: <AlertCircle className="w-3 h-3" /> },
  APPROVED: { label: 'Approved', color: 'badge-success', icon: <CheckCircle className="w-3 h-3" /> },
  RUNNING: { label: 'Running', color: 'badge-info', icon: <Loader2 className="w-3 h-3 animate-spin" /> },
  COMPLETED: { label: 'Completed', color: 'badge-success', icon: <CheckCircle className="w-3 h-3" /> },
  PAUSED: { label: 'Paused', color: 'badge-warning', icon: <Pause className="w-3 h-3" /> },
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

export function MissionDetail() {
  const { id } = useParams<{ id: string }>();
  const [mission, setMission] = useState<any>(null);
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  useEffect(() => {
    if (id) loadMission();
  }, [id]);
  
  async function loadMission() {
    try {
      setLoading(true);
      const data = await missionsApi.get(id!);
      setMission(data);
      if (data.report) {
        const reportData = await missionsApi.getReport(id!);
        setReport(reportData);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load mission');
    } finally {
      setLoading(false);
    }
  }
  
  async function handleRun() {
    setExecuting(true);
    setError(null);
    try {
      const result = await missionsApi.run(id!);
      if (result.success) {
        await loadMission();
      } else {
        setError(result.error || 'Mission execution failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run mission');
    } finally {
      setExecuting(false);
    }
  }
  
  async function handlePause() {
    try {
      await missionsApi.pause(id!);
      await loadMission();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pause mission');
    }
  }
  
  async function handleResume() {
    try {
      await missionsApi.resume(id!);
      await loadMission();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resume mission');
    }
  }
  
  async function handleEnd() {
    try {
      await missionsApi.end(id!);
      await loadMission();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end mission');
    }
  }
  
  async function downloadReport(format: 'markdown' | 'json') {
    try {
      const content = await missionsApi.getReport(id!, format);
      const blob = new Blob([typeof content === 'string' ? content : JSON.stringify(content, null, 2)], {
        type: format === 'markdown' ? 'text/markdown' : 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `orbitguard-report-${id}.${format === 'markdown' ? 'md' : 'json'}`;
      a.click();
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
  
  if (error || !mission) {
    return (
      <div className="panel p-8 text-center">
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
  const progress = total > 0 ? (spent * 10000) / total / 100 : 0;
  
  return (
    <div className="space-y-6">
      {/* Header */}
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
        
        <div className="flex flex-wrap gap-2 ml-auto">
          {mission.status === 'APPROVED' && (
            <button onClick={handleRun} disabled={executing} className="btn-primary">
              {executing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {executing ? 'Running...' : 'Run mission'}
            </button>
          )}
          {mission.status === 'RUNNING' && (
            <>
              <button onClick={handlePause} disabled={executing} className="btn-secondary">
                <Pause className="w-4 h-4" /> Pause
              </button>
              <button onClick={handleEnd} disabled={executing} className="btn-danger">
                <Square className="w-4 h-4" /> End
              </button>
            </>
          )}
          {mission.status === 'PAUSED' && (
            <button onClick={handleResume} disabled={executing} className="btn-primary">
              <Play className="w-4 h-4" /> Resume
            </button>
          )}
          {mission.status === 'AWAITING_SOURCE_APPROVAL' && (
            <button onClick={handleRun} disabled={executing} className="btn-primary">
              {executing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {executing ? 'Continuing...' : 'Continue after approval'}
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
      
      {/* Budget Area */}
      <div className="panel p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-text-secondary text-sm">Spent / Approved</p>
            <p className="tabular-nums text-3xl font-semibold text-text">
              {formatUSDC(spent)} / {formatUSDC(total)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-text-secondary text-sm">Available</p>
            <p className="tabular-nums text-2xl font-semibold text-text">{formatUSDC(available)}</p>
          </div>
        </div>
        
        <div className="progress-bar">
          <div className="progress-fill" style={{ width: `${Math.min(progress, 100)}%` }} />
        </div>
        
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-sm">
          <div className="flex items-center gap-2 text-text-secondary">
            <DollarSign className="w-4 h-4" />
            <span>Per request: {formatUSDC(mission.maxPerRequestUnits)}</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary">
            <Clock className="w-4 h-4" />
            <span>Expires {formatRelativeTime(mission.expiresAt)}</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary">
            <TrendingUp className="w-4 h-4" />
            <span>Reserved: {formatUSDC(reserved)}</span>
          </div>
          <div className="flex items-center gap-2 text-text-secondary">
            <FileText className="w-4 h-4" />
            <span>Max purchases: {mission.maxPurchases}</span>
          </div>
        </div>
      </div>
      
      {/* Workflow */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Procurement workflow</h3>
        <div className="space-y-2">
          {(() => {
            const services: any[] = mission.services ?? [];
            const attempts: any[] = mission.paymentAttempts ?? [];
            const settledFor = (key: string) =>
              attempts.filter((p) => p.serviceKey === key && p.status === 'SETTLED').length;
            const steps = [
              {
                key: 'approval',
                label: 'Owner approved the purchase plan',
                status:
                  mission.status === 'APPROVED' ||
                  mission.status === 'RUNNING' ||
                  mission.status === 'COMPLETED'
                    ? 'Done'
                    : mission.status === 'DRAFT'
                      ? 'Needs review'
                      : 'Waiting',
              },
              ...services.map((s: any) => {
                const settled = settledFor(s.serviceKey);
                const attempted = attempts.some((p) => p.serviceKey === s.serviceKey);
                return {
                  key: s.serviceKey,
                  label: `Purchase ${s.serviceKey} (${s.httpMethod} ${new URL(s.routeTemplate).host})`,
                  status:
                    settled > 0
                      ? `Paid (${settled}/${s.maxCalls})`
                      : attempts.some((p) => p.serviceKey === s.serviceKey && p.status === 'DENIED')
                        ? 'Denied by policy'
                        : mission.status === 'RUNNING'
                          ? 'In progress'
                          : attempted
                            ? 'Needs review'
                            : 'Waiting',
                };
              }),
              {
                key: 'report',
                label: 'Prepare deliverable report',
                status: mission.report ? 'Done' : mission.status === 'COMPLETED' ? 'Done' : 'Waiting',
              },
              {
                key: 'receipts',
                label: 'Itemized receipts with on-chain evidence',
                status:
                  attempts.some((p) => p.status === 'SETTLED') && mission.report
                    ? 'Done'
                    : 'Waiting',
              },
            ];
            return steps.map((step: any, i: number) => (
              <div key={step.key} className="flex items-center gap-3 p-3 bg-surface-raised rounded-control">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                  step.status === 'Done' || step.status.startsWith('Paid') ? 'bg-success/20 text-success' :
                  step.status === 'In progress' || step.status === 'Needs review' ? 'bg-accent/20 text-accent' :
                  step.status === 'Denied by policy' ? 'bg-danger/20 text-danger' :
                  'bg-border text-text-muted'
                }`}>
                  {step.status === 'Done' || step.status.startsWith('Paid') ? (
                    <CheckCircle className="w-4 h-4" />
                  ) : step.status === 'In progress' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <span className="text-xs font-medium">{i + 1}</span>
                  )}
                </div>
                <div className="flex-1">
                  <p className="font-medium text-text">{step.label}</p>
                  <p className="text-xs text-text-secondary">{step.status}</p>
                </div>
              </div>
            ));
          })()}
        </div>
      </div>
      
      {/* Purchased Resources */}
      <div className="panel p-5 space-y-4">
        <h3 className="font-medium text-text mb-2">Purchased Resources</h3>
        
        {mission.paymentAttempts && mission.paymentAttempts.length > 0 ? (
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Method + Route</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Time</th>
                  <th>Source</th>
                  <th>Tx Hash</th>
                  <th>Policy</th>
                </tr>
              </thead>
              <tbody>
                {mission.paymentAttempts.map((p: any) => {
                  const pConfig = paymentStatusConfig[p.status as PaymentStatus] || paymentStatusConfig.QUOTED;
                  return (
                    <tr key={p.id}>
                      <td className="font-mono text-sm font-medium text-text">{p.serviceKey}</td>
                      <td className="text-sm font-mono text-text-secondary">{p.httpMethod} {p.route}</td>
                      <td className="tabular-nums text-text">{formatUSDC(p.amountUnits)}</td>
                      <td><span className={`badge ${pConfig.color}`}>{pConfig.label}</span></td>
                      <td className="text-text-secondary text-sm">{formatRelativeTime(p.createdAt)}</td>
                      <td>
                        {p.resourceUrl && (
                          <a href={p.resourceUrl} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline text-sm flex items-center gap-1">
                            <ExternalLink className="w-3 h-3" />
                            View
                          </a>
                        )}
                      </td>
                      <td>
                        {p.transactionHash && (
                          <a href={`https://stellar.expert/explorer/testnet/tx/${p.transactionHash}`} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline text-sm font-mono tabular-nums">
                            {p.transactionHash.slice(0, 12)}...
                          </a>
                        )}
                      </td>
                      <td className="text-sm text-text-secondary">{p.denialCode || 'Allowed'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-text-secondary text-center py-8">No purchases yet. Run the mission to start.</p>
        )}
      </div>
      
      {/* Report Section */}
      {mission.report && (
        <div className="panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-medium text-text">Research Report</h3>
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
            <div className="prose prose-invert max-w-none space-y-4">
              <div className="border-t border-border pt-4">
                <h4 className="font-medium text-text mb-2">Executive Summary</h4>
                <p className="text-text-secondary whitespace-pre-wrap">{report.summary}</p>
              </div>
              
              <div className="border-t border-border pt-4">
                <h4 className="font-medium text-text mb-2">Key Developments</h4>
                <div className="space-y-2">
                  {report.bodyMarkdown.split('\n\n').map((section: string, i: number) => (
                    section.trim() && <p key={i} className="text-text-secondary">{section}</p>
                  ))}
                </div>
              </div>
              
              {report.sources && report.sources.length > 0 && (
                <div className="border-t border-border pt-4">
                  <h4 className="font-medium text-text mb-2">Sources</h4>
                  <ul className="space-y-2">
                    {report.sources.map((src: any, i: number) => (
                      <li key={i} className="text-sm text-text-secondary">
                        <a href={src.url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                          {src.title}
                        </a>
                        <span className="text-text-muted"> ({src.sourceDomain})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
