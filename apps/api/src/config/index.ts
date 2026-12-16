/**
 * OrbitGuard API Configuration
 * 
 * All environment variables validated at startup.
 * Testnet-only enforcement built in.
 */

import 'dotenv/config';
import { z } from 'zod';
import { STELLAR_TESTNET_NETWORK, validateStellarTestnetOnly } from '@orbitguard/shared';

// Helper to parse optional URL (empty string = undefined)
const optionalUrl = z.string().url().or(z.literal('')).transform(v => v || undefined);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().default('file:./data/orbitguard.sqlite'),

  // Stellar — TESTNET ONLY
  STELLAR_NETWORK: z.literal(STELLAR_TESTNET_NETWORK).default(STELLAR_TESTNET_NETWORK),
  STELLAR_SECRET_KEY: z.string().min(56).max(56),
  STELLAR_RPC_URL: z.string().url().default('https://soroban-testnet.stellar.org'),
  STELLAR_HORIZON_URL: z.string().url().default('https://horizon-testnet.stellar.org'),

  // x402
  X402_FACILITATOR_URL: z.string().url().default('https://x402.org/facilitator'),

  // XLM402
  XLM402_BASE_URL: z.string().url().default('https://xlm402.com'),

  // Optional LLM adapter
  LLM_BASE_URL: optionalUrl,
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),

  // Hosted demo protection
  DEMO_ACCESS_PASSWORD: z.string().optional(),
  SESSION_SECRET: z.string().min(32),
});

type Env = z.infer<typeof EnvSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;

  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('❌ Invalid environment configuration:');
    console.error(parsed.error.flatten().fieldErrors);
    process.exit(1);
  }

  // Enforce testnet-only at runtime
  validateStellarTestnetOnly(parsed.data.STELLAR_NETWORK);

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function getEnvSafe(): Env | null {
  try {
    return getEnv();
  } catch {
    return null;
  }
}

// Runtime constants derived from env
export const config = {
  get isDevelopment() { return getEnv().NODE_ENV === 'development'; },
  get isProduction() { return getEnv().NODE_ENV === 'production'; },
  get isTest() { return getEnv().NODE_ENV === 'test'; },
  get apiPort() { return getEnv().API_PORT; },
  get webOrigin() { return getEnv().WEB_ORIGIN; },
  get databaseUrl() { return getEnv().DATABASE_URL; },
  get stellarNetwork() { return getEnv().STELLAR_NETWORK; },
  get stellarSecretKey() { return getEnv().STELLAR_SECRET_KEY; },
  get stellarRpcUrl() { return getEnv().STELLAR_RPC_URL; },
  get stellarHorizonUrl() { return getEnv().STELLAR_HORIZON_URL; },
  get x402FacilitatorUrl() { return getEnv().X402_FACILITATOR_URL; },
  get xlm402BaseUrl() { return getEnv().XLM402_BASE_URL; },
  get llmBaseUrl() { return getEnv().LLM_BASE_URL; },
  get llmApiKey() { return getEnv().LLM_API_KEY; },
  get llmModel() { return getEnv().LLM_MODEL; },
  get demoAccessPassword() { return getEnv().DEMO_ACCESS_PASSWORD; },
  get sessionSecret() { return getEnv().SESSION_SECRET; },
};
