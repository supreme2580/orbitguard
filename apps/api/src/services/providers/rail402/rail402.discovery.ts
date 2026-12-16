/**
 * Rail402 Bazaar discovery: normalize raw discovery items into OrbitGuard's
 * provider-agnostic DiscoveredService shape.
 *
 * Normalization rules (fail closed):
 * - Only payment options on the configured network (stellar:testnet), with the
 *   `exact` scheme and the configured Testnet USDC SAC asset are purchasable.
 * - The trust classification is taken verbatim from the marketplace
 *   (settled | origin_verified | domain_verified); it is never relabeled.
 * - Items missing a trust classification, a network-matching listing, or a
 *   safe-integer atomic amount are skipped (null), never guessed.
 */

import type { DiscoveredService } from '@orbitguard/shared';
import { parseAtomicUSDC } from '@orbitguard/shared';
import type { DiscoveryItem } from './rail402.schemas';

/**
 * Stable lowercase slug for the mission allowlist.
 * HTTP resources use the last path segment (dynamic segments keep their colon);
 * MCP resources use the tool name.
 */
export function serviceKeyFromItem(item: DiscoveryItem, toolName?: string): string {
  let base: string;
  if (item.type === 'mcp') {
    base = toolName ?? 'mcp-tool';
  } else {
    try {
      const url = new URL(item.resource);
      // Last STATIC path segment (dynamic ":param" segments are skipped so a
      // route template like /forecast/:city slugs as "forecast").
      const segments = url.pathname.split('/').filter(Boolean);
      const staticSegments = segments.filter((s) => !s.startsWith(':'));
      base = staticSegments[staticSegments.length - 1] ?? 'resource';
    } catch {
      base = 'resource';
    }
  }
  base = base.replace(/[^a-zA-Z0-9:_-]/g, '_').toLowerCase();
  if (!/^[a-z0-9]/.test(base)) base = `s_${base}`;
  return base.slice(0, 64);
}

/**
 * Normalize one discovery item. Returns null when the item is not purchasable
 * under OrbitGuard's rules (wrong network, wrong scheme, wrong asset, missing
 * trust, missing listing, or unsafe amount).
 */
export function normalizeDiscoveredService(
  item: DiscoveryItem,
  network: string,
  asset: string
): DiscoveredService | null {
  const option = item.accepts.find(
    (a) => a.network === network && a.scheme === 'exact' && a.asset === asset
  );
  if (!option) return null;

  const r402 = item.rail402;
  if (!r402 || !r402.trust) return null;

  const listing =
    r402.listings?.find((l) => l.network === network) ?? r402.listings?.[0];
  if (!listing) return null;

  // Strict atomic amount: integer string only, within JS safe range.
  let priceUnits: number;
  try {
    const units = parseAtomicUSDC(option.amount);
    if (units > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    priceUnits = Number(units);
  } catch {
    return null;
  }

  const toolName = item.type === 'mcp' ? r402.toolName : undefined;
  const method =
    r402.method ?? (item.type === 'http' ? 'GET' : toolName ?? 'call');

  const bazaarExt = item.extensions?.bazaar as { info?: unknown } | undefined;

  return {
    serviceKey: serviceKeyFromItem(item, toolName),
    resourceUrl: item.resource,
    resourceType: item.type,
    method,
    toolName,
    description: item.description ?? item.serviceName ?? 'Paid marketplace resource',
    mimeType: item.mimeType,
    priceUnits,
    asset: option.asset,
    network: option.network,
    scheme: 'exact',
    payTo: option.payTo,
    sellerOwner: listing.owner,
    trust: r402.trust,
    settlements: r402.settlements ?? listing.settlements ?? 0,
    listingId: listing.id,
    listingVersion: listing.version,
    inputExample: bazaarExt?.info ?? undefined,
  };
}

/** Normalize a list of items, skipping unpurchasable ones, deduped per resource+tool. */
export function normalizeServices(
  items: DiscoveryItem[],
  network: string,
  asset: string
): DiscoveredService[] {
  const seen = new Set<string>();
  const out: DiscoveredService[] = [];
  for (const item of items) {
    const service = normalizeDiscoveredService(item, network, asset);
    if (!service) continue;
    // MCP endpoints publish one item per tool under the same resource URL, so
    // the service slug (tool name) must be part of the identity.
    const key = `${service.resourceUrl}::${service.network}::${service.serviceKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(service);
  }
  return out;
}