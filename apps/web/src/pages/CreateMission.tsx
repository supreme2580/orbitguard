import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Loader2,
  AlertCircle,
  CheckCircle,
  Info,
  Key,
  Zap,
  ChevronDown,
  ChevronUp,
  ExternalLink,
} from 'lucide-react';
import { missionsApi, servicesApi, aiApi, type DiscoveredService, type AiProviderStatus } from '../lib/api';
import { formatUSDC, parseUSDC } from '@orbitguard/shared';
import { useWalletStore } from '../hooks/useWalletStore';
import { setSessionLlmKey } from '../lib/sessionKey';

/**
 * Default mission prompt. IMPORTANT: this is purely a starting suggestion for
 * the user. Internal agent instructions (gap explanations, receipt handling,
 * provenance rules) live in the backend system prompt only — they must never
 * appear here or anywhere in the user-visible mission text.
 */
const DEFAULT_PROMPT =
  'Prepare a comprehensive city intelligence brief for Lagos using current weather and any available air-quality information.';

export function CreateMission() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const draftId = searchParams.get('draft');
  const isDraftMode = Boolean(draftId);
  const { usdcBalanceUnits, balancesAvailable } = useWalletStore();

  const [goal, setGoal] = useState(DEFAULT_PROMPT);

  // Default budget sized to live Rail402 demo catalog (weather/air_quality ~0.001 USDC each)
  const [totalBudgetUsdc, setTotalBudgetUsdc] = useState('0.01');
  const [expiryMinutes, setExpiryMinutes] = useState(30);

  const [draftLoading, setDraftLoading] = useState(isDraftMode);
  const [draftError, setDraftError] = useState<string | null>(null);

  const [catalog, setCatalog] = useState<DiscoveredService[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // NVIDIA auth: the OrbitGuard server key is the default; a personal key is
  // an opt-in expandable section. The key itself is never part of the mission.
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null);
  const [userApiKey, setUserApiKey] = useState('');
  const [userApiKeyValidating, setUserApiKeyValidating] = useState(false);
  const [userApiKeyValid, setUserApiKeyValid] = useState<boolean | null>(null);
  const [showUserKeyInput, setShowUserKeyInput] = useState(false);
  const [useOwnKey, setUseOwnKey] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const maxBudgetUsdc = formatUSDC(usdcBalanceUnits);

  // Fetch provider status on mount
  useEffect(() => {
    aiApi.getProviderStatus().then(setProviderStatus).catch(() => {});
  }, []);

  // Draft mode: restore the existing draft's prompt/budget/expiry. The mission
  // ID is preserved — saving updates the same draft, never a duplicate.
  useEffect(() => {
    if (!draftId) return;
    let cancelled = false;
    (async () => {
      try {
        setDraftLoading(true);
        setDraftError(null);
        const mission = await missionsApi.get(draftId);
        if (cancelled) return;
        if (mission.status !== 'DRAFT') {
          setDraftError('This mission is no longer a draft and cannot be edited.');
          return;
        }
        setGoal(mission.goal);
        setTotalBudgetUsdc(formatUSDC(Number(mission.totalBudgetUnits || 0)));
        // Restore the draft's remaining validity window (clamped to the API range).
        const remainingMinutes = Math.round(
          (new Date(mission.expiresAt).getTime() - Date.now()) / 60000
        );
        setExpiryMinutes(Math.min(120, Math.max(5, Number.isFinite(remainingMinutes) ? remainingMinutes : 30)));
      } catch (err) {
        if (!cancelled) {
          setDraftError(err instanceof Error ? err.message : 'Failed to load draft');
        }
      } finally {
        if (!cancelled) setDraftLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [draftId]);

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

  const defaultKeyAvailable = Boolean(providerStatus?.defaultProviderAvailable);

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

    // NVIDIA auth: a personal key must be entered AND validated before use;
    // when no server default exists, a valid personal key is required.
    if (useOwnKey && !userApiKey.trim()) {
      newErrors.userApiKey = 'Please enter your NVIDIA API key';
      valid = false;
    }
    if (useOwnKey && userApiKey.trim() && userApiKeyValid !== true) {
      newErrors.userApiKey = 'Validate your NVIDIA key before using it for this mission';
      valid = false;
    }
    if (!defaultKeyAvailable && !useOwnKey) {
      newErrors.auth =
        'No OrbitGuard NVIDIA key is configured on the server. Expand "Have your own NVIDIA API key?" and provide a valid key.';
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
      // The user's key is NEVER part of the mission creation payload. It is
      // stored in this tab's session storage and sent only on validate/run.
      const ownKey = useOwnKey ? userApiKey.trim() : undefined;

      if (isDraftMode && draftId) {
        await missionsApi.update(draftId, {
          goal,
          totalBudgetUsdc,
          expiryMinutes,
        });
        if (ownKey) setSessionLlmKey(draftId, ownKey);
        setUserApiKey('');
        navigate(`/missions/${draftId}/approval`);
        return;
      }

      const result = await missionsApi.create({
        goal,
        totalBudgetUsdc,
        expiryMinutes,
      });
      if (ownKey) setSessionLlmKey(result.missionId, ownKey);
      setUserApiKey('');
      navigate(`/missions/${result.missionId}/approval`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Failed to save mission');
    } finally {
      setSubmitting(false);
    }
  }

  // Collapsed marketplace reference panel
  const [showMarketplace, setShowMarketplace] = useState(false);

  if (draftLoading) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="skeleton-title" />
        <div className="skeleton h-80" />
      </div>
    );
  }

  if (draftError) {
    return (
      <div className="max-w-2xl mx-auto panel p-8 text-center space-y-4">
        <AlertCircle className="w-12 h-12 text-warning mx-auto" />
        <h2 className="text-lg font-medium text-text">Draft unavailable</h2>
        <p className="text-text-secondary">{draftError}</p>
        <Link to="/missions" className="btn-primary">Back to missions</Link>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="page-header flex-row flex-wrap gap-4">
        <div>
          <Link to="/missions" className="btn-ghost mb-4">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <span className="page-eyebrow">WORKSPACE / MISSIONS</span>
          <h1 className="page-title">{isDraftMode ? 'Edit draft mission' : 'Create mission'}</h1>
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
              placeholder="e.g., Prepare a comprehensive Lagos intelligence report using current weather and air-quality information."
            />
            {errors.goal && <p className="text-xs text-danger mt-1">{errors.goal}</p>}
          </div>
          <p className="text-xs text-text-muted">
            Only this text is your mission. It is shown unchanged on the approval page and sent to Nemotron 3 Ultra as your instruction.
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
              This total budget is your spending control. Before each purchase, OrbitGuard checks the
              seller&apos;s actual charge against what remains; anything that exceeds it is blocked before payment.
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
            AI Provider — Nemotron 3 Ultra 550B A55B
          </legend>

          <p className="text-sm text-text-secondary flex items-start gap-2">
            <Info className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Nemotron runs on NVIDIA&apos;s separate hosted inference service. Inference usage is not
              deducted from your mission&apos;s USDC service-purchase budget. Do not submit sensitive information.
            </span>
          </p>

          {/* Default: OrbitGuard's configured key, selected without interaction */}
          <div
            className={`p-4 rounded-control border ${
              !useOwnKey && defaultKeyAvailable
                ? 'border-accent/40 bg-accent/5'
                : 'border-border'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-text flex items-center gap-2">
                  Use OrbitGuard&apos;s NVIDIA API key
                  {!useOwnKey && defaultKeyAvailable && (
                    <span className="badge badge-success">Selected</span>
                  )}
                </p>
                {defaultKeyAvailable ? (
                  <p className="text-sm text-text-secondary mt-1">
                    The project&apos;s configured key will be used. No key entry required.
                  </p>
                ) : (
                  <p className="text-sm text-warning mt-1">
                    Not available — no default NVIDIA key is configured on this server. Provide your own key below.
                  </p>
                )}
              </div>
              {!defaultKeyAvailable && (
                <AlertCircle className="w-5 h-5 text-warning shrink-0" aria-hidden="true" />
              )}
            </div>

            {defaultKeyAvailable && !useOwnKey && (
              <button
                type="button"
                className="btn-ghost text-sm mt-2 -ml-2"
                onClick={() => {
                  setUseOwnKey(true);
                  setShowUserKeyInput(true);
                }}
              >
                <Key className="w-4 h-4" />
                Have your own NVIDIA API key?
              </button>
            )}
          </div>

          {/* Secondary, expandable personal-key option */}
          {showUserKeyInput && (
            <div className="p-4 rounded-control border border-border space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium text-text">Your NVIDIA API key</p>
                {defaultKeyAvailable && (
                  <button
                    type="button"
                    className="btn-ghost text-sm"
                    onClick={() => {
                      setUseOwnKey(false);
                      setUserApiKey('');
                      setUserApiKeyValid(null);
                      setShowUserKeyInput(false);
                    }}
                  >
                    Use OrbitGuard default key
                  </button>
                )}
              </div>
              <p className="text-xs text-text-muted">
                Your key stays in this browser tab, is sent only to OrbitGuard&apos;s backend for this
                mission&apos;s validate/run actions, and is never stored in missions, logs, or reports.
              </p>
              <div>
                <label htmlFor="userApiKey" className="label">NVIDIA API Key</label>
                <div className="relative">
                  <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                  <input
                    id="userApiKey"
                    type="password"
                    className={`input pl-10 ${userApiKeyValid === false ? 'border-danger' : userApiKeyValid === true ? 'border-success' : ''}`}
                    value={userApiKey}
                    onChange={(e) => {
                      setUserApiKey(e.target.value);
                      setUserApiKeyValid(null);
                      setUseOwnKey(true);
                    }}
                    placeholder="nvapi-..."
                    autoComplete="off"
                  />
                  {userApiKeyValidating && (
                    <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-text-muted" aria-hidden="true" />
                  )}
                  {userApiKeyValid === true && (
                    <CheckCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-success" aria-hidden="true" />
                  )}
                  {userApiKeyValid === false && (
                    <AlertCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-danger" aria-hidden="true" />
                  )}
                </div>
                <div className="flex flex-wrap gap-2 mt-2">
                  <button
                    type="button"
                    className="btn-secondary text-sm"
                    onClick={async () => {
                      if (!userApiKey.trim()) return;
                      setUserApiKeyValidating(true);
                      try {
                        const result = await aiApi.validateKey(userApiKey);
                        setUserApiKeyValid(result.valid);
                        setUseOwnKey(true);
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
                      onClick={() => {
                        setUserApiKey('');
                        setUserApiKeyValid(null);
                      }}
                    >
                      Clear key
                    </button>
                  )}
                </div>
                {userApiKeyValid === true && (
                  <p className="text-xs text-success mt-1">
                    Connection validated — Nemotron 3 Ultra is reachable with your key
                  </p>
                )}
                {userApiKeyValid === false && (
                  <p className="text-xs text-danger mt-1">Invalid key or connection failed</p>
                )}
              </div>
            </div>
          )}

          {/* Currently selected credential source */}
          <p className="text-xs text-text-muted">
            Credential source:{' '}
            <span className="font-medium text-text-secondary">
              {useOwnKey
                ? 'Your NVIDIA API key (this browser tab)'
                : defaultKeyAvailable
                  ? "OrbitGuard's configured NVIDIA key"
                  : 'None — a valid personal key is required'}
            </span>
          </p>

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
                {isDraftMode ? 'Saving...' : 'Creating...'}
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4" />
                {isDraftMode ? 'Save changes' : 'Create mission'}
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
