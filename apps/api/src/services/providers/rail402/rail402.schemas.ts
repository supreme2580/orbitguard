/**
 * Rail402 API response schemas.
 *
 * Field shapes mirror the LIVE responses captured from
 * https://testnet.rail402.dev on 2026-12-16 (/health, /ready, /supported,
 * /discovery/resources, /discovery/search) and the 402 challenge from
 * https://demo.rail402.dev/weather. Unknown fields are tolerated via
 * passthrough so a facilitator upgrade cannot break discovery.
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Facilitator service endpoints
// ---------------------------------------------------------------------------

export const Rail402HealthSchema = z
  .object({
    status: z.string(),
    version: z.string().optional(),
    state: z.string().optional(),
    checkedAt: z.string().optional(),
    warnings: z.array(z.unknown()).optional(),
  })
  .passthrough();
export type Rail402Health = z.infer<typeof Rail402HealthSchema>;

export const Rail402ReadySchema = z
  .object({
    ready: z.boolean(),
    checks: z.record(z.unknown()).optional(),
  })
  .passthrough();
export type Rail402Ready = z.infer<typeof Rail402ReadySchema>;

export const Rail402SupportedKindSchema = z
  .object({
    x402Version: z.number(),
    scheme: z.string(),
    network: z.string(),
    extra: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const Rail402SupportedSchema = z
  .object({
    kinds: z.array(Rail402SupportedKindSchema),
    extensions: z.array(z.string()).optional(),
    signers: z.record(z.array(z.string())).optional(),
  })
  .passthrough();
export type Rail402Supported = z.infer<typeof Rail402SupportedSchema>;

// ---------------------------------------------------------------------------
// Discovery items (x402 v2 discovery shape + Rail402 extensions)
// ---------------------------------------------------------------------------

/** A single x402 payment option ("accepts" entry) on one network. */
export const BazaarPaymentOptionSchema = z
  .object({
    scheme: z.string(),
    network: z.string(),
    amount: z.string(),
    asset: z.string(),
    payTo: z.string(),
    maxTimeoutSeconds: z.number().optional(),
    extra: z.record(z.unknown()).optional(),
  })
  .passthrough();
export type BazaarPaymentOption = z.infer<typeof BazaarPaymentOptionSchema>;

export const BazaarListingSchema = z
  .object({
    id: z.string(),
    network: z.string(),
    version: z.number().int().nonnegative(),
    trust: z.enum(['settled', 'origin_verified', 'domain_verified']),
    owner: z.string(),
    settlements: z.number().int().nonnegative().optional(),
    firstCataloged: z.string().optional(),
    lastSettled: z.string().nullable().optional(),
    stellar: z
      .object({
        checkedAt: z.string().optional(),
        domain: z
          .object({
            host: z.string(),
            claimsOwner: z.boolean().optional(),
            homeDomainMatches: z.boolean().optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
export type BazaarListing = z.infer<typeof BazaarListingSchema>;

export const BazaarExtensionSchema = z
  .object({
    method: z.string().optional(),
    toolName: z.string().optional(),
    trust: z.enum(['settled', 'origin_verified', 'domain_verified']).optional(),
    settlements: z.number().int().nonnegative().optional(),
    listings: z.array(BazaarListingSchema).optional(),
    options: z
      .array(
        z
          .object({
            listing: z.string().optional(),
            symbol: z.string().optional(),
            name: z.string().optional(),
            decimals: z.number().optional(),
            receivable: z.boolean().optional(),
          })
          .passthrough()
      )
      .optional(),
  })
  .passthrough();

export const BazaarInfoSchema = z
  .object({
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    routeTemplate: z.string().optional(),
  })
  .passthrough();
export type BazaarInfo = z.infer<typeof BazaarInfoSchema>;

export const DiscoveryItemSchema = z
  .object({
    resource: z.string().url(),
    type: z.enum(['http', 'mcp']),
    x402Version: z.number().optional(),
    accepts: z.array(BazaarPaymentOptionSchema),
    lastUpdated: z.string().optional(),
    description: z.string().optional(),
    mimeType: z.string().optional(),
    serviceName: z.string().optional(),
    tags: z.array(z.string()).optional(),
    iconUrl: z.string().optional(),
    extensions: z.record(z.unknown()).optional(),
    rail402: BazaarExtensionSchema.optional(),
  })
  .passthrough();
export type DiscoveryItem = z.infer<typeof DiscoveryItemSchema>;

export const DiscoveryPaginationSchema = z
  .object({
    limit: z.number().optional(),
    offset: z.number().optional(),
    total: z.number().optional(),
    asOf: z.string().optional(),
    cursor: z.string().nullable().optional(),
  })
  .passthrough();

export const ListResourcesResponseSchema = z
  .object({
    x402Version: z.number().optional(),
    items: z.array(DiscoveryItemSchema),
    pagination: DiscoveryPaginationSchema.optional(),
  })
  .passthrough();
export type ListResourcesResponse = z.infer<typeof ListResourcesResponseSchema>;

export const SearchResponseSchema = z
  .object({
    x402Version: z.number().optional(),
    resources: z.array(DiscoveryItemSchema),
    partialResults: z.boolean().optional(),
    pagination: DiscoveryPaginationSchema.optional(),
    rail402: z
      .object({
        method: z.string().optional(),
        recognised: z.array(z.string()).optional(),
        revision: z.number().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

/** Rail402 transport error body: { error: { code, reason?, retryable? } }. */
export const Rail402ErrorSchema = z
  .object({
    error: z
      .object({
        code: z.string(),
        reason: z.string().optional(),
        retryable: z.boolean().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type Rail402Error = z.infer<typeof Rail402ErrorSchema>;