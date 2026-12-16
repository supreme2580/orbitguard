/**
 * Rail402 provider: the concrete MarketplaceProvider for the Rail402 Bazaar.
 * Wraps Rail402Client + discovery normalization with config-driven network and
 * asset, so the rest of OrbitGuard stays provider-agnostic.
 */

import { config } from '../../../config';
import { Rail402Client, Rail402ClientError } from './rail402.client';
import { normalizeServices } from './rail402.discovery';
import type {
  MarketplaceHealth,
  MarketplaceProvider,
  DiscoverOptions,
} from '../provider.interface';
import type { DiscoveredService } from '@orbitguard/shared';

export class Rail402Provider implements MarketplaceProvider {
  readonly name = 'rail402';
  readonly client: Rail402Client;
  private readonly asset: string;
  private readonly network: string;

  constructor(baseUrl?: string, network?: string, asset?: string) {
    this.network = network ?? config.rail402Network;
    this.asset = asset ?? config.rail402Asset;
    this.client = new Rail402Client({
      baseUrl: baseUrl ?? config.rail402BaseUrl,
      network: this.network,
    });
  }

  async health(): Promise<MarketplaceHealth> {
    try {
      const health = await this.client.health();
      return { healthy: health.status === 'ok', version: health.version };
    } catch (error) {
      return {
        healthy: false,
        error: error instanceof Error ? error.message : 'unreachable',
      };
    }
  }

  /** Full Testnet catalog (paginated up to `limit` resources). */
  async list(limit = 100): Promise<DiscoveredService[]> {
    const response = await this.client.listResources({ limit });
    return normalizeServices(response.items, this.network, this.asset);
  }

  /** Natural-language search over the Bazaar. */
  async search(query: string, limit = 20): Promise<DiscoveredService[]> {
    const response = await this.client.searchResources({ query, limit });
    return normalizeServices(response.resources, this.network, this.asset);
  }

  async discover(options: DiscoverOptions = {}): Promise<DiscoveredService[]> {
    if (options.query && options.query.trim().length > 0) {
      return this.search(options.query, options.limit ?? 20);
    }
    return this.list(options.limit ?? 100);
  }
}

/** Convenience re-export so route/agent code can catch provider errors. */
export { Rail402ClientError };

/** Singleton used by routes and the agent. */
export const rail402Provider = new Rail402Provider();