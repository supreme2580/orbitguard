/**
 * OrbitGuard API Client
 */

/**
 * Resolve the API base URL from the optional `VITE_API_BASE_URL` build-time
 * variable:
 *  - unset/empty  → same-origin `/api` (local dev: Vite proxy → localhost:4000)
 *  - absolute URL → trailing slashes trimmed and the `/api` suffix ensured,
 *    e.g. `https://orbitguard-theta.vercel.app` → `.../vercel.app/api`
 *
 * The value is a public URL embedded in the bundle — never a secret.
 */
export function resolveApiBase(raw: string | undefined): string {
  const base = (raw ?? '').trim().replace(/\/+$/, '');
  if (!base) return '/api';
  return /\/api$/.test(base) ? base : `${base}/api`;
}

export const API_BASE = resolveApiBase(import.meta.env.VITE_API_BASE_URL);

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

// Missions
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

  approve: (id: string) =>
    request<any>(`/missions/${id}/approve`, {
      method: 'POST',
    }),

  run: (
    id: string,
    options: { userLlmApiKey?: string; paymentWallet?: 'demo' | 'personal' } = {}
  ) =>
    request<any>(`/missions/${id}/run`, {
      method: 'POST',
      body: JSON.stringify({
        userLlmApiKey: options.userLlmApiKey,
        paymentWallet: options.paymentWallet ?? 'demo',
      }),
    }),

  pause: (id: string) => request<any>(`/missions/${id}/pause`, { method: 'POST' }),

  resume: (id: string) => request<any>(`/missions/${id}/resume`, { method: 'POST' }),

  end: (id: string) => request<any>(`/missions/${id}/end`, { method: 'POST' }),

  /**
   * Report envelope: { format: 'markdown', content: <markdown TEXT>, reportMetadata }.
   * The Markdown content is a plain string and is never JSON-parsed as markdown.
   */
  getReport: (id: string) => request<ReportEnvelope>(`/missions/${id}/report`),

  /**
   * Raw Markdown download. Fetched as TEXT (not JSON) so a report beginning
   * with '#' can never trigger a JSON parse error.
   */
  downloadReportMarkdown: async (id: string): Promise<string> => {
    const response = await fetch(`${API_BASE}/missions/${id}/report?format=markdown`, {
      credentials: 'include',
    });
    if (!response.ok) {
      throw new ApiError('DOWNLOAD_FAILED', `Report download failed (HTTP ${response.status})`, false);
    }
    return response.text();
  },

  /** Structured JSON export envelope (distinct from the Markdown download). */
  downloadReportJson: (id: string) => request<ReportEnvelope>(`/missions/${id}/report?format=json`),

  getActivity: (id: string, since?: string) => {
    const url = since ? `/missions/${id}/activity?since=${since}` : `/missions/${id}/activity`;
    return request<any>(url);
  },
};

// ============================================================================
// Report envelope types
// ============================================================================

export interface PaymentReceipt {
  serviceKey: string;
  resource: string;
  interface: string;
  amountUsdc: string;
  status: string;
  chainVerified: boolean | null;
  chainLedger: number | null;
  denialCode: string | null;
  denialExplanation: string | null;
  transactionHash: string | null;
  explorerUrl: string | null;
  purchased: boolean;
}

export interface ReportMetadata {
  id: string;
  missionId: string;
  title: string;
  summary: string;
  createdAt: string;
  sources: Array<{
    id: string;
    title: string;
    url: string;
    sourceDomain: string;
    transactionHash?: string;
    amountUnits?: number;
  }>;
  paymentReceipts: PaymentReceipt[];
  budget: {
    totalUsdc: string;
    spentUsdc: string;
    reservedUsdc: string;
    remainingUsdc: string;
    settledCount: number;
    deniedCount: number;
    uncertainCount: number;
  };
}

export interface ReportEnvelope {
  format: 'markdown';
  content: string;
  reportMetadata: ReportMetadata;
}

// ============================================================================
// Personal wallet (connected Stellar wallet) endpoints
// ============================================================================

export interface PersonalWalletStatus {
  connected: boolean;
  publicKey?: string;
  network?: string;
  networkPassphrase?: string;
  connectedAt?: string;
  caip2Network?: string;
  usdcBalance?: string | null;
  usdcBalanceUnits?: number;
  balancesAvailable?: boolean;
  hasTrustline?: boolean;
  xlmBalance?: string | null;
  testnetOnly?: boolean;
}

export interface WalletSignRequest {
  id: string;
  missionId: string;
  walletAddress: string;
  authEntryXdr: string;
  networkPassphrase?: string;
  address?: string;
  createdAt: string;
  expiresAt: string;
  description: string;
}

export const walletApi = {
  personal: () => request<PersonalWalletStatus>('/wallet/personal'),

  disconnect: () => request<{ connected: boolean }>('/wallet/personal/disconnect', { method: 'POST' }),

  signRequests: () =>
    request<{ items: WalletSignRequest[]; timeoutMs: number }>('/wallet/sign-requests'),

  completeSignRequest: (id: string, result: { signedAuthEntry?: string; error?: string }) =>
    request<{ completed: boolean }>(`/wallet/sign-requests/${id}/complete`, {
      method: 'POST',
      body: JSON.stringify(result),
    }),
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