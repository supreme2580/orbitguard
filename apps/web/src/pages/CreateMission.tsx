import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, CheckCircle, Info, Key, Zap, ChevronDown, ChevronUp, ExternalLink } from 'lucide-react';
import { missionsApi, servicesApi, aiApi, type DiscoveredService, type AiProviderStatus } from '../lib/api';
import { formatUSDC, parseUSDC } from '@orbitguard/shared';
import { useWalletStore } from '../hooks/useWalletStore';
import { setSessionLlmKey } from '../lib/sessionKey';

export function CreateMission() {
  const navigate = useNavigate();
  const { usdcBalanceUnits, balancesAvailable } = useWalletStore();

  const [goal, setGoal] = useState(
    'Prepare a comprehensive city intelligence brief for Lagos using current weather and any available air-quality information. Purchase the relevant information from approved services, summarize the findings and provide a receipt for every paid resource. Explain what you could not obtain and why.'
  );

  // Default budget sized to live Rail402 demo catalog (weather/air_quality ~0.001 USDC each)
  const [totalBudgetUsdc, setTotalBudgetUsdc] = useState('0.01');
  const [expiryMinutes, setExpiryMinutes] = useState(30);

  const [catalog, setCatalog] = useState<DiscoveredService[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // AI Agent mode - always AI-assisted now
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null);
  const [userApiKey, setUserApiKey] = useState('');
  const [userApiKeyValidating, setUserApiKeyValidating] = useState(false);
  const [userApiKeyValid, setUserApiKeyValid] = useState<boolean | null>(null);
  const [showUserKeyInput, setShowUserKeyInput] = useState(false);
  const [selectedAuthMode, setSelectedAuthMode] = useState<'default' | 'user'>('default');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const maxBudgetUsdc = formatUSDC(usdcBalanceUnits);

  // Fetch provider status on mount
  useEffect(() => {
    aiApi.getProviderStatus().then(setProviderStatus).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setCatalogLoading(true);
        setCatalogError(null);
        const result = await servicesApi.list();
        if (!cancelled) setCatalog(result.services);
      } catch (err) {
        if (!cancelled) {
          setCatalogError(err instanceof Error ? err.message : 'Failed to load marketplace');
          setCatalog([]);
        }
      } finally {
        if (!cancelled) setCatalogLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-select auth mode based on provider availability
  useEffect(() => {
    if (providerStatus?.defaultProviderAvailable) {
      setSelectedAuthMode('default');
      setShowUserKeyInput(false);
    } else {
      setSelectedAuthMode('user');
      setShowUserKeyInput(true);
    }
  }, [providerStatus?.defaultProviderAvailable]);

  function validate(): boolean {
    const newErrors: Record<string, string> = {};
    let valid = true;

    if (!goal.trim() || goal.length < 10) {
      newErrors.goal = 'Mission prompt must be at least 10 characters';
      valid = false;
    }

    let totalUnits = 0;
    try {
      totalUnits = parseUSDC(totalBudgetUsdc);
    } catch {
      newErrors.totalBudgetUsdc = 'Invalid amount format';
      valid = false;
    }

    if (totalUnits <= 0) {
      newErrors.totalBudgetUsdc = 'Total budget must be positive';
      valid = false;
    }
    if (totalUnits > parseUSDC('1.00')) {
      newErrors.totalBudgetUsdc = 'Total budget cannot exceed 1.00 USDC for MVP';
      valid = false;
    }
    if (balancesAvailable && totalUnits > usdcBalanceUnits) {
      newErrors.totalBudgetUsdc = `Total budget exceeds wallet balance (${maxBudgetUsdc} USDC)`;
      valid = false;
    }

    if (expiryMinutes < 5 || expiryMinutes > 120) {
      newErrors.expiryMinutes = 'Expiry must be 5-120 minutes';
      valid = false;
    }

    // AI authentication validation
    if (selectedAuthMode === 'user' && !userApiKey.trim()) {
      newErrors.userApiKey = 'Please enter your NVIDIA API key';
      valid = false;
    }
    if (selectedAuthMode === 'default' && !providerStatus?.defaultProviderAvailable) {
      newErrors.auth = 'No default NVIDIA API key configured on server';
      valid = false;
    }

    setErrors(newErrors);
    return valid;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    if (!validate()) return;

    setSubmitting(true);
    try {
      const userLlmApiKey = selectedAuthMode === 'user' ? userApiKey.trim() : undefined;
      const result = await missionsApi.create({
        goal,
        totalBudgetUsdc,
        expiryMinutes,
      });
      // The key belongs to this browser tab, not the mission or the backend.
      // It is excluded from mission creation and is sent to the API only on the
      // user's explicit validate/run actions.
      if (userLlmApiKey) setSessionLlmKey(result.missionId, userLlmApiKey);
      setUserApiKey('');
      navigate(`/missions/${result.missionId}/approval`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Failed to create mission');
    } finally {
      setSubmitting(false);
    }
  }

  // Collapsed marketplace reference panel
  const [showMarketplace, setShowMarketplace] = useState(false);

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="page-header flex-row flex-wrap gap-4">
        <div>
          <Link to="/missions" className="btn-ghost mb-4">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <span className="page-eyebrow">WORKSPACE / MISSIONS</span>
          <h1 className="page-title">Create mission</h1>
          <p className="page-subtitle">
            Describe what you want accomplished and set a spending budget. Nemotron will discover services and execute autonomously.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Mission Prompt */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Mission Instructions</legend>
          <div>
            <label htmlFor="goal" className="label">What should the agent do?</label>
            <textarea
              id="goal"
              className={`textarea ${errors.goal ? 'border-danger' : ''}`}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              rows={5}
              placeholder="e.g., Prepare a comprehensive Lagos intelligence report. Find current weather, air quality, and other useful information available through the marketplace. Explain findings, identify limitations, and provide sources and payment receipts."
            />
            {errors.goal && <p className="text-xs text-danger mt-1">{errors.goal}</p>}
          </div>
          <p className="text-xs text-text-muted">
            This prompt is sent directly to Nemotron 3 Ultra. Be specific about the outcome you want.
          </p>
        </fieldset>

        {/* Budget */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Spending Budget</legend>
          <div>
            <label htmlFor="totalBudget" className="label">Total budget (USDC)</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">$</span>
              <input
                id="totalBudget"
                type="text"
                className={`input pl-7 ${errors.totalBudgetUsdc ? 'border-danger' : ''}`}
                value={totalBudgetUsdc}
                onChange={(e) => setTotalBudgetUsdc(e.target.value)}
              />
            </div>
            {errors.totalBudgetUsdc && <p className="text-xs text-danger mt-1">{errors.totalBudgetUsdc}</p>}
            <p className="text-xs text-text-muted mt-1">
              Max: {maxBudgetUsdc} USDC ({balancesAvailable ? 'wallet balance' : 'wallet balance unavailable'})
            </p>
            <p className="text-xs text-text-muted mt-2">
              OrbitGuard will authorize purchases individually against their actual payment requirements.
              Any purchase that exceeds the remaining budget will be rejected before signing.
            </p>
          </div>
          <div>
            <label htmlFor="expiryMinutes" className="label">Mission expiry (minutes)</label>
            <input
              id="expiryMinutes"
              type="number"
              min={5}
              max={120}
              className={`input ${errors.expiryMinutes ? 'border-danger' : ''}`}
              value={expiryMinutes}
              onChange={(e) => setExpiryMinutes(parseInt(e.target.value, 10) || 0)}
            />
            {errors.expiryMinutes && <p className="text-xs text-danger mt-1">{errors.expiryMinutes}</p>}
          </div>
        </fieldset>

        {/* NVIDIA Authentication */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2 flex items-center gap-2">
            <Zap className="w-4 h-4 text-accent" />
            AI Provider (Nemotron 3 Ultra 550B A55B)
          </legend>

          <p className="text-sm text-text-secondary flex items-center gap-1">
            <Info className="w-3 h-3" />
            {providerStatus?.notice}
          </p>
          <p className="text-xs text-text-muted flex items-center gap-1">
            <Info className="w-3 h-3" />
            {providerStatus?.budgetNotice}
          </p>

          <div className="space-y-3">
            {/* OrbitGuard default key option */}
            {providerStatus?.defaultProviderAvailable ? (
              <label className="flex items-start gap-3 cursor-pointer p-4 rounded-control border border-border hover:border-accent/40 transition-colors">
                <input
                  type="radio"
                  name="authMode"
                  className="w-4 h-4 mt-0.5 accent-accent border-border bg-surface-raised rounded-control"
                  checked={selectedAuthMode === 'default'}
                  onChange={() => { setSelectedAuthMode('default'); setShowUserKeyInput(false); }}
                />
                <div>
                  <p className="font-medium text-text">Use OrbitGuard demo key</p>
                  <p className="text-sm text-text-secondary mt-0.5">
                    Uses the server-configured NVIDIA API key. No key entry required.
                  </p>
                  <p className="text-xs text-text-muted mt-1">
                    Model: {providerStatus?.model} · Provider: {providerStatus?.provider}
                  </p>
                </div>
              </label>
            ) : (
              <div className="p-4 rounded-control border border-warning/30 bg-warning/5">
                <p className="font-medium text-text">Use OrbitGuard demo key</p>
                <p className="text-sm text-text-secondary mt-0.5">
                  Not available — no default NVIDIA API key configured on the server.
                </p>
              </div>
            )}

            {/* User's own key option */}
            <label className="flex items-start gap-3 cursor-pointer p-4 rounded-control border border-border hover:border-accent/40 transition-colors">
              <input
                type="radio"
                name="authMode"
                className="w-4 h-4 mt-0.5 accent-accent border-border bg-surface-raised rounded-control"
                checked={selectedAuthMode === 'user'}
                onChange={() => { setSelectedAuthMode('user'); setShowUserKeyInput(true); }}
              />
              <div className="flex-1">
                <p className="font-medium text-text">Use my own NVIDIA API key</p>
                <p className="text-sm text-text-secondary mt-0.5">
                  Enter your NVIDIA API key below. It is sent only to OrbitGuard's backend over the secure API connection,
                  never to NVIDIA directly from the browser. Keys are not stored, logged, or persisted.
                </p>

                {showUserKeyInput && (
                  <div className="space-y-3 mt-3">
                    <div>
                      <label htmlFor="userApiKey" className="label">NVIDIA API Key</label>
                      <div className="relative">
                        <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" />
                        <input
                          id="userApiKey"
                          type="password"
                          className={`input pl-10 ${userApiKeyValid === false ? 'border-danger' : userApiKeyValid === true ? 'border-success' : ''}`}
                          value={userApiKey}
                          onChange={(e) => { setUserApiKey(e.target.value); setUserApiKeyValid(null); }}
                          placeholder="nvapi-..."
                          autoComplete="off"
                        />
                        {userApiKeyValidating && (
                          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-text-muted" />
                        )}
                        {userApiKeyValid === true && (
                          <CheckCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-success" />
                        )}
                        {userApiKeyValid === false && (
                          <AlertCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-danger" />
                        )}
                      </div>
                      <div className="flex gap-2 mt-2">
                        <button
                          type="button"
                          className="btn-secondary text-sm"
                          onClick={async () => {
                            if (!userApiKey.trim()) return;
                            setUserApiKeyValidating(true);
                            try {
                              const result = await aiApi.validateKey(userApiKey);
                              setUserApiKeyValid(result.valid);
                            } catch {
                              setUserApiKeyValid(false);
                            } finally {
                              setUserApiKeyValidating(false);
                            }
                          }}
                          disabled={userApiKeyValidating || !userApiKey.trim()}
                        >
                          Validate connection
                        </button>
                        {userApiKey && (
                          <button
                            type="button"
                            className="btn-ghost text-sm text-danger"
                            onClick={() => { setUserApiKey(''); setUserApiKeyValid(null); }}
                          >
                            Clear key
                          </button>
                        )}
                      </div>
                      {userApiKeyValid === true && (
                        <p className="text-xs text-success">Connection validated — Nemotron 3 Ultra is reachable</p>
                      )}
                      {userApiKeyValid === false && (
                        <p className="text-xs text-danger">Invalid key or connection failed</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </label>
          </div>

          {(errors.auth || errors.userApiKey) && (
            <p className="text-xs text-danger">{errors.auth || errors.userApiKey}</p>
          )}
        </fieldset>

        {/* Optional collapsed marketplace reference panel */}
        <fieldset className="panel p-5 space-y-4">
          <button
            type="button"
            className="flex items-center justify-between w-full text-left p-2 rounded-control hover:bg-surface-raised transition-colors"
            onClick={() => setShowMarketplace(!showMarketplace)}
            aria-expanded={showMarketplace}
          >
            <div className="flex items-center gap-2">
              <ExternalLink className="w-4 h-4 text-text-secondary" />
              <span className="font-medium text-text">View available Rail402 services on Testnet</span>
            </div>
            {showMarketplace ? <ChevronUp className="w-4 h-4 text-text-secondary" /> : <ChevronDown className="w-4 h-4 text-text-secondary" />}
          </button>

          {showMarketplace && (
            <div className="max-h-[240px] overflow-y-auto scrollbar-hide space-y-2 pt-2 border-t border-border"
                 style={{ scrollbarWidth: 'none' }}>
              {catalogLoading ? (
                <div className="space-y-2">
                  <div className="skeleton h-12" />
                  <div className="skeleton h-12" />
                </div>
              ) : catalogError ? (
                <div className="p-4 border border-warning/30 bg-warning/5 rounded-control text-sm text-text-secondary">
                  Marketplace unavailable: {catalogError}. Visit the <Link to="/services" className="text-accent hover:underline">Services page</Link> to retry.
                </div>
              ) : catalog.length === 0 ? (
                <p className="text-sm text-text-secondary">
                  No Testnet listings currently available. OrbitGuard never invents services.
                </p>
              ) : (
                <div className="space-y-1">
                  {catalog.map((service) => (
                    <div
                      key={`${service.listingId}:${service.resourceUrl}`}
                      className="p-3 rounded-control border border-border bg-surface-raised"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm text-text">{service.serviceKey}</span>
                        {service.trust === 'domain_verified' && (
                          <span className="badge badge-success">domain verified</span>
                        )}
                        {service.trust === 'origin_verified' && (
                          <span className="badge badge-info">origin verified</span>
                        )}
                        {service.trust === 'settled' && (
                          <span className="badge badge-warning">settled only</span>
                        )}
                        <span className="badge badge-neutral uppercase">{service.resourceType}</span>
                        <span className="badge badge-neutral">{service.method}</span>
                      </div>
                      <p className="text-sm text-text-secondary mt-1">{service.description}</p>
                      <div className="flex flex-wrap gap-4 mt-2 text-xs text-text-muted">
                        <span className="flex items-center gap-1">
                          <span className="font-mono">{formatUSDC(service.priceUnits)} USDC</span>
                        </span>
                        <span className="flex items-center gap-1 font-mono">
                          <span>{new URL(service.resourceUrl).host}</span>
                        </span>
                        <span className="text-xs">
                          {service.settlements.toLocaleString()} settlements
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </fieldset>

        {/* Submit */}
        <div className="flex gap-3 pt-4">
          <button type="button" onClick={() => navigate(-1)} className="btn-secondary flex-1">
            <ArrowLeft className="w-4 h-4" />
            Cancel
          </button>
          <button type="submit" disabled={submitting} className="btn-primary flex-1">
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Creating...
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4" />
                Create mission
              </>
            )}
          </button>
        </div>

        {submitError && (
          <div className="panel p-4 border-danger/30 bg-danger/5">
            <div className="flex items-center gap-2 text-danger">
              <AlertCircle className="w-5 h-5" />
              <span>{submitError}</span>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}