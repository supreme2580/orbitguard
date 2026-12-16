/**
 * Provider-agnostic marketplace interface.
 *
 * The payment engine (services/x402) never imports a concrete provider: it
 * accepts an x402 challenge and enforces OrbitGuard policy. This interface is
 * what discovery, catalog routes and the agent consume, so another
 * x402-compatible marketplace can be integrated later without touching
 * payment code.
 */

import type { DiscoveredService } from '@orbitguard/shared';

export interface MarketplaceHealth {
  healthy: boolean;
  version?: string;
  error?: string;
}

export interface DiscoverOptions {
  /** Natural-language query. When omitted, the full catalog is listed. */
  query?: string;
  limit?: number;
}

export interface MarketplaceProvider {
  readonly name: string;
  health(): Promise<MarketplaceHealth>;
  discover(options?: DiscoverOptions): Promise<DiscoveredService[]>;
}