/**
 * OrbitGuard XLM402 Adapter
 * 
 * Encapsulates all interactions with the XLM402 paid API service.
 * Handles health checks, catalogue fetching, and typed request/response.
 */

import { config } from '../../config';
import { executeGuardedPayment, PolicyDeniedError, PaymentStatusUncertainError } from '../x402';
import { generateId, nowISO } from '../../db';
import { db } from '../../db';
import * as schema from '../../db/schema';
import { eq, and } from 'drizzle-orm';
import { NewsHeadline, ScrapedArticle, NewsCategory } from '@orbitguard/shared';
import { z } from 'zod';

// ============================================================================
// Types & Schemas
// ============================================================================

const HealthResponseSchema = z.object({
  status: z.string(),
  timestamp: z.string(),
  version: z.string().optional(),
});

const CatalogItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  method: z.string(),
  path: z.string(),
  price_usd: z.number(),
  asset: z.string(),
  network: z.string(),
  scheme: z.string(),
  testnet: z.boolean().optional(),
});

const CatalogResponseSchema = z.array(CatalogItemSchema);

const NewsResponseSchema = z.object({
  paid: z.boolean(),
  price_usd: z.number(),
  assets: z.array(z.string()),
  network: z.string(),
  data: z.object({
    articles: z.array(z.object({
      title: z.string(),
      url: z.string().url(),
      source: z.string(),
      published_at: z.string().optional(),
      excerpt: z.string().optional(),
    })),
    category: z.string(),
    total: z.number().optional(),
  }),
});

const ScrapeRequestSchema = z.object({
  url: z.string().url(),
  format: z.enum(['markdown', 'text', 'html']).default('markdown'),
  include_links: z.boolean().default(true),
  include_metadata: z.boolean().default(true),
  include_json_ld: z.boolean().default(true),
  max_chars: z.number().int().positive().default(12000),
});

const ScrapeResponseSchema = z.object({
  paid: z.boolean(),
  price_usd: z.number(),
  assets: z.array(z.string()),
  network: z.string(),
  data: z.object({
    url: z.string().url(),
    title: z.string(),
    content: z.string(),
    metadata: z.record(z.unknown()).optional(),
    links: z.array(z.string().url()).optional(),
    json_ld: z.unknown().optional(),
  }),
});

// ============================================================================
// XLM402 Provider Class
// ============================================================================

export class Xlm402Provider {
  private baseUrl: string;
  private healthCache: { data: z.infer<typeof HealthResponseSchema>; timestamp: number } | null = null;
  private catalogCache: { data: z.infer<typeof CatalogResponseSchema>; timestamp: number } | null = null;
  private readonly CACHE_TTL = 60_000; // 1 minute
  
  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl || config.xlm402BaseUrl;
  }
  
  /**
   * Check service health
   */
  async checkHealth(): Promise<{ healthy: boolean; data?: z.infer<typeof HealthResponseSchema>; error?: string }> {
    // Return cached if fresh
    if (this.healthCache && Date.now() - this.healthCache.timestamp < this.CACHE_TTL) {
      return { healthy: this.healthCache.data.status === 'ok', data: this.healthCache.data };
    }
    
    try {
      const response = await fetch(`${this.baseUrl}/health`, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      
      if (!response.ok) {
        return { healthy: false, error: `HTTP ${response.status}` };
      }
      
      const data = HealthResponseSchema.parse(await response.json());
      this.healthCache = { data, timestamp: Date.now() };
      return { healthy: data.status === 'ok', data };
    } catch (error) {
      return { healthy: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }
  
  /**
   * Fetch service catalogue
   */
  async getCatalog(): Promise<z.infer<typeof CatalogResponseSchema>> {
    if (this.catalogCache && Date.now() - this.catalogCache.timestamp < this.CACHE_TTL) {
      return this.catalogCache.data;
    }
    
    try {
      const response = await fetch(`${this.baseUrl}/api/catalog`, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      
      if (!response.ok) {
        throw new Error(`Catalog fetch failed: HTTP ${response.status}`);
      }
      
      const data = CatalogResponseSchema.parse(await response.json());
      this.catalogCache = { data, timestamp: Date.now() };
      return data;
    } catch (error) {
      console.error('Failed to fetch XLM402 catalog:', error);
      return [];
    }
  }
  
  /**
   * Get Testnet services from catalogue
   */
  async getTestnetServices() {
    const catalog = await this.getCatalog();
    return catalog.filter(item => item.testnet === true && item.network === 'stellar:testnet');
  }
  
  /**
   * Fetch technology headlines (paid)
   * This goes through the guarded payment client
   */
  async fetchHeadlines(
    missionId: string,
    category: NewsCategory = 'tech',
    limit = 12,
    maxPerFeed = 6
  ): Promise<{ headlines: NewsHeadline[]; paymentAttemptId: string }> {
    const requestId = generateId();
    const route = `/testnet/news/${category}`;
    const queryParams = new URLSearchParams({ limit: String(limit), max_per_feed: String(maxPerFeed) });
    const url = `${route}?${queryParams}`;
    
    const result = await executeGuardedPayment({
      missionId,
      requestId,
      serviceKey: 'news',
      httpMethod: 'GET',
      route: url,
      resourceUrl: `${this.baseUrl}${url}`,
    });
    
    if (!result.success || !result.responseData) {
      throw new Error(`Failed to fetch headlines: ${result.error || 'No response data'}`);
    }
    
    const parsed = NewsResponseSchema.safeParse(result.responseData);
    if (!parsed.success) {
      throw new Error(`Invalid news response: ${parsed.error.message}`);
    }
    
    const headlines: NewsHeadline[] = parsed.data.data.articles.map(a => ({
      title: a.title,
      url: a.url,
      source: a.source,
      publishedAt: a.published_at,
      excerpt: a.excerpt,
    }));
    
    return { headlines, paymentAttemptId: result.paymentAttemptId };
  }
  
  /**
   * Scrape article content (paid)
   */
  async scrapeArticle(
    missionId: string,
    url: string,
    options: {
      format?: 'markdown' | 'text' | 'html';
      includeLinks?: boolean;
      includeMetadata?: boolean;
      includeJsonLd?: boolean;
      maxChars?: number;
    } = {}
  ): Promise<{ article: ScrapedArticle; paymentAttemptId: string }> {
    const requestId = generateId();
    const route = '/testnet/scrape/extract';
    
    const body = ScrapeRequestSchema.parse({
      url,
      format: options.format || 'markdown',
      include_links: options.includeLinks ?? true,
      include_metadata: options.includeMetadata ?? true,
      include_json_ld: options.includeJsonLd ?? true,
      max_chars: options.maxChars ?? 12000,
    });
    
    const result = await executeGuardedPayment({
      missionId,
      requestId,
      serviceKey: 'scrape',
      httpMethod: 'POST',
      route,
      resourceUrl: url,
      body,
    });
    
    if (!result.success || !result.responseData) {
      throw new Error(`Failed to scrape article: ${result.error || 'No response data'}`);
    }
    
    const parsed = ScrapeResponseSchema.safeParse(result.responseData);
    if (!parsed.success) {
      throw new Error(`Invalid scrape response: ${parsed.error.message}`);
    }
    
    const article: ScrapedArticle = {
      url: parsed.data.data.url,
      title: parsed.data.data.title,
      content: parsed.data.data.content,
      metadata: parsed.data.data.metadata,
      links: parsed.data.data.links,
      jsonLd: parsed.data.data.json_ld,
    };
    
    return { article, paymentAttemptId: result.paymentAttemptId };
  }
}

// Singleton instance
export const xlm402Provider = new Xlm402Provider();

// ============================================================================
// Helper: Get quoted price for a service (for UI planning)
// ============================================================================

export async function getQuotedPrice(serviceKey: 'news' | 'scrape'): Promise<number | null> {
  const catalog = await xlm402Provider.getCatalog();
  const service = catalog.find(item => 
    item.testnet === true && 
    item.network === 'stellar:testnet' &&
    (
      (serviceKey === 'news' && item.path.includes('/news/')) ||
      (serviceKey === 'scrape' && item.path.includes('/scrape/'))
    )
  );
  return service?.price_usd ?? null;
}
