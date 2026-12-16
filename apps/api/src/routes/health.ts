/**
 * Health and Network Routes
 */

import { FastifyInstance } from 'fastify';
import { config } from '../config';
import { checkTestnetSetup } from '../services/stellar';
import { xlm402Provider } from '../services/xlm402';
import { checkConnection } from '../db';

export async function healthRoutes(app: FastifyInstance) {
  // Health check
  app.get('/api/health', async () => {
    const dbHealthy = checkConnection();
    const xlm402Health = await xlm402Provider.checkHealth();
    
    return {
      status: dbHealthy && xlm402Health.healthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      database: dbHealthy ? 'connected' : 'disconnected',
      xlm402: xlm402Health.healthy ? 'available' : 'unavailable',
      xlm402Error: xlm402Health.error,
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
      hasTrustline: setup.hasTrustline,
      xlmBalance: setup.xlmBalance,
      needsFunding: setup.needsFunding,
      needsTrustline: setup.needsTrustline,
      needsUSDC: setup.needsUSDC,
      explorerUrl: setup.publicKey ? `https://stellar.expert/explorer/testnet/account/${setup.publicKey}` : null,
      errors: setup.errors,
    };
  });
}
