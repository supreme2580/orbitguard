/**
 * OrbitGuard Shared Types
 * 
 * Single source of truth for all domain types, Zod schemas, and constants.
 * Used by both API backend and Web frontend.
 */

import { z } from 'zod';

// ============================================================================
// Constants
// ============================================================================

export const STELLAR_TESTNET_NETWORK = 'stellar:testnet' as const;
export const X402_SCHEME_EXACT = 'exact' as const;
export const XLM402_PROVIDER_ORIGIN = 'https://xlm402.com' as const;
export const USDC_DECIMALS = 7;
// USDC base units are stored/returned as JS numbers by Drizzle/better-sqlite3
// (Drizzle 0.33 has no bigint mode for SQLite integers). Values here are small
// (≤ ~10^10), far below Number.MAX_SAFE_INTEGER, so number is exact and safe.
export const USDC_BASE_UNITS_PER_USDC = 10_000_000;

export const MISSION_STATUSES = [
  'DRAFT',
  'AWAITING_APPROVAL',
  'APPROVED',
  'RUNNING',
  'COMPLETED',
  'PAUSED',
  'EXPIRED',
  'FAILED',
] as const;

export const PAYMENT_STATUSES = [
  'QUOTED',
  'RESERVED',
  'SIGNING',
  'SETTLING',
  'SETTLED',
  'FAILED',
  'UNCERTAIN',
  'DENIED',
] as const;

export const DENIAL_REASONS = [
  'MISSION_NOT_APPROVED',
  'MISSION_PAUSED',
  'MISSION_EXPIRED',
  'MISSION_BUDGET_EXHAUSTED',
  'REQUEST_LIMIT_REACHED',
  'PER_REQUEST_LIMIT_EXCEEDED',
  'SERVICE_NOT_ALLOWLISTED',
  'NETWORK_NOT_ALLOWED',
  'ASSET_NOT_ALLOWED',
  'SCHEME_NOT_ALLOWED',
  'RECIPIENT_NOT_APPROVED',
  'ARTICLE_DOMAIN_NOT_APPROVED',
  'UNSAFE_URL',
  'INVALID_PAYMENT_CHALLENGE',
  'PAYMENT_STATUS_UNCERTAIN',
  'POLICY_STORE_UNAVAILABLE',
] as const;

export const AGENT_MODES = ['extractive', 'ai_assisted'] as const;

export const NEWS_CATEGORIES = [
  'tech', 'ai', 'global', 'economics', 'blockchain',
  'politics', 'sports', 'business', 'science', 'entertainment',
  'gaming', 'security', 'health'
] as const;

export const DEFAULT_MISSION_BUDGET_USDC = '0.07';
export const DEFAULT_PER_REQUEST_CAP_USDC = '0.03';
export const MAX_MISSION_BUDGET_USDC = '1.00';
export const DEFAULT_MAX_ARTICLES = 2;
export const DEFAULT_MISSION_EXPIRY_MINUTES = 30;
export const MAX_MISSION_EXPIRY_MINUTES = 120;
export const MIN_MISSION_EXPIRY_MINUTES = 5;

// ============================================================================
// Zod Schemas - Primitives
// ============================================================================

export const USDCAmountSchema = z.string().regex(/^\d+(\.\d{1,7})?$/).transform((val) => {
  const [whole, decimal = ''] = val.split('.');
  const paddedDecimal = decimal.padEnd(7, '0').slice(0, 7);
  return Number(whole) * USDC_BASE_UNITS_PER_USDC + Number(paddedDecimal);
});

export const USDCAmountUnitsSchema = z.number().int().nonnegative();

// Convert a USDC decimal string ("0.07") to integer base units (700000)
export const usdcStringToUnits = (val: string): number => {
  const [whole, decimal = ''] = val.split('.');
  const paddedDecimal = decimal.padEnd(7, '0').slice(0, 7);
  return Number(whole) * USDC_BASE_UNITS_PER_USDC + Number(paddedDecimal);
};

// USDC amount input: string with optional default, always transformed to base units
const usdcAmountField = (defaultValue: string) =>
  z.preprocess(
    (v) => (v === undefined || v === null || v === '' ? defaultValue : v),
    z.string().regex(/^\d+(\.\d{1,7})?$/).transform(usdcStringToUnits)
  );

export const StellarAddressSchema = z.string().regex(/^G[A-Z0-9]{55}$/);
export const StellarContractAddressSchema = z.string().regex(/^C[A-Z0-9]{55}$/);
export const StellarTxHashSchema = z.string().regex(/^[a-f0-9]{64}$/i);

export const UUIDSchema = z.string().uuid();

export const ISOTimestampSchema = z.string().datetime({ offset: true });

export const PositiveIntSchema = z.number().int().positive();

// ============================================================================
// Zod Schemas - Domain Objects
// ============================================================================

export const MissionStatusSchema = z.enum(['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'RUNNING', 'COMPLETED', 'PAUSED', 'EXPIRED', 'FAILED']);
export type MissionStatus = z.infer<typeof MissionStatusSchema>;

export const PaymentStatusSchema = z.enum(['QUOTED', 'RESERVED', 'SIGNING', 'SETTLING', 'SETTLED', 'FAILED', 'UNCERTAIN', 'DENIED']);
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

export const DenialReasonSchema = z.enum([
  'MISSION_NOT_APPROVED',
  'MISSION_PAUSED',
  'MISSION_EXPIRED',
  'MISSION_BUDGET_EXHAUSTED',
  'REQUEST_LIMIT_REACHED',
  'PER_REQUEST_LIMIT_EXCEEDED',
  'SERVICE_NOT_ALLOWLISTED',
  'NETWORK_NOT_ALLOWED',
  'ASSET_NOT_ALLOWED',
  'SCHEME_NOT_ALLOWED',
  'RECIPIENT_NOT_APPROVED',
  'ARTICLE_DOMAIN_NOT_APPROVED',
  'UNSAFE_URL',
  'INVALID_PAYMENT_CHALLENGE',
  'PAYMENT_STATUS_UNCERTAIN',
  'POLICY_STORE_UNAVAILABLE',
]);
export type DenialReason = z.infer<typeof DenialReasonSchema>;

export const AgentModeSchema = z.enum(['extractive', 'ai_assisted']);
export type AgentMode = z.infer<typeof AgentModeSchema>;

export const NewsCategorySchema = z.enum(['tech', 'ai', 'global', 'economics', 'blockchain', 'politics', 'sports', 'business', 'science', 'entertainment', 'gaming', 'security', 'health']);
export type NewsCategory = z.infer<typeof NewsCategorySchema>;

export const ServiceKeySchema = z.enum(['news', 'scrape']);
export type ServiceKey = z.infer<typeof ServiceKeySchema>;

// ============================================================================
// Mission Schemas
// ============================================================================

export const MissionServiceSchema = z.object({
  serviceKey: ServiceKeySchema,
  httpMethod: z.enum(['GET', 'POST']),
  routeTemplate: z.string(),
  enabled: z.boolean(),
  maxCalls: z.number().int().positive(),
});

export const MissionServicesSchema = z.array(MissionServiceSchema);

export const CreateMissionSchema = z.object({
  name: z.string().min(1).max(120).default('Technology Signal Brief'),
  goal: z.string().min(10).max(2000),
  category: NewsCategorySchema.default('tech'),
  totalBudgetUsdc: usdcAmountField('0.07'),
  maxPerRequestUsdc: usdcAmountField('0.03'),
  maxArticles: z.number().int().min(1).max(2).default(2),
  expiryMinutes: z.number().int().min(5).max(120).default(30),
  enabledServices: z.array(z.enum(['news', 'scrape'])).default(['news', 'scrape']),
  requireDomainApproval: z.boolean().default(true),
  note: z.string().max(500).optional(),
});

export type CreateMissionInput = z.infer<typeof CreateMissionSchema>;

export const MissionPolicySchema = z.object({
  missionId: z.string().uuid(),
  network: z.literal('stellar:testnet'),
  assetContract: z.string().regex(/^C[A-Z0-9]{55}$/),
  scheme: z.literal('exact'),
  providerOrigin: z.literal('https://xlm402.com'),
  allowedRoutes: z.array(z.object({
    serviceKey: ServiceKeySchema,
    method: z.enum(['GET', 'POST']),
    route: z.string(),
  })),
  approvedPayToAddresses: z.array(z.string().regex(/^G[A-Z0-9]{55}$/)),
  totalBudgetUnits: z.number().int().nonnegative(),
  maxPerRequestUnits: z.number().int().nonnegative(),
  maxArticleExtractions: z.number().int().min(1).max(2),
  allowedNewsCategories: z.array(z.enum(['tech', 'ai', 'global', 'economics', 'blockchain', 'politics', 'sports', 'business', 'science', 'entertainment', 'gaming', 'security', 'health'])),
  allowedArticleDomains: z.array(z.string()).optional(),
  requiresPerUrlApproval: z.boolean(),
  expiresAt: z.string().datetime({ offset: true }),
  maxSuccessfulRequests: z.number().int().positive(),
  status: z.enum(['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'RUNNING', 'COMPLETED', 'PAUSED', 'EXPIRED', 'FAILED']),
  policyVersion: z.number().int().positive(),
  approvedAt: z.string().datetime({ offset: true }).optional(),
});

export type MissionPolicy = z.infer<typeof MissionPolicySchema>;

export const MissionSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  goal: z.string(),
  category: z.enum(['tech', 'ai', 'global', 'economics', 'blockchain', 'politics', 'sports', 'business', 'science', 'entertainment', 'gaming', 'security', 'health']),
  status: z.enum(['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'RUNNING', 'COMPLETED', 'PAUSED', 'EXPIRED', 'FAILED']),
  totalBudgetUnits: z.number().int().nonnegative(),
  maxPerRequestUnits: z.number().int().nonnegative(),
  spentUnits: z.number().int().nonnegative().default(0),
  reservedUnits: z.number().int().nonnegative().default(0),
  maxArticles: z.number().int().min(1).max(2),
  expiresAt: z.string().datetime({ offset: true }),
  createdAt: z.string().datetime({ offset: true }),
  approvedAt: z.string().datetime({ offset: true }).optional(),
  startedAt: z.string().datetime({ offset: true }).optional(),
  completedAt: z.string().datetime({ offset: true }).optional(),
  policyVersion: z.number().int().positive(),
  reportId: z.string().uuid().nullable(),
});

export type Mission = z.infer<typeof MissionSchema>;

// ============================================================================
// Payment Schemas
// ============================================================================

export const PaymentAttemptSchema = z.object({
  id: z.string().uuid(),
  missionId: z.string().uuid(),
  requestId: z.string(),
  providerOrigin: z.string(),
  serviceKey: z.enum(['news', 'scrape']),
  httpMethod: z.enum(['GET', 'POST']),
  route: z.string(),
  resourceUrl: z.string().optional(),
  amountUnits: z.number().int().nonnegative(),
  assetContract: z.string().regex(/^C[A-Z0-9]{55}$/),
  network: z.literal('stellar:testnet'),
  scheme: z.literal('exact'),
  payToPublicAddress: z.string().regex(/^G[A-Z0-9]{55}$/),
  status: z.enum(['QUOTED', 'RESERVED', 'SIGNING', 'SETTLING', 'SETTLED', 'FAILED', 'UNCERTAIN', 'DENIED']),
  denialCode: z.enum([
    'MISSION_NOT_APPROVED',
    'MISSION_PAUSED',
    'MISSION_EXPIRED',
    'MISSION_BUDGET_EXHAUSTED',
    'REQUEST_LIMIT_REACHED',
    'PER_REQUEST_LIMIT_EXCEEDED',
    'SERVICE_NOT_ALLOWLISTED',
    'NETWORK_NOT_ALLOWED',
    'ASSET_NOT_ALLOWED',
    'SCHEME_NOT_ALLOWED',
    'RECIPIENT_NOT_APPROVED',
    'ARTICLE_DOMAIN_NOT_APPROVED',
    'UNSAFE_URL',
    'INVALID_PAYMENT_CHALLENGE',
    'PAYMENT_STATUS_UNCERTAIN',
    'POLICY_STORE_UNAVAILABLE',
  ]).nullable(),
  paymentResponseHeader: z.string().optional(),
  transactionHash: z.string().regex(/^[a-f0-9]{64}$/i).nullable(),
  chainVerified: z.boolean().nullable(),
  chainLedger: z.number().int().positive().nullable(),
  providerResponseDigest: z.string().optional(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});

export type PaymentAttempt = z.infer<typeof PaymentAttemptSchema>;

export const PaymentChallengeSchema = z.object({
  scheme: z.literal('exact'),
  network: z.literal('stellar:testnet'),
  asset: z.string().regex(/^C[A-Z0-9]{55}$/),
  amount: z.string(),
  payTo: z.string().regex(/^G[A-Z0-9]{55}$/),
  resource: z.string(),
  description: z.string().optional(),
  mimeType: z.string().optional(),
  maxAmount: z.string().optional(),
  outputSchema: z.unknown().optional(),
});

export type PaymentChallenge = z.infer<typeof PaymentChallengeSchema>;

// ============================================================================
// Agent Schemas
// ============================================================================

export const ArticleCandidateSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  sourceDomain: z.string(),
  publishedAt: z.string().optional(),
  excerpt: z.string().optional(),
  selectionReason: z.string(),
  estimatedCostUnits: z.number().int().nonnegative().optional(),
});

export type ArticleCandidate = z.infer<typeof ArticleCandidateSchema>;

export const NewsHeadlineSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  source: z.string(),
  publishedAt: z.string().optional(),
  excerpt: z.string().optional(),
});

export type NewsHeadline = z.infer<typeof NewsHeadlineSchema>;

export const ScrapedArticleSchema = z.object({
  url: z.string().url(),
  title: z.string(),
  content: z.string(),
  metadata: z.record(z.unknown()).optional(),
  links: z.array(z.string().url()).optional(),
  jsonLd: z.unknown().optional(),
});

export type ScrapedArticle = z.infer<typeof ScrapedArticleSchema>;

// ============================================================================
// Report Schemas
// ============================================================================

export const ReportSourceSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string().url(),
  sourceDomain: z.string(),
  citationIds: z.array(z.string()),
});

export type ReportSource = z.infer<typeof ReportSourceSchema>;

export const ReportSchema = z.object({
  id: z.string().uuid(),
  missionId: z.string().uuid(),
  title: z.string(),
  summary: z.string(),
  bodyMarkdown: z.string(),
  sources: z.array(ReportSourceSchema),
  agentMode: z.enum(['extractive', 'ai_assisted']),
  createdAt: z.string().datetime({ offset: true }),
});

export type Report = z.infer<typeof ReportSchema>;

// ============================================================================
// Event Schemas
// ============================================================================

export const RunEventSchema = z.object({
  id: z.string().uuid(),
  missionId: z.string().uuid(),
  runId: z.string().uuid().nullable(),
  paymentAttemptId: z.string().uuid().nullable(),
  eventType: z.string(),
  status: z.string(),
  message: z.string(),
  metadata: z.record(z.unknown()).optional(),
  createdAt: z.string().datetime({ offset: true }),
});

export type RunEvent = z.infer<typeof RunEventSchema>;

// ============================================================================
// API Response Schemas
// ============================================================================

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    recoverable: z.boolean(),
    details: z.record(z.unknown()).optional(),
  }),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;

export const PaginatedResponseSchema = <T extends z.ZodTypeAny>(itemSchema: T) =>
  z.object({
    items: z.array(itemSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    totalPages: z.number().int().nonnegative(),
  });

// ============================================================================
// Utility Functions
// ============================================================================

export function formatUSDC(units: number): string {
  const whole = Math.floor(units / USDC_BASE_UNITS_PER_USDC);
  const fractional = units % USDC_BASE_UNITS_PER_USDC;
  if (fractional === 0) {
    return `${whole}.00`;
  }
  const fracStr = fractional.toString().padStart(7, '0').replace(/0+$/, '');
  return `${whole}.${fracStr}`;
}

export function parseUSDC(input: string): number {
  const [whole, decimal = ''] = input.split('.');
  const paddedDecimal = decimal.padEnd(7, '0').slice(0, 7);
  return Number(whole) * USDC_BASE_UNITS_PER_USDC + Number(paddedDecimal);
}

// ============================================================================
// Atomic (base-unit) USDC helpers — used for x402 payment amounts
// ============================================================================
//
// The x402 v2 Stellar `amount` field is an ATOMIC integer string (USDC has 7
// decimals, so 1 USDC = "10000000"). It is NOT a human-readable decimal and
// must never be passed through parseUSDC(). These helpers parse/format atomic
// units strictly with BigInt and reject anything malformed, negative, or
// non-integer. No silent rounding or truncation.

const ATOMIC_USDC_REGEX = /^\d+$/;

/**
 * Parse an x402 atomic USDC amount (integer string, base units) into a BigInt.
 * Throws on empty, negative, decimal, whitespace, exponent, or non-digit input.
 */
export function parseAtomicUSDC(amount: string): bigint {
  if (typeof amount !== 'string') {
    throw new Error(`Atomic USDC amount must be a string, got ${typeof amount}`);
  }
  const trimmed = amount.trim();
  if (!ATOMIC_USDC_REGEX.test(trimmed)) {
    throw new Error(`Invalid atomic USDC amount (expected non-negative integer string): "${amount}"`);
  }
  const value = BigInt(trimmed);
  if (value < 0n) {
    throw new Error(`Atomic USDC amount must be non-negative: "${amount}"`);
  }
  return value;
}

/**
 * Format atomic USDC base units as a human-readable decimal string (7 decimals).
 */
export function formatAtomicUSDC(units: bigint): string {
  if (units < 0n) {
    throw new Error(`Cannot format negative atomic USDC: ${units}`);
  }
  const divisor = BigInt(USDC_BASE_UNITS_PER_USDC);
  const whole = units / divisor;
  const fractional = units % divisor;
  if (fractional === 0n) {
    return `${whole}.00`;
  }
  const fracStr = fractional.toString().padStart(USDC_DECIMALS, '0').replace(/0+$/, '');
  return `${whole}.${fracStr}`;
}

/**
 * Convert a mission budget stored as a JS number (atomic units) to BigInt for
 * exact comparison against x402 atomic amounts. Safe because mission budgets
 * are far below Number.MAX_SAFE_INTEGER.
 */
export function toAtomicBigInt(units: number): bigint {
  if (!Number.isInteger(units) || units < 0) {
    throw new Error(`Mission budget units must be a non-negative integer, got ${units}`);
  }
  return BigInt(units);
}

export function isTestnetNetwork(network: string): boolean {
  return network === 'stellar:testnet';
}

export function validateStellarTestnetOnly(network: string): void {
  if (network !== 'stellar:testnet') {
    throw new Error(`Mainnet not supported. Only stellar:testnet is allowed.`);
  }
}

// ============================================================================
// Validation Functions
// ============================================================================

export function validateBudgetInputs(data: {
  totalBudgetUsdc: string | number;
  maxPerRequestUsdc: string | number;
}): { valid: boolean; errors: string[] } {
  const validationErrors: string[] = [];
  
  const toUnits = (v: string | number): number =>
    typeof v === 'number' ? v : parseUSDC(v);
  const totalUnits = toUnits(data.totalBudgetUsdc);
  const maxUnits = toUnits(data.maxPerRequestUsdc);
  
  if (totalUnits <= 0) validationErrors.push('Total budget must be positive');
  if (maxUnits <= 0) validationErrors.push('Per-request cap must be positive');
  if (maxUnits > totalUnits) validationErrors.push('Per-request cap cannot exceed total budget');
  if (totalUnits > parseUSDC('1.00')) validationErrors.push('Total budget cannot exceed 1.00 USDC for MVP');
  
  return { valid: validationErrors.length === 0, errors: validationErrors };
}

export function validateMissionExpiry(minutes: number): { valid: boolean; error?: string } {
  if (minutes < 5) return { valid: false, error: 'Minimum expiry is 5 minutes' };
  if (minutes > 120) return { valid: false, error: 'Maximum expiry is 120 minutes' };
  return { valid: true };
}

export function validateMaxArticles(count: number): { valid: boolean; error?: string } {
  if (count < 1) return { valid: false, error: 'At least 1 article required' };
  if (count > 2) return { valid: false, error: 'Maximum 2 articles for MVP' };
  return { valid: true };
}


