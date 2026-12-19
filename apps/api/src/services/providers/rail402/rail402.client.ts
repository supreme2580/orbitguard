/**
 * Rail402 Bazaar client.
 *
 * Talks to the hosted Testnet facilitator + discovery service
 * (https://testnet.rail402.dev). Read-only discovery: no keys, no payments.
 * Every payment goes through OrbitGuard's guarded x402 client instead.
 *
 * Guarantees:
 * - Discovery requests are always scoped to the configured network
 *   (stellar:testnet), so a pubnet listing can never enter an OrbitGuard
 *   mission even though the hosted catalog serves both networks.
 * - Malformed or unavailable catalogs degrade gracefully: callers receive a
 *   typed Rail402ClientError and OrbitGuard shows an empty/unavailable state
 *   rather than invented services.
 */

import type { z } from 'zod';
import { orbitFetch, type FetchLikeResponse } from '../../../utils/fetch';
import {
  Rail402HealthSchema,
  Rail402ReadySchema,
  Rail402SupportedSchema,
  ListResourcesResponseSchema,
  SearchResponseSchema,
  Rail402ErrorSchema,
  type Rail402Health,
  type Rail402Ready,
  type Rail402Supported,
  type ListResourcesResponse,
  type SearchResponse,
} from './rail402.schemas';

export interface Rail402ClientOptions {
  baseUrl: string;
  /** Network every discovery request is scoped to (stellar:testnet only). */
  network: string;
  requestTimeoutMs?: number;
}

export interface ListResourcesOptions {
  limit?: number;
  offset?: number;
  asOf?: string;
  type?: 'http' | 'mcp';
  scheme?: string;
  payTo?: string;
}

export interface SearchResourcesOptions {
  query: string;
  limit?: number;
  cursor?: string;
  type?: 'http' | 'mcp';
  scheme?: string;
  payTo?: string;
  asset?: string;
  maxPrice?: string;
}

export class Rail402ClientError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(message: string, code: string, status: number | null = null, retryable = false) {
    super(message);
    this.name = 'Rail402ClientError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export class Rail402Client {
  private readonly baseUrl: string;
  private readonly network: string;
  private readonly timeoutMs: number;

  constructor(options: Rail402ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.network = options.network;
    this.timeoutMs = options.requestTimeoutMs ?? 8000;
  }

  // -------------------------------------------------------------------------
  // Service endpoints
  // -------------------------------------------------------------------------

  async health(): Promise<Rail402Health> {
    return this.get('/health', Rail402HealthSchema);
  }

  async ready(): Promise<Rail402Ready> {
    return this.get('/ready', Rail402ReadySchema);
  }

  async supported(): Promise<Rail402Supported> {
    return this.get('/supported', Rail402SupportedSchema);
  }

  // -------------------------------------------------------------------------
  // Bazaar discovery (always scoped to the configured network)
  // -------------------------------------------------------------------------

  async listResources(options: ListResourcesOptions = {}): Promise<ListResourcesResponse> {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.offset !== undefined) params.set('offset', String(options.offset));
    if (options.asOf !== undefined) params.set('asOf', options.asOf);
    if (options.type !== undefined) params.set('type', options.type);
    if (options.scheme !== undefined) params.set('scheme', options.scheme);
    if (options.payTo !== undefined) params.set('payTo', options.payTo);
    // Hard filter: never return payment options from another network.
    params.set('network', this.network);
    return this.get(`/discovery/resources?${params.toString()}`, ListResourcesResponseSchema);
  }

  async searchResources(options: SearchResourcesOptions): Promise<SearchResponse> {
    const params = new URLSearchParams();
    params.set('query', options.query);
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.cursor !== undefined) params.set('cursor', options.cursor);
    if (options.type !== undefined) params.set('type', options.type);
    if (options.scheme !== undefined) params.set('scheme', options.scheme);
    if (options.payTo !== undefined) params.set('payTo', options.payTo);
    if (options.asset !== undefined) params.set('asset', options.asset);
    if (options.maxPrice !== undefined) params.set('maxPrice', options.maxPrice);
    params.set('network', this.network);
    return this.get(`/discovery/search?${params.toString()}`, SearchResponseSchema);
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  private async get<T>(pathWithQuery: string, schema: z.ZodType<T>): Promise<T> {
    const url = `${this.baseUrl}${pathWithQuery}`;
    let response: FetchLikeResponse;
    try {
      response = await orbitFetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new Rail402ClientError(
        `Rail402 request failed: ${error instanceof Error ? error.message : 'network error'}`,
        'rail402_unreachable',
        null,
        true
      );
    }

    if (!response.ok) {
      // Parse the documented error body when present; fall back to status text.
      let code = `rail402_http_${response.status}`;
      let reason = '';
      let retryable = response.status === 429 || response.status === 503;
      try {
        const body: unknown = await response.json();
        const parsed = Rail402ErrorSchema.safeParse(body);
        if (parsed.success) {
          code = parsed.data.error.code;
          reason = parsed.data.error.reason ?? '';
          if (parsed.data.error.retryable !== undefined) retryable = parsed.data.error.retryable;
        }
      } catch {
        // Non-JSON error body; keep the status-derived code.
      }
      throw new Rail402ClientError(
        `Rail402 ${pathWithQuery.split('?')[0]} failed: HTTP ${response.status}${reason ? ` (${reason})` : ''}`,
        code,
        response.status,
        retryable
      );
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new Rail402ClientError('Rail402 returned a non-JSON response', 'rail402_malformed_response', response.status);
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new Rail402ClientError(
        `Rail402 response failed validation: ${parsed.error.message.slice(0, 300)}`,
        'rail402_malformed_response',
        response.status
      );
    }
    return parsed.data;
  }
}