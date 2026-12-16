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
export const USDC_BASE_UNITS_PER_USDC = 10_000_000n;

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
  const paddedDecimal = decimal.padEnd(USDC_DECIMALS, '0').slice(0, USDC_DECIMALS);
  return BigInt(whole) * USDC_BASE_UNITS_PER_USDC + BigInt(paddedDecimal);
});

export const USDCAmountUnitsSchema = z.bigint().nonnegative();

export const StellarAddressSchema = z.string().regex(/^G[A-Z0-9]{55}$/);
export const StellarContractAddressSchema = z.string().regex(/^C[A-Z0-9]{55}$/);
export const StellarTxHashSchema = z.string().regex(/^[a-f0-9]{64}$/i);

export const UUIDSchema = z.string().uuid();

export const ISOTimestampSchema = z.string().datetime({ offset: true });

export const PositiveIntSchema = z.number().int().positive();

// ============================================================================
// Zod Schemas - Domain Objects
// ============================================================================

export const MissionStatusSchema = z.enum(MISSION_STATUSES);
export type MissionStatus = z.infer<typeof MissionStatusSchema>;

export const PaymentStatusSchema = z.enum(PAYMENT_STATUSES);
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

export const DenialReasonSchema = z.enum(DENIAL_REASONS);
export type DenialReason = z.infer<typeof DenialReasonSchema>;

export const AgentModeSchema = z.enum(AGENT_MODES);
export type AgentMode = z.infer<typeof AgentModeSchema>;

export const NewsCategorySchema = z.enum(NEWS_CATEGORIES);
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
  maxCalls: PositiveIntSchema,
});

export const MissionServicesSchema = z.array(MissionServiceSchema);

export const CreateMissionSchema = z.object({
  name: z.string().min(1).max(120).default('Technology Signal Brief'),
  goal: z.string().min(10).max(2000),
  category: NewsCategorySchema.default('tech'),
  totalBudgetUsdc: USDCAmountSchema.default(DEFAULT_MISSION_BUDGET_USDC),
  maxPerRequestUsdc: USDCAmountSchema.default(DEFAULT_PER_REQUEST_CAP_USDC),
  maxArticles: z.number().int().min(1).max(2).default(DEFAULT_MAX_ARTICLES),
  expiryMinutes: z.number().int().min(MIN_MISSION_EXPIRY_MINUTES).max(MAX_MISSION_EXPIRY_MINUTES).default(DEFAULT_MISSION_EXPIRY_MINUTES),
  enabledServices: z.array(ServiceKeySchema).default(['news', 'scrape']),
  requireDomainApproval: z.boolean().default(true),
  note: z.string().max(500).optional(),
});

export type CreateMissionInput = z.infer<typeof CreateMissionSchema>;

export const MissionPolicySchema = z.object({
  missionId: UUIDSchema,
  network: z.literal(STELLAR_TESTNET_NETWORK),
  assetContract: StellarContractAddressSchema,
  scheme: z.literal(X402_SCHEME_EXACT),
  providerOrigin: z.literal(XLM402_PROVIDER_ORIGIN),
  allowedRoutes: z.array(z.object({
    serviceKey: ServiceKeySchema,
    method: z.enum(['GET', 'POST']),
    route: z.string(),
  })),
  approvedPayToAddresses: z.array(StellarAddressSchema),
  totalBudgetUnits: USDCAmountUnitsSchema,
  maxPerRequestUnits: USDCAmountUnitsSchema,
  maxArticleExtractions: z.number().int().min(1).max(2),
  allowedNewsCategories: z.array(NewsCategorySchema),
  allowedArticleDomains: z.array(z.string()).optional(),
  requiresPerUrlApproval: z.boolean(),
  expiresAt: ISOTimestampSchema,
  maxSuccessfulRequests: z.number().int().positive(),
  status: MissionStatusSchema,
  policyVersion: z.number().int().positive(),
  approvedAt: ISOTimestampSchema.optional(),
});

export type MissionPolicy = z.infer<typeof MissionPolicySchema>;

export const MissionSchema = z.object({
  id: UUIDSchema,
  name: z.string(),
  goal: z.string(),
  category: NewsCategorySchema,
  status: MissionStatusSchema,
  totalBudgetUnits: USDCAmountUnitsSchema,
  maxPerRequestUnits: USDCAmountUnitsSchema,
  spentUnits: USDCAmountUnitsSchema.default(0n),
  reservedUnits: USDCAmountUnitsSchema.default(0n),
  maxArticles: z.number().int().min(1).max(2),
  expiresAt: ISOTimestampSchema,
  createdAt: ISOTimestampSchema,
  approvedAt: ISOTimestampSchema.optional(),
  startedAt: ISOTimestampSchema.optional(),
  completedAt: ISOTimestampSchema.optional(),
  policyVersion: z.number().int().positive(),
  reportId: UUIDSchema.nullable(),
});

export type Mission = z.infer<typeof MissionSchema>;

// ============================================================================
// Payment Schemas
// ============================================================================

export const PaymentAttemptSchema = z.object({
  id: UUIDSchema,
  missionId: UUIDSchema,
  requestId: z.string(),
  providerOrigin: z.string(),
  serviceKey: ServiceKeySchema,
  httpMethod: z.enum(['GET', 'POST']),
  route: z.string(),
  resourceUrl: z.string().optional(),
  amountUnits: USDCAmountUnitsSchema,
  assetContract: StellarContractAddressSchema,
  network: z.literal(STELLAR_TESTNET_NETWORK),
  scheme: z.literal(X402_SCHEME_EXACT),
  payToPublicAddress: StellarAddressSchema,
  status: PaymentStatusSchema,
  denialCode: DenialReasonSchema.nullable(),
  paymentResponseHeader: z.string().optional(),
  transactionHash: StellarTxHashSchema.nullable(),
  chainVerified: z.boolean().nullable(),
  chainLedger: z.number().int().positive().nullable(),
  providerResponseDigest: z.string().optional(),
  createdAt: ISOTimestampSchema,
  updatedAt: ISOTimestampSchema,
});

export type PaymentAttempt = z.infer<typeof PaymentAttemptSchema>;

export const PaymentChallengeSchema = z.object({
  scheme: z.literal(X402_SCHEME_EXACT),
  network: z.literal(STELLAR_TESTNET_NETWORK),
  asset: StellarContractAddressSchema,
  amount: z.string(), // raw amount string from challenge
  payTo: StellarAddressSchema,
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
  estimatedCostUnits: USDCAmountUnitsSchema.optional(),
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
  id: UUIDSchema,
  missionId: UUIDSchema,
  title: z.string(),
  summary: z.string(),
  bodyMarkdown: z.string(),
  sources: z.array(ReportSourceSchema),
  agentMode: AgentModeSchema,
  createdAt: ISOTimestampSchema,
});

export type Report = z.infer<typeof ReportSchema>;

// ============================================================================
// Event Schemas
// ============================================================================

export const RunEventSchema = z.object({
  id: UUIDSchema,
  missionId: UUIDSchema,
  runId: UUIDSchema.nullable(),
  paymentAttemptId: UUIDSchema.nullable(),
  eventType: z.string(),
  status: z.string(),
  message: z.string(),
  metadata: z.record(z.unknown()).optional(),
  createdAt: ISOTimestampSchema,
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

export function formatUSDC(units: bigint): string {
  const whole = units / USDC_BASE_UNITS_PER_USDC;
  const fractional = units % USDC_BASE_UNITS_PER_USDC;
  if (fractional === 0n) {
    return `${whole}.00`;
  }
  const fracStr = fractional.toString().padStart(USDC_DECIMALS, '0').replace(/0+$/, '');
  return `${whole}.${fracStr}`;
}

export function parseUSDC(input: string): bigint {
  const result = USDCAmountSchema.safeParse(input);
  if (!result.success) {
    throw new Error(`Invalid USDC amount: ${input}`);
  }
  return result.data;
}

export function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function isTestnetNetwork(network: string): boolean {
  return network === STELLAR_TESTNET_NETWORK;
}

export function validateStellarTestnetOnly(network: string): void {
  if (!isTestnetNetwork(network)) {
    throw new Error(`Mainnet not supported. Only ${STELLAR_TESTNET_NETWORK} is allowed.`);
  }
}

// ============================================================================
// Type Exports for Consumers
// ============================================================================

export type {
  USDCAmountUnitsSchema,
  StellarAddressSchema,
  StellarContractAddressSchema,
  StellarTxHashSchema,
  UUIDSchema,
  ISOTimestampSchema,
};

export * from './types';
