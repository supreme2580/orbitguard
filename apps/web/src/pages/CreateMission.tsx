import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, CheckCircle, Info } from 'lucide-react';
import { missionsApi } from '../lib/api';
import type { ServiceKey, NewsCategory } from '@orbitguard/shared';
import { formatUSDC, parseUSDC, NEWS_CATEGORIES } from '@orbitguard/shared';
import { useWalletStore } from '../hooks/useWalletStore';

const DEFAULT_VALUES = {
  name: 'Technology Signal Brief',
  goal: 'Find the latest important technology developments, inspect two relevant original articles, and prepare a concise evidence-based briefing. Highlight the key developments, why they matter, and include source links.',
  category: 'tech' as NewsCategory,
  totalBudgetUsdc: '0.07',
  maxPerRequestUsdc: '0.03',
  maxArticles: 2,
  expiryMinutes: 30,
  enabledServices: ['news', 'scrape'] as ServiceKey[],
  requireDomainApproval: true,
  note: '',
};

export function CreateMission() {
  const navigate = useNavigate();
  const { usdcBalanceUnits } = useWalletStore();
  const [formData, setFormData] = useState(DEFAULT_VALUES);
  const [errors, setErrors] = useState<Partial<Record<keyof typeof DEFAULT_VALUES, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  
  const maxBudgetUnits = usdcBalanceUnits;
  const maxBudgetUsdc = formatUSDC(maxBudgetUnits);
  
  function handleChange<K extends keyof typeof formData>(key: K, value: any) {
    setFormData(prev => ({ ...prev, [key]: value }));
    setErrors(prev => ({ ...prev, [key]: undefined }));
  }
  
  function validate(): boolean {
    const newErrors: Partial<Record<keyof typeof DEFAULT_VALUES, string>> = {};
    let valid = true;
    
    if (!formData.name.trim()) {
      newErrors.name = 'Mission name is required';
      valid = false;
    }
    
    if (!formData.goal.trim() || formData.goal.length < 10) {
      newErrors.goal = 'Research goal must be at least 10 characters';
      valid = false;
    }
    
    let totalUnits = 0;
    let maxUnits = 0;
    try {
      totalUnits = parseUSDC(formData.totalBudgetUsdc);
      maxUnits = parseUSDC(formData.maxPerRequestUsdc);
    } catch {
      newErrors.totalBudgetUsdc = 'Invalid amount format';
      valid = false;
    }
    
    if (totalUnits <= 0) {
      newErrors.totalBudgetUsdc = 'Total budget must be positive';
      valid = false;
    }
    
    if (maxUnits <= 0) {
      newErrors.maxPerRequestUsdc = 'Per-request cap must be positive';
      valid = false;
    }
    
    if (maxUnits > totalUnits) {
      newErrors.maxPerRequestUsdc = 'Per-request cap cannot exceed total budget';
      valid = false;
    }
    
    if (totalUnits > parseUSDC('1.00')) {
      newErrors.totalBudgetUsdc = 'Total budget cannot exceed 1.00 USDC for MVP';
      valid = false;
    }
    
    if (totalUnits > maxBudgetUnits) {
      newErrors.totalBudgetUsdc = `Total budget exceeds wallet balance (${maxBudgetUsdc} USDC)`;
      valid = false;
    }
    
    if (formData.maxArticles < 1 || formData.maxArticles > 2) {
      newErrors.maxArticles = 'Maximum articles must be 1 or 2';
      valid = false;
    }
    
    if (formData.expiryMinutes < 5 || formData.expiryMinutes > 120) {
      newErrors.expiryMinutes = 'Expiry must be between 5 and 120 minutes';
      valid = false;
    }
    
    if (formData.enabledServices.length === 0) {
      newErrors.enabledServices = 'At least one service must be enabled';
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
      const result = await missionsApi.create(formData);
      navigate(`/missions/${result.missionId}/approval`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Failed to create mission');
    } finally {
      setSubmitting(false);
    }
  }
  
  // Calculate expected plan
  const expectedNewsCost = 0.01;
  const expectedScrapeCost = 0.03;
  const expectedTotal = expectedNewsCost + expectedScrapeCost * formData.maxArticles;
  
  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* Header */}
      <div className="page-header flex-row flex-wrap gap-4">
        <div>
          <Link to="/missions" className="btn-ghost mb-4">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <span className="page-eyebrow">WORKSPACE / MISSIONS</span>
          <h1 className="page-title">Create mission</h1>
          <p className="page-subtitle">Define a research mission and its purchasing policy.</p>
        </div>
      </div>
      
      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Basic Info */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Basic Information</legend>
          
          <div>
            <label htmlFor="name" className="label">Mission name</label>
            <input
              id="name"
              type="text"
              className={`input ${errors.name ? 'border-danger' : ''}`}
              value={formData.name}
              onChange={(e) => handleChange('name', e.target.value)}
              placeholder="Technology Signal Brief"
            />
            {errors.name && <p className="text-xs text-danger mt-1">{errors.name}</p>}
          </div>
          
          <div>
            <label htmlFor="goal" className="label">Research goal</label>
            <textarea
              id="goal"
              className={`textarea ${errors.goal ? 'border-danger' : ''}`}
              value={formData.goal}
              onChange={(e) => handleChange('goal', e.target.value)}
              rows={4}
              placeholder="Describe what the agent should research..."
            />
            {errors.goal && <p className="text-xs text-danger mt-1">{errors.goal}</p>}
          </div>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="category" className="label">Research category</label>
              <select
                id="category"
                className="input"
                value={formData.category}
                onChange={(e) => handleChange('category', e.target.value as NewsCategory)}
              >
                {NEWS_CATEGORIES.map(cat => (
                  <option key={cat} value={cat}>{cat.charAt(0).toUpperCase() + cat.slice(1)}</option>
                ))}
              </select>
            </div>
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
                  value={formData.totalBudgetUsdc}
                  onChange={(e) => handleChange('totalBudgetUsdc', e.target.value)}
                  placeholder="0.07"
                />
              </div>
              {errors.totalBudgetUsdc && <p className="text-xs text-danger mt-1">{errors.totalBudgetUsdc}</p>}
              <p className="text-xs text-text-muted mt-1">Max: {maxBudgetUsdc} USDC (wallet balance)</p>
            </div>
            
            <div>
              <label htmlFor="maxPerRequest" className="label">Max per request (USDC)</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">$</span>
                <input
                  id="maxPerRequest"
                  type="text"
                  className={`input pl-7 ${errors.maxPerRequestUsdc ? 'border-danger' : ''}`}
                  value={formData.maxPerRequestUsdc}
                  onChange={(e) => handleChange('maxPerRequestUsdc', e.target.value)}
                  placeholder="0.03"
                />
              </div>
              {errors.maxPerRequestUsdc && <p className="text-xs text-danger mt-1">{errors.maxPerRequestUsdc}</p>}
            </div>
          </div>
          
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="maxArticles" className="label">Max articles to extract</label>
              <select
                id="maxArticles"
                className={`input ${errors.maxArticles ? 'border-danger' : ''}`}
                value={formData.maxArticles}
                onChange={(e) => handleChange('maxArticles', parseInt(e.target.value))}
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
              </select>
              {errors.maxArticles && <p className="text-xs text-danger mt-1">{errors.maxArticles}</p>}
            </div>
            
            <div>
              <label htmlFor="expiryMinutes" className="label">Mission expiry (minutes)</label>
              <input
                id="expiryMinutes"
                type="number"
                className={`input ${errors.expiryMinutes ? 'border-danger' : ''}`}
                value={formData.expiryMinutes}
                onChange={(e) => handleChange('expiryMinutes', parseInt(e.target.value))}
                min={5}
                max={120}
              />
              {errors.expiryMinutes && <p className="text-xs text-danger mt-1">{errors.expiryMinutes}</p>}
            </div>
          </div>
        </fieldset>
        
        {/* Services */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Approved Services</legend>
          
          <div className="space-y-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 accent-accent border-border bg-surface-raised rounded-control"
                checked={formData.enabledServices.includes('news')}
                onChange={(e) => handleChange('enabledServices', 
                  e.target.checked 
                    ? [...formData.enabledServices, 'news'] 
                    : formData.enabledServices.filter(s => s !== 'news')
                )}
              />
              <div className="flex-1">
                <p className="font-medium text-text">Technology News API</p>
                <p className="text-sm text-text-secondary">GET /testnet/news/tech — $0.01 USDC per request</p>
              </div>
            </label>
            
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 accent-accent border-border bg-surface-raised rounded-control"
                checked={formData.enabledServices.includes('scrape')}
                onChange={(e) => handleChange('enabledServices', 
                  e.target.checked 
                    ? [...formData.enabledServices, 'scrape'] 
                    : formData.enabledServices.filter(s => s !== 'scrape')
                )}
              />
              <div className="flex-1">
                <p className="font-medium text-text">Public-page Extraction</p>
                <p className="text-sm text-text-secondary">POST /testnet/scrape/extract — $0.03 USDC per request</p>
              </div>
            </label>
          </div>
          
          {errors.enabledServices && (
            <p className="text-xs text-danger">{errors.enabledServices}</p>
          )}
        </fieldset>
        
        {/* Domain Approval */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Domain Approval</legend>
          
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-4 h-4 mt-0.5 accent-accent border-border bg-surface-raised rounded-control"
              checked={formData.requireDomainApproval}
              onChange={(e) => handleChange('requireDomainApproval', e.target.checked)}
            />
            <div>
              <p className="font-medium text-text">Review and approve article domains before extraction</p>
              <p className="text-sm text-text-secondary">When enabled, the agent will pause after fetching headlines and wait for your approval before scraping article content.</p>
            </div>
          </label>
        </fieldset>
        
        {/* Optional Note */}
        <fieldset className="panel p-5 space-y-4">
          <legend className="text-sm font-medium text-text-secondary mb-2">Optional Note</legend>
          
          <div>
            <label htmlFor="note" className="label">Owner instruction</label>
            <textarea
              id="note"
              className="textarea"
              value={formData.note}
              onChange={(e) => handleChange('note', e.target.value)}
              rows={2}
              placeholder="Any special instructions for the agent..."
              maxLength={500}
            />
            <p className="text-xs text-text-muted mt-1">{formData.note.length}/500</p>
          </div>
        </fieldset>
        
        {/* Plan Preview */}
        <div className="panel p-5 space-y-3 border-accent/30 bg-accent/5">
          <div className="flex items-center gap-2 text-accent">
            <Info className="w-5 h-5" />
            <span className="font-medium">Expected Purchase Plan</span>
          </div>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-text-secondary">1 News request</span>
              <span className="tabular-nums text-text">~$0.01 USDC</span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-secondary">Up to {formData.maxArticles} Article extractions</span>
              <span className="tabular-nums text-text">~${(expectedScrapeCost * formData.maxArticles).toFixed(2)} USDC</span>
            </div>
            <div className="flex justify-between border-t border-accent/30 pt-2 font-medium">
              <span className="text-text">Estimated maximum</span>
              <span className="tabular-nums text-text">${expectedTotal.toFixed(2)} USDC</span>
            </div>
            <p className="text-xs text-text-muted">Based on current published catalogue prices. Actual x402 quotes are revalidated at runtime.</p>
          </div>
        </div>
        
        {/* Submit */}
        <div className="flex gap-3 pt-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="btn-secondary flex-1"
          >
            <ArrowLeft className="w-4 h-4" />
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="btn-primary flex-1"
          >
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
