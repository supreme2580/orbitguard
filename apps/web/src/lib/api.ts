/**
 * OrbitGuard API Client
 */

const API_BASE = '/api';

export interface ApiResponse<T> {
  data?: T;
  error?: {
    code: string;
    message: string;
    recoverable: boolean;
    details?: Record<string, unknown>;
  };
}

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
    credentials: 'include',
    ...options,
  });
  
  const data: any = await response.json();
  
  // Handle both wrapped {data: ...} and direct response formats
  const payload = data.data !== undefined ? data.data : data;
  
  if (!response.ok || data.error) {
    const error = data.error || { code: 'UNKNOWN', message: 'Request failed', recoverable: false };
    throw new ApiError(error.code, error.message, error.recoverable, error.details);
  }
  
  return payload as T;
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public recoverable: boolean,
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// Missions API with agent mode support
export const missionsApi = {
  list: (params?: { page?: number; pageSize?: number; status?: string }) => {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    if (params?.status) search.set('status', params.status);
    return request<any>(`/missions?${search.toString()}`);
  },
  
  summary: () => request<any>('/missions/summary'),
  
  create: (data: any) => request<{ missionId: string; status: string }>('/missions', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  
  get: (id: string) => request<any>(`/missions/${id}`),
  
  update: (id: string, data: any) => request<any>(`/missions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
  
  approve: (id: string, allowSettledListings = false) =>
    request<any>(`/missions/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ allowSettledListings }),
    }),
  
  run: (id: string, agentMode?: 'extractive' | 'ai_assisted', userLlmApiKey?: string) => 
    request<any>(`/missions/${id}/run`, {
      method: 'POST',
      body: JSON.stringify({ agentMode, userLlmApiKey }),
    }),
  
  pause: (id: string) => request<any>(`/missions/${id}/pause`, { method: 'POST' }),
  
  resume: (id: string) => request<any>(`/missions/${id}/resume`, { method: 'POST' }),
  
  end: (id: string) => request<any>(`/missions/${id}/end`, { method: 'POST' }),
  
  approveSources: (id: string, approvals: any[]) => request<any>(`/missions/${id}/approve-sources`, {
    method: 'POST',
    body: JSON.stringify({ approvals }),
  }),
  
  getReport: (id: string, format?: 'markdown' | 'json') => {
    const url = format ? `/missions/${id}/report?format=${format}` : `/missions/${id}/report`;
    return request<any>(url);
  },
};

// Services — live Rail402 Bazaar discovery
export interface DiscoveredService {
  serviceKey: string;
  resourceUrl: string;
  resourceType: 'http' | 'mcp';
  method: string;
  toolName?: string;
  description: string;
  mimeType?: string;
  priceUnits: number;
  asset: string;
  network: string;
  scheme: string;
  payTo: string;
  sellerOwner: string;
  trust: 'settled' | 'origin_verified' | 'domain_verified';
  settlements: number;
  listingId: string;
  listingVersion: number;
  inputExample?: unknown;
}

export interface ServicesResponse {
  marketplace: string;
  network: string;
  query: string | null;
  services: DiscoveredService[];
  count: number;
  checkedAt: string;
}

export const servicesApi = {
  list: (limit = 100) => request<ServicesResponse>(`/services?limit=${limit}`),
  search: (q: string, limit = 20) =>
    request<ServicesResponse>(`/services/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  health: () => request<any>('/services/health'),
};

// Activity
export const activityApi = {
  list: (params?: {
    page?: number;
    pageSize?: number;
    missionId?: string;
    status?: string;
    service?: string;
    search?: string;
    fromDate?: string;
    toDate?: string;
  }) => {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    if (params?.missionId) search.set('missionId', params.missionId);
    if (params?.status) search.set('status', params.status);
    if (params?.service) search.set('service', params.service);
    if (params?.search) search.set('search', params.search);
    if (params?.fromDate) search.set('fromDate', params.fromDate);
    if (params?.toDate) search.set('toDate', params.toDate);
    return request<any>(`/activity?${search.toString()}`);
  },
  
  getPayment: (id: string) => request<any>(`/payments/${id}`),
  
  reconcilePayment: (id: string) => request<any>(`/payments/${id}/reconcile`, { method: 'POST' }),
};

// Network
export const networkApi = {
  get: () => request<any>('/network'),
  wallet: () => request<any>('/wallet'),
  health: () => request<any>('/health'),
};

// AI Provider
export interface AiProviderStatus {
  provider: string;
  model: string;
  baseUrl: string;
  defaultProviderAvailable: boolean;
  defaultProviderConfigured: boolean;
  notice: string;
  budgetNotice: string;
}

export const aiApi = {
  getProviderStatus: () => request<AiProviderStatus>('/ai/provider'),
  validateKey: (apiKey: string) => request<{ valid: boolean; model: string }>('/ai/validate-key', {
    method: 'POST',
    body: JSON.stringify({ apiKey }),
  }),
};


