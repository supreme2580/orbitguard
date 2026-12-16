/**
 * Services Routes
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { xlm402Provider } from '../services/xlm402';
import { getQuotedPrice } from '../services/xlm402';
import { NewsCategory } from '@orbitguard/shared';

export async function servicesRoutes(app: FastifyInstance) {
  // Get approved services
  app.get('/api/services', async () => {
    const health = await xlm402Provider.checkHealth();
    const catalog = await xlm402Provider.getCatalog();
    const testnetServices = catalog.filter(s => s.testnet === true && s.network === 'stellar:testnet');
    
    // Get quoted prices
    const newsPrice = await getQuotedPrice('news');
    const scrapePrice = await getQuotedPrice('scrape');
    
    const services = [
      {
        key: 'news',
        name: 'XLM402 Technology News',
        provider: 'xlm402.com',
        hostname: 'xlm402.com',
        method: 'GET',
        route: '/testnet/news/:category',
        description: 'Aggregated technology headlines from multiple sources',
        testnetSupported: health.healthy,
        settlementAsset: 'USDC (Stellar Testnet SAC)',
        priceUsd: newsPrice,
        lastHealthCheck: new Date().toISOString(),
        enabled: true,
        documentation: 'https://xlm402.com/docs',
        categories: ['tech', 'ai', 'global', 'economics', 'blockchain', 'politics', 'sports', 'business', 'science', 'entertainment', 'gaming', 'security', 'health'],
      },
      {
        key: 'scrape',
        name: 'XLM402 Public-page Extraction',
        provider: 'xlm402.com',
        hostname: 'xlm402.com',
        method: 'POST',
        route: '/testnet/scrape/extract',
        description: 'Extract article content from public URLs',
        testnetSupported: health.healthy,
        settlementAsset: 'USDC (Stellar Testnet SAC)',
        priceUsd: scrapePrice,
        lastHealthCheck: new Date().toISOString(),
        enabled: true,
        documentation: 'https://xlm402.com/docs',
      },
    ];
    
    return { services, providerHealth: health };
  });
  
  // Get news categories
  app.get('/api/services/categories', async () => {
    const categories: Array<{ key: NewsCategory; label: string }> = [
      { key: 'tech', label: 'Technology' },
      { key: 'ai', label: 'AI' },
      { key: 'global', label: 'Global' },
      { key: 'economics', label: 'Economics' },
      { key: 'blockchain', label: 'Blockchain' },
      { key: 'politics', label: 'Politics' },
      { key: 'sports', label: 'Sports' },
      { key: 'business', label: 'Business' },
      { key: 'science', label: 'Science' },
      { key: 'entertainment', label: 'Entertainment' },
      { key: 'gaming', label: 'Gaming' },
      { key: 'security', label: 'Security' },
      { key: 'health', label: 'Health' },
    ];
    
    return { categories };
  });
}
