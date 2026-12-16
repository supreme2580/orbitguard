/**
 * Services Routes — live Rail402 Bazaar discovery.
 *
 * Every listing shown here comes from the hosted Testnet Bazaar at purchase
 * time. Nothing is hardcoded: an empty or unavailable catalog renders as an
 * empty/unavailable state in the UI, never as invented services.
 */

import type { FastifyInstance, FastifyReply } from 'fastify';
import { config } from '../config';
import { rail402Provider } from '../services/providers/rail402/rail402.provider';
import { Rail402ClientError } from '../services/providers/rail402/rail402.client';

function marketplaceError(reply: FastifyReply, error: unknown) {
  if (error instanceof Rail402ClientError) {
    return reply.code(502).send({
      error: {
        code: 'MARKETPLACE_UNAVAILABLE',
        message: `Rail402 Bazaar unavailable: ${error.message}`,
        recoverable: error.retryable,
      },
    });
  }
  return reply.code(500).send({
    error: { code: 'MARKETPLACE_ERROR', message: 'Unexpected marketplace error', recoverable: true },
  });
}

export async function servicesRoutes(app: FastifyInstance) {
  // Facilitator + Bazaar status
  app.get('/api/services/health', async () => {
    const health = await rail402Provider.health();
    return {
      marketplace: 'Rail402 Bazaar',
      facilitatorUrl: config.rail402BaseUrl,
      network: config.rail402Network,
      asset: config.rail402Asset,
      healthy: health.healthy,
      version: health.version,
      error: health.error,
      checkedAt: new Date().toISOString(),
    };
  });

  // Full Testnet catalog (or search when ?q= is present)
  app.get('/api/services', async (request, reply) => {
    const query = request.query as { q?: string; limit?: string };

    try {
      const services = query.q
        ? await rail402Provider.discover({ query: query.q, limit: Number(query.limit) || 20 })
        : await rail402Provider.discover({ limit: Number(query.limit) || 100 });

      return {
        marketplace: 'Rail402 Bazaar',
        network: config.rail402Network,
        query: query.q ?? null,
        services,
        count: services.length,
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      return marketplaceError(reply, error);
    }
  });

  // Natural-language search (explicit endpoint for the UI search box)
  app.get('/api/services/search', async (request, reply) => {
    const query = request.query as { q?: string; limit?: string };
    const q = (query.q ?? '').trim();
    if (q.length === 0) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Missing search query (q)', recoverable: true },
      });
    }
    if (q.length > 500) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Search query too long (max 500 characters)', recoverable: true },
      });
    }

    try {
      const services = await rail402Provider.search(q, Number(query.limit) || 20);
      return {
        marketplace: 'Rail402 Bazaar',
        network: config.rail402Network,
        query: q,
        services,
        count: services.length,
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      return marketplaceError(reply, error);
    }
  });
}