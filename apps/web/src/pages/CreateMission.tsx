import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, CheckCircle, Info, Search, ShieldCheck } from 'lucide-react';
import { missionsApi, servicesApi, type DiscoveredService } from '../lib/api';
import { formatUSDC, parseUSDC } from '@orbitguard/shared';
import { useWalletStore } from '../hooks/useWalletStore';

interface Selection {
  service: DiscoveredService;
  params: Record<string, string>;
}

/**
 * Derive the owner-editable call-parameter keys from the seller-declared
 * input example (query params, path params, body properties or MCP arguments).
 * Returns [] when the listing declares no parameters.
 */
function paramKeys(service: DiscoveredService): string[] {
  const info = (service.inputExample as
    | { input?: Record<string, unknown> }
    | undefined
    )?.input as Record<string, unknown> | undefined;
  if (!info) return [];

  const sources: unknown[] = [
    info.queryParams,
    info.pathParams,
    (info.body as { properties?: unknown } | undefined)?.properties ?? info.body,
    (info.arguments as { properties?: unknown } | undefined)?.properties ?? info.arguments,
  ];

  const keys = new Set<string>();
  for (const source of sources) {
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const key of Object.keys(source as Record<string, unknown>)) {
        if (!key.startsWith('$')) keys.add(key);
      }
    }
  }
  return [...keys];
}

export function CreateMission() {
  const navigate = useNavigate();
  const { usdcBalanceUnits, balancesAvailable } = useWalletStore();

  const [name, setName] = useState('Lagos City Intelligence Brief');
  const [goal, setGoal] = useState(
    'Prepare a concise city intelligence brief for Lagos using current weather and any available air-quality information. Purchase the relevant information from approved services, summarize the findings and provide a receipt for every paid resource.'
  );
  // Defaults sized to the live Rail402 demo catalog (weather/air_quality ~0.001 USDC each).
  const [totalBudgetUsdc, setTotalBudgetUsdc] = useState('0.01');
  const [maxPerRequestUsdc, setMaxPerRequestUsdc] = useState('0.005');
  const [maxPurchases, setMaxPurchases] = useState(3);
  const [expiryMinutes, setExpiryMinutes] = useState(30);
  const [requireDomainApproval, setRequireDomainApproval] = useState(false);
  const [note, setNote] = useState('');

  const [catalog, setCatalog] = useState<DiscoveredService[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selected, setSelected] = useState<Selection[]>([]);
  const [searching, setSearching] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const maxBudgetUsdc = formatUSDC(usdcBalanceUnits);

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

  const visibleServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter((s) =>
      `${s.serviceKey} ${s.description} ${s.resourceUrl}`.toLowerCase().includes(q)
    );
  }, [catalog, searchQuery]);

  async function runSearch() {
    const q = searchQuery.trim();
    if (!q) return;
    try {
      setSearching(true);
      const result = await servicesApi.search(q);
      setCatalog(result.services);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  }

  function toggleService(service: DiscoveredService) {
    setSelected((prev) => {
      const existing = prev.find((s) => s.service.listingId === service.listingId && s.service.resourceUrl === service.resourceUrl);
      if (existing) {
        return prev.filter((s) => s !== existing);
      }
      return [...prev, { service, params: {} }];
    });
    setErrors((prev) => ({ ...prev, services: '' }));
  }

  function setParam(listingKey: string, key: string, value: string) {
    setSelected((prev) =>
      prev.map((s) =>
        `${s.service.listingId}:${s.service.resourceUrl}` === listingKey
          ? { ...s, params: { ...s.params, [key]: value } }
          : s
      )
    );
  }

  function validate(): boolean {
    const newErrors: Record<string, string> = {};
    let valid = true;

    if (!name.trim()) newErrors.name = 'Mission name is required';
    if (!goal.trim() || goal.length < 10) newErrors.goal = 'Goal must be at least 10 characters';

    let totalUnits = 0;
    let maxUnits = 0;
    try {
      totalUnits = parseUSDC(totalBudgetUsdc);
      maxUnits = parseUSDC(maxPerRequestUsdc);
    } catch {
      newErrors.totalBudgetUsdc = 'Invalid amount format';
      valid = false;
    }

    if (totalUnits <= 0) newErrors.totalBudgetUsdc = 'Total budget must be positive';
    if (maxUnits <= 0) newErrors.maxPerRequestUsdc = 'Per-request cap must be positive';
    if (maxUnits > totalUnits) newErrors.maxPerRequestUsdc = 'Per-request cap cannot exceed total budget';
    if (totalUnits > parseUSDC('1.00')) newErrors.totalBudgetUsdc = 'Total budget cannot exceed 1.00 USDC for MVP';
    if (balancesAvailable && totalUnits > usdcBalanceUnits) newErrors.totalBudgetUsdc = `Total budget exceeds wallet balance (${maxBudgetUsdc} USDC)`;

    if (maxPurchases < 1 || maxPurchases > 5) newErrors.maxPurchases = 'Max purchases must be 1-5';
    if (expiryMinutes < 5 || expiryMinutes > 120) newErrors.expiryMinutes = 'Expiry must be 5-120 minutes';

    if (selected.length === 0) {
      newErrors.services = 'Select at least one service from the Bazaar';
      valid = false;
    }

    // Per-request cap must cover every selected service's listed price.
    for (const s of selected) {
      if (s.service.priceUnits > maxUnits) {
        newErrors.maxPerRequestUsdc = `Per-request cap is below the price of ${s.service.serviceKey}`;
        valid = false;
      }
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
      const result = await missionsApi.create({
        name,
        goal,
        totalBudgetUsdc,
        maxPerRequestUsdc,
        maxPurchases,
        expiryMinutes,
        requireDomainApproval,
        note: note || undefined,
        services: selected.map((s) => ({
          ...s.service,
          params: Object.fromEntries(
            Object.entries(s.params).filter(([, v]) => v.trim() !== '')
          ),
          maxCalls: 1,
        })),
      });
      navigate(`/missions/${result.missionId}/approval`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Failed to create mission');
    } finally {
      setSubmitting(false);
    }
  }

  const planTotal = selected.reduce((sum, s) => sum + s.service.priceUnits, 0);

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
            Describe the task and the purchasing policy. Nothing is bought until you approve the plan.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Basic info */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Task</legend>
          <div>
            <label htmlFor="name" className="label">Mission name</label>
            <input
              id="name"
              type="text"
              className={`input ${errors.name ? 'border-danger' : ''}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {errors.name && <p className="text-xs text-danger mt-1">{errors.name}</p>}
          </div>
          <div>
            <label htmlFor="goal" className="label">User instruction</label>
            <textarea
              id="goal"
              className={`textarea ${errors.goal ? 'border-danger' : ''}`}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              rows={4}
              placeholder="Describe what the agent should deliver..."
            />
            {errors.goal && <p className="text-xs text-danger mt-1">{errors.goal}</p>}
          </div>
        </fieldset>

        {/* Budget */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Budget & Limits</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
            </div>
            <div>
              <label htmlFor="maxPerRequest" className="label">Max per purchase (USDC)</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">$</span>
                <input
                  id="maxPerRequest"
                  type="text"
                  className={`input pl-7 ${errors.maxPerRequestUsdc ? 'border-danger' : ''}`}
                  value={maxPerRequestUsdc}
                  onChange={(e) => setMaxPerRequestUsdc(e.target.value)}
                />
              </div>
              {errors.maxPerRequestUsdc && <p className="text-xs text-danger mt-1">{errors.maxPerRequestUsdc}</p>}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="maxPurchases" className="label">Max purchases this mission</label>
              <input
                id="maxPurchases"
                type="number"
                min={1}
                max={5}
                className={`input ${errors.maxPurchases ? 'border-danger' : ''}`}
                value={maxPurchases}
                onChange={(e) => setMaxPurchases(parseInt(e.target.value, 10) || 0)}
              />
              {errors.maxPurchases && <p className="text-xs text-danger mt-1">{errors.maxPurchases}</p>}
              <p className="text-xs text-text-muted mt-1">
                When the budget or this cap is reached, further payments are denied before signing.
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
          </div>
        </fieldset>

        {/* Service selection from live Bazaar */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">
            Select services (Rail402 Bazaar, Stellar Testnet)
          </legend>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    runSearch();
                  }
                }}
                placeholder="Search the Bazaar…"
                className="input pl-9"
                aria-label="Search marketplace"
              />
            </div>
            <button type="button" onClick={runSearch} disabled={searching} className="btn-ghost">
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Search'}
            </button>
          </div>

          {catalogLoading ? (
            <div className="skeleton h-40" />
          ) : catalogError ? (
            <div className="p-4 border border-warning/30 bg-warning/5 rounded-control text-sm text-text-secondary">
              Marketplace unavailable: {catalogError}. You can retry from the Services page.
            </div>
          ) : visibleServices.length === 0 ? (
            <p className="text-sm text-text-secondary">
              No Testnet listings match. OrbitGuard never invents services.
            </p>
          ) : (
            <div className="space-y-3">
              {visibleServices.map((service) => {
                const listingKey = `${service.listingId}:${service.resourceUrl}`;
                const isSelected = selected.some((s) => `${s.service.listingId}:${s.service.resourceUrl}` === listingKey);
                const keys = paramKeys(service);
                const sel = selected.find((s) => `${s.service.listingId}:${s.service.resourceUrl}` === listingKey);
                return (
                  <div
                    key={listingKey}
                    className={`rounded-control border p-3 ${isSelected ? 'border-accent/40 bg-accent/5' : 'border-border'}`}
                  >
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        className="w-4 h-4 mt-0.5 accent-accent border-border bg-surface-raised rounded-control"
                        checked={isSelected}
                        onChange={() => toggleService(service)}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm text-text">{service.serviceKey}</span>
                          {service.trust === 'domain_verified' && (
                            <span className="badge badge-success">domain verified</span>
                          )}
                          {service.trust === 'origin_verified' && (
                            <span className="badge badge-info">origin verified</span>
                          )}
                          {service.trust === 'settled' && (
                            <span className="badge badge-warning">settled only — needs explicit approval</span>
                          )}
                        </div>
                        <p className="text-sm text-text-secondary mt-0.5">{service.description}</p>
                        <p className="text-xs text-text-muted mt-1 font-mono">
                          {formatUSDC(service.priceUnits)} USDC · {service.method} ·{' '}
                          {new URL(service.resourceUrl).host} · {service.settlements.toLocaleString()} settlements
                        </p>
                      </div>
                    </label>

                    {isSelected && keys.length > 0 && (
                      <div className="mt-3 pl-7 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {keys.map((key) => (
                          <div key={key}>
                            <label htmlFor={`${listingKey}:${key}`} className="label text-xs">
                              {key}
                            </label>
                            <input
                              id={`${listingKey}:${key}`}
                              className="input"
                              value={sel?.params[key] ?? ''}
                              onChange={(e) => setParam(listingKey, key, e.target.value)}
                              placeholder={key === 'city' ? 'Lagos' : ''}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {errors.services && <p className="text-xs text-danger">{errors.services}</p>}
        </fieldset>

        {/* Domain approval */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Domain Approval</legend>
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-4 h-4 mt-0.5 accent-accent border-border bg-surface-raised rounded-control"
              checked={requireDomainApproval}
              onChange={(e) => setRequireDomainApproval(e.target.checked)}
            />
            <div>
              <p className="font-medium text-text">Require per-URL domain approval</p>
              <p className="text-sm text-text-secondary">
                For services that fetch owner-supplied URLs, the agent pauses until you approve each
                destination domain. Marketplace API calls do not fetch arbitrary URLs.
              </p>
            </div>
          </label>
        </fieldset>

        {/* Optional note */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Optional Note</legend>
          <div>
            <label htmlFor="note" className="label">Owner instruction</label>
            <textarea
              id="note"
              className="textarea"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder="Any special instructions for the agent..."
            />
            <p className="text-xs text-text-muted mt-1">{note.length}/500</p>
          </div>
        </fieldset>

        {/* Plan preview */}
        <div className="panel p-5 space-y-3 border-accent/30 bg-accent/5">
          <div className="flex items-center gap-2 text-accent">
            <ShieldCheck className="w-5 h-5" />
            <span className="font-medium">Purchase plan preview</span>
          </div>
          {selected.length === 0 ? (
            <p className="text-sm text-text-secondary">Select services above to preview the plan.</p>
          ) : (
            <div className="space-y-1 text-sm">
              {selected.map((s) => (
                <div key={`${s.service.listingId}:${s.service.resourceUrl}`} className="flex justify-between gap-4">
                  <span className="text-text-secondary truncate">
                    1× {s.service.serviceKey}{' '}
                    {Object.entries(s.params).filter(([, v]) => v.trim()).length > 0 && (
                      <span className="text-text-muted">
                        ({Object.entries(s.params).filter(([, v]) => v.trim()).map(([k, v]) => `${k}=${v}`).join(', ')})
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums text-text shrink-0">{formatUSDC(s.service.priceUnits)} USDC</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-accent/30 pt-2 font-medium">
                <span className="text-text">Listed total (max {maxPurchases} purchases)</span>
                <span className="tabular-nums text-text">{formatUSDC(planTotal)} USDC listed</span>
              </div>
              <p className="text-xs text-text-muted flex items-start gap-1">
                <Info className="w-3 h-3 mt-0.5 shrink-0" />
                Listed prices come from the Bazaar. The authoritative amount is always the seller's live
                x402 challenge, re-validated by OrbitGuard policy before signing.
              </p>
            </div>
          )}
        </div>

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
                Review purchase plan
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