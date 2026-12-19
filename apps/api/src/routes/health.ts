/**
 * Health and Network Routes
 */

import type { FastifyInstance } from 'fastify';
import { config } from '../config';
import { checkTestnetSetup } from '../services/stellar';
import { rail402Provider } from '../services/providers/rail402/rail402.provider';
import { checkConnection } from '../db';
import { NemotronClient } from '../services/llm/nemotron';

export async function healthRoutes(app: FastifyInstance) {
  // Health check
  app.get('/api/health', async () => {
    const dbHealthy = await checkConnection();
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

  // AI Provider status
  app.get('/api/ai/provider', async () => {
    const hasDefaultKey = Boolean(config.llmApiKey && config.llmBaseUrl && config.llmModel);
    const defaultClient = hasDefaultKey ? NemotronClient.fromEnv() : null;
    
    return {
      provider: 'NVIDIA',
      model: config.llmModel || 'nvidia/nemotron-3-ultra-550b-a55b',
      baseUrl: config.llmBaseUrl || 'https://integrate.api.nvidia.com/v1',
      defaultProviderAvailable: hasDefaultKey && defaultClient !== null,
      defaultProviderConfigured: hasDefaultKey,
      notice: 'Your prompts and purchased information are sent to NVIDIA\'s hosted inference API when using Nemotron. Do not submit sensitive information. Model inference usage may be subject to NVIDIA\'s service limits and policies.',
      budgetNotice: 'LLM inference usage is separate from the mission\'s USDC service-purchase budget.',
    };
  });

  // Validate user-provided NVIDIA API key
  app.post('/api/ai/validate-key', async (request, reply) => {
    const body = (request.body ?? {}) as { apiKey?: string };
    const apiKey = body.apiKey?.trim();
    
    if (!apiKey) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'API key is required', recoverable: true },
      });
    }
    
    const client = new NemotronClient({
      baseUrl: config.llmBaseUrl || 'https://integrate.api.nvidia.com/v1',
      apiKey,
      model: config.llmModel || 'nvidia/nemotron-3-ultra-550b-a55b',
    });
    
    try {
      // Test with a simple completion request
      const response = await client.complete([
        { role: 'user', content: 'Reply with OK' },
      ], undefined, { maxTokens: 10, temperature: 0 });
      
      if (response.choices && response.choices.length > 0) {
        return { valid: true, model: config.llmModel || 'nvidia/nemotron-3-ultra-550b-a55b' };
      }
      
      return reply.code(400).send({
        error: { code: 'INVALID_KEY', message: 'API key validation failed: no response from model', recoverable: true },
      });
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Unknown error';
      // Never echo a supplied key back, even if an upstream error quotes it.
      const safeMessage = errMsg.split(apiKey).join('[REDACTED]').slice(0, 300);
      return reply.code(400).send({
        error: { code: 'INVALID_KEY', message: `API key validation failed: ${safeMessage}`, recoverable: true },
      });
    }
  });
}