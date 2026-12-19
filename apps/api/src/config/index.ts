/**
 * OrbitGuard API Configuration
 * 
 * All environment variables validated at startup.
 * Testnet-only enforcement built in.
 */

import { config as loadDotenv } from 'dotenv';
import { existsSync } from 'fs';
import { resolve } from 'path';
import { z } from 'zod';
import { STELLAR_TESTNET_NETWORK, validateStellarTestnetOnly } from '@orbitguard/shared';

// pnpm --filter runs scripts with apps/api as cwd, so load the workspace-root
// .env explicitly (falls back to cwd via dotenv when the root file is absent).
// (__filename is provided by the CJS runtime: tsx, tsc output, and vitest.)
const configDir = resolve(__filename, '..', '..');
const workspaceRoot = resolve(configDir, '..', '..', '..');
const rootEnvPath = resolve(workspaceRoot, '.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
} else {
  loadDotenv();
}

// Treat empty env strings (e.g. `LLM_BASE_URL=` in .env) as unset
const emptyToUndefined = (v: unknown) =>
  typeof v === 'string' && v.trim() === '' ? undefined : v;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  // One URL, or a comma-separated list of browser origins allowed by CORS.
  WEB_ORIGIN: z.preprocess(
    (value) => {
      if (typeof value !== 'string') return value;
      const origins = value.split(',').map((origin) => origin.trim()).filter(Boolean);
      return origins.length === 1 ? origins[0] : origins;
    },
    z.union([z.string().url(), z.array(z.string().url()).min(1)]).default('http://localhost:5173')
  ),
  // Local development/tests use PGlite; Vercel/serverless requires a Postgres
  // (Neon) connection string. A `pglite:` URL is a local file path, never a
  // serverless fallback.
  DATABASE_URL: z.string().default('pglite:./data/orbitguard.pglite'),

  // Stellar — TESTNET ONLY
  STELLAR_NETWORK: z.literal(STELLAR_TESTNET_NETWORK).default(STELLAR_TESTNET_NETWORK),
  STELLAR_SECRET_KEY: z.preprocess(emptyToUndefined, z.string().min(56).max(56).optional()),
  STELLAR_RPC_URL: z.string().url().default('https://soroban-testnet.stellar.org'),
  STELLAR_HORIZON_URL: z.string().url().default('https://horizon-testnet.stellar.org'),

  // x402 marketplace: Rail402 hosted Testnet facilitator + Bazaar discovery.
  // The facilitator origin is NOT a payment recipient; sellers are discovered
  // through the Bazaar and approved explicitly per mission.
  RAIL402_TESTNET_BASE_URL: z.string().url().default('https://testnet.rail402.dev'),
  RAIL402_NETWORK: z.literal(STELLAR_TESTNET_NETWORK).default(STELLAR_TESTNET_NETWORK),
  RAIL402_ASSET: z
    .string()
    .regex(/^C[A-Z0-9]{55}$/)
    .default('CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'),
  /** Documented public demo seller origin (used for UI hints and validation only). */
  RAIL402_DEMO_SELLER_ORIGIN: z.string().url().default('https://demo.rail402.dev'),

  // Optional LLM adapter
  LLM_BASE_URL: optionalString,
  LLM_API_KEY: optionalString,
  LLM_MODEL: optionalString,

  // Hosted demo protection
  DEMO_ACCESS_PASSWORD: optionalString,
  SESSION_SECRET: z.preprocess(emptyToUndefined, z.string().min(32).optional()),
});

type Env = z.infer<typeof EnvSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;

  // In test mode, provide defaults for optional secrets so tests can run without real values.
  // The .env.example placeholders are treated as unset so a fresh checkout
  // (cp .env.example .env) passes the suite without editing anything.
  const env = { ...process.env };
  const PLACEHOLDER_SECRET = 'REPLACE_WITH_DEDICATED_TESTNET_SECRET';
  const PLACEHOLDER_SESSION = 'REPLACE_WITH_RANDOM_LONG_SECRET';

  // Vercel sets NODE_ENV=production for deployments, but an empty project
  // variable can shadow it. Serverless deployments are never local development:
  // default them to production so secure cookies and structured logs are used.
  if ((env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME) && !env.NODE_ENV) {
    env.NODE_ENV = 'production';
  }

  // Treat the .env.example session placeholder as unset in ALL modes: it is
  // shorter than the validated minimum, and a fresh clone must never crash
  // startup. Test mode gets a dedicated test secret; development falls back to
  // the local-only secret in `config.sessionSecret` (sessions simply do not
  // persist across restarts, which is fine locally).
  if (!env.SESSION_SECRET || env.SESSION_SECRET === PLACEHOLDER_SESSION) {
    delete env.SESSION_SECRET;
    if (process.env.NODE_ENV === 'test') {
      env.SESSION_SECRET = 'test-session-secret-at-least-32-chars-long';
    }
  }

  if (process.env.NODE_ENV === 'test') {
    if (!env.STELLAR_SECRET_KEY || env.STELLAR_SECRET_KEY === PLACEHOLDER_SECRET) {
      env.STELLAR_SECRET_KEY = 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWH';
    }
  } else if (env.STELLAR_SECRET_KEY === PLACEHOLDER_SECRET) {
    // The placeholder is not a valid 56-char key: treat it as "not configured"
    // so a fresh clone (cp .env.example .env) can migrate and run the UI.
    // `pnpm rotate:testnet` creates the real funded testnet identity.
    delete env.STELLAR_SECRET_KEY;
    console.warn(
      '⚠️  STELLAR_SECRET_KEY is still the .env.example placeholder. Run `pnpm rotate:testnet` to create a funded testnet identity.'
    );
  }

  const parsed = EnvSchema.safeParse(env);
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
  get webOrigins(): string[] {
    const value = getEnv().WEB_ORIGIN;
    return Array.isArray(value) ? value : [value];
  },
  get webOrigin() { return this.webOrigins[0]!; },
  get databaseUrl() { return getEnv().DATABASE_URL; },
  get stellarNetwork() { return getEnv().STELLAR_NETWORK; },
  get stellarSecretKey() { return getEnv().STELLAR_SECRET_KEY || ''; },
  get stellarRpcUrl() { return getEnv().STELLAR_RPC_URL; },
  get stellarHorizonUrl() { return getEnv().STELLAR_HORIZON_URL; },
  get rail402BaseUrl() { return getEnv().RAIL402_TESTNET_BASE_URL; },
  get rail402Network() { return getEnv().RAIL402_NETWORK; },
  get rail402Asset() { return getEnv().RAIL402_ASSET; },
  get rail402DemoSellerOrigin() { return getEnv().RAIL402_DEMO_SELLER_ORIGIN; },
  get llmBaseUrl() { return getEnv().LLM_BASE_URL; },
  get llmApiKey() { return getEnv().LLM_API_KEY; },
  get llmModel() { return getEnv().LLM_MODEL; },
  get demoAccessPassword() { return getEnv().DEMO_ACCESS_PASSWORD; },
  get sessionSecret() {
    const secret = getEnv().SESSION_SECRET;
    if (secret && secret.length >= 32) return secret;
    // Dev fallback so a missing/short SESSION_SECRET never crashes startup.
    // Sessions will not persist across restarts, which is fine for local dev.
    return 'orbitguard-dev-session-secret-000000000000000000';
  },
};
