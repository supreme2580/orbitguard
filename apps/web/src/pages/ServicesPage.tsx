import { useEffect, useState } from 'react';
import { Shield, AlertCircle, Globe, DollarSign, Clock, ExternalLink, FileText } from 'lucide-react';
import { servicesApi } from '../lib/api';

export function ServicesPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  useEffect(() => {
    loadServices();
  }, []);
  
  async function loadServices() {
    try {
      setLoading(true);
      const result = await servicesApi.list();
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load services');
    } finally {
      setLoading(false);
    }
  }
  
  if (loading) {
    return (
      <div className="space-y-6">
        <div className="page-header">
          <span className="page-eyebrow">WORKSPACE / SERVICES</span>
          <h1 className="page-title">External Services</h1>
          <p className="page-subtitle">Approved XLM402 Testnet services and their status.</p>
        </div>
        <div className="skeleton h-80" />
      </div>
    );
  }
  
  if (error) {
    return (
      <div className="panel p-8 text-center">
        <AlertCircle className="w-12 h-12 text-danger mx-auto mb-4" />
        <h2 className="text-lg font-medium text-text mb-2">Failed to load services</h2>
        <p className="text-text-secondary mb-4">{error}</p>
        <button onClick={loadServices} className="btn-primary">Retry</button>
      </div>
    );
  }
  
  const services = data?.services || [];
  const providerHealth = data?.providerHealth;
  
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="page-header">
        <span className="page-eyebrow">WORKSPACE / SERVICES</span>
        <h1 className="page-title">External Services</h1>
        <p className="page-subtitle">Approved XLM402 Testnet services and their status.</p>
      </div>
      
      {/* Provider Health */}
      <div className="panel p-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Globe className="w-6 h-6 text-text-secondary" />
          <div>
            <p className="font-medium text-text">XLM402 Provider</p>
            <p className="text-sm text-text-secondary">xlm402.com</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className={`badge ${providerHealth?.healthy ? 'badge-success' : 'badge-warning'}`}>
            {providerHealth?.healthy ? 'Healthy' : 'Unavailable (timeout)'}
          </span>
          {providerHealth?.error && (
            <span className="text-sm text-text-muted">{providerHealth.error}</span>
          )}
        </div>
      </div>
      
      {/* Services List */}
      <div className="space-y-4">
        {services.length === 0 ? (
          <div className="panel p-8 text-center">
            <Shield className="w-12 h-12 text-text-muted mx-auto mb-4" />
            <h3 className="text-text font-medium mb-2">No services configured</h3>
            <p className="text-text-secondary">Add services in the mission creation flow.</p>
          </div>
        ) : (
          services.map((service: any) => (
            <div key={service.key} className="panel p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="flex items-start gap-4 flex-1">
                  <div className={`p-3 rounded-control ${service.enabled ? 'bg-accent/10 border border-accent/20' : 'bg-surface-raised border border-border'}`}>
                    {service.key === 'news' ? (
                      <Shield className="w-6 h-6 text-accent" />
                    ) : (
                      <FileText className="w-6 h-6 text-text-secondary" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-medium text-text">{service.name}</h3>
                      <span className={`badge ${service.enabled ? 'badge-success' : 'badge-neutral'}`}>
                        {service.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                      <span className={`badge ${service.testnetSupported ? 'badge-success' : 'badge-warning'}`}>
                        {service.testnetSupported ? 'Testnet OK' : 'Testnet Unavailable'}
                      </span>
                    </div>
                    <p className="text-sm text-text-secondary mt-1">{service.description}</p>
                    <div className="flex flex-wrap gap-4 mt-2 text-sm text-text-secondary">
                      <span className="flex items-center gap-1"><DollarSign className="w-3 h-3" /> ${service.priceUsd?.toFixed(2) || 'N/A'} USDC</span>
                      <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {service.method} {service.route}</span>
                      <span className="flex items-center gap-1"><Globe className="w-3 h-3" /> {service.settlementAsset}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <a href={service.documentation} target="_blank" rel="noopener noreferrer" className="btn-ghost text-sm">
                    <ExternalLink className="w-4 h-4" />
                    Docs
                  </a>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      
      {/* Categories */}
      <div className="panel p-5">
        <h3 className="font-medium text-text mb-4">Available News Categories</h3>
        <div className="flex flex-wrap gap-2">
          {['tech', 'ai', 'global', 'economics', 'blockchain', 'politics', 'sports', 'business', 'science', 'entertainment', 'gaming', 'security', 'health'].map(cat => (
            <span key={cat} className="badge badge-neutral">{cat}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
