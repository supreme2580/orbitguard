/**
 * Health and Network Routes
 */

import type { FastifyInstance } from 'fastify';
import { config } from '../config';
import { checkTestnetSetup } from '../services/stellar';
import { rail402Provider } from '../services/providers/rail402/rail402.provider';
import { checkConnection } from '../db';

export async function healthRoutes(app: FastifyInstance) {
  // Health check
  app.get('/api/health', async () => {
    const dbHealthy = checkConnection();
    // The Rail402 client applies its own request timeout.
    const marketplace = await rail402Provider.health();

    return {
      status: dbHealthy && marketplace.healthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      database: dbHealthy ? 'connected' : 'disconnected',
      marketplace: 'Rail402 Bazaar',
      marketplaceHealthy: marketplace.healthy,
      marketplaceVersion: marketplace.version,
      marketplaceError: marketplace.error,
      network: 'stellar:testnet',
    };
  });
  
  // Network info (always testnet)
  app.get('/api/network', async () => {
    return {
      network: config.stellarNetwork,
      rpcUrl: config.stellarRpcUrl,
      horizonUrl: config.stellarHorizonUrl,
      testnetOnly: true,
      message: 'This application only operates on Stellar Testnet. Testnet assets have no real-world value.',
    };
  });
  
  // Wallet status
  app.get('/api/wallet', async () => {
    const setup = await checkTestnetSetup(config.stellarSecretKey);
    
    return {
      configured: setup.configured,
      publicAddress: setup.publicKey,
      shortAddress: setup.publicKey ? `${setup.publicKey.slice(0, 6)}...${setup.publicKey.slice(-4)}` : null,
      usdcBalance: setup.usdcBalance,
      usdcBalanceUnits: setup.usdcBalanceUnits.toString(),
      balancesAvailable: setup.balancesAvailable,
      xlmBalance: setup.xlmBalance,
      hasTrustline: setup.hasTrustline,
      needsFunding: setup.needsFunding,
      needsTrustline: setup.needsTrustline,
      needsUSDC: setup.needsUSDC,
      explorerUrl: setup.publicKey ? `https://stellar.expert/explorer/testnet/account/${setup.publicKey}` : null,
      errors: setup.errors,
    };
  });
}
