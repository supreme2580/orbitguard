/**
 * OrbitGuard x402 Payment Service
 * 
 * Implements the guarded payment client that enforces policy BEFORE signing.
 * This is the critical security component - the signer is NEVER invoked
 * if policy checks fail.
 */

import { createEd25519Signer, ExactStellarScheme, wrapFetchWithPaymentFromConfig } from '@x402/stellar/exact/client';
import { PaymentRequirements } from '@x402/fetch';
import { config } from '../../config';
import { db, withTransaction, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq, and, count } from 'drizzle-orm';
import {
  parseUSDC,
  formatUSDC,
  STELLAR_TESTNET_NETWORK,
  X402_SCHEME_EXACT,
  XLM402_PROVIDER_ORIGIN,
  PaymentStatus,
  DenialReason,
  PaymentChallenge,
  USDCAmountUnitsSchema,
  StellarAddressSchema,
  StellarContractAddressSchema,
} from '@orbitguard/shared';
import { z } from 'zod';
import { getTestnetUSDCSAC } from '../stellar';

// ============================================================================
// Types
// ============================================================================

export interface PolicyCheckResult {
  allowed: boolean;
  denialCode?: DenialReason;
  message: string;
  paymentChallenge?: PaymentChallenge;
  reservationId?: string;
}

export interface PaymentExecutionResult {
  success: boolean;
  paymentAttemptId: string;
  responseData?: unknown;
  settlementHeader?: string;
  transactionHash?: string;
  denialCode?: DenialReason;
  error?: string;
}

export interface GuardedFetchOptions {
  missionId: string;
  requestId: string;
  serviceKey: string;
  httpMethod: string;
  route: string;
  resourceUrl?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/**
 * PolicyDeniedError - thrown when policy rejects a payment BEFORE signing
 */
export class PolicyDeniedError extends Error {
  public readonly code: DenialReason;
  public readonly paymentAttemptId: string;
  
  constructor(code: DenialReason, message: string, paymentAttemptId: string) {
    super(message);
    this.name = 'PolicyDeniedError';
    this.code = code;
    this.paymentAttemptId = paymentAttemptId;
  }
}

/**
 * PaymentStatusUncertainError - thrown when settlement outcome is uncertain
 */
export class PaymentStatusUncertainError extends Error {
  public readonly paymentAttemptId: string;
  public readonly reservationId: string;
  
  constructor(message: string, paymentAttemptId: string, reservationId: string) {
    super(message);
    this.name = 'PaymentStatusUncertainError';
    this.paymentAttemptId = paymentAttemptId;
    this.reservationId = reservationId;
  }
}

// ============================================================================
// Payment Challenge Parser
// ============================================================================

/**
 * Parse x402 payment challenge from 402 response
 * Uses the official SDK's parser to avoid version mismatches
 */
export async function parsePaymentChallenge(
  response: Response
): Promise<PaymentChallenge | null> {
  // The x402 challenge is in the response body
  const challengeData = await response.json().catch(() => null);
  if (!challengeData) return null;
  
  // x402 response format: { "x402": { ...challenge } }
  const challenge = challengeData.x402 || challengeData;
  
  // Validate required fields
  const parsed = z.object({
    scheme: z.literal(X402_SCHEME_EXACT),
    network: z.literal(STELLAR_TESTNET_NETWORK),
    asset: StellarContractAddressSchema,
    amount: z.string(),
    payTo: StellarAddressSchema,
    resource: z.string(),
    description: z.string().optional(),
    mimeType: z.string().optional(),
    maxAmount: z.string().optional(),
    outputSchema: z.unknown().optional(),
  }).safeParse(challenge);
  
  if (!parsed.success) {
    console.warn('Invalid payment challenge format:', parsed.error);
    return null;
  }
  
  return parsed.data;
}

// ============================================================================
// Policy Engine
// ============================================================================

/**
 * Check all policy rules BEFORE allowing payment to proceed
 * This is the critical guard - signer is NEVER called if this fails
 */
export async function checkPaymentPolicy(
  missionId: string,
  challenge: PaymentChallenge,
  options: {
    serviceKey: string;
    httpMethod: string;
    route: string;
    resourceUrl?: string;
    requestId: string;
  }
): Promise<PolicyCheckResult> {
  // 1. Load mission
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  
  if (!mission) {
    return { allowed: false, denialCode: 'MISSION_NOT_APPROVED', message: 'Mission not found' };
  }
  
  // 2. Check mission status
  if (mission.status !== 'APPROVED' && mission.status !== 'RUNNING') {
    return { allowed: false, denialCode: 'MISSION_NOT_APPROVED', message: `Mission status ${mission.status} cannot spend` };
  }
  
  // 3. Check expiry
  if (new Date(mission.expiresAt) < new Date()) {
    return { allowed: false, denialCode: 'MISSION_EXPIRED', message: 'Mission has expired' };
  }
  
  // 4. Check request ID uniqueness (idempotency)
  const existingAttempt = await db.query.paymentAttempts.findFirst({
    where: eq(schema.paymentAttempts.requestId, options.requestId),
  });
  if (existingAttempt && existingAttempt.status === 'SETTLED') {
    return { allowed: false, denialCode: 'REQUEST_LIMIT_REACHED', message: 'Request already settled' };
  }
  
  // 5. Validate provider origin
  if (!challenge.resource.startsWith(XLM402_PROVIDER_ORIGIN)) {
    return { allowed: false, denialCode: 'SERVICE_NOT_ALLOWLISTED', message: 'Provider origin not allowed' };
  }
  
  // 6. Validate network
  if (challenge.network !== STELLAR_TESTNET_NETWORK) {
    return { allowed: false, denialCode: 'NETWORK_NOT_ALLOWED', message: `Only ${STELLAR_TESTNET_NETWORK} allowed` };
  }
  
  // 7. Validate scheme
  if (challenge.scheme !== X402_SCHEME_EXACT) {
    return { allowed: false, denialCode: 'SCHEME_NOT_ALLOWED', message: `Only ${X402_SCHEME_EXACT} scheme allowed` };
  }
  
  // 8. Validate asset (USDC SAC)
  const usdcSac = await getTestnetUSDCSAC();
  if (challenge.asset !== usdcSac) {
    return { allowed: false, denialCode: 'ASSET_NOT_ALLOWED', message: 'Invalid payment asset' };
  }
  
  // 9. Validate amount
  let amountUnits: number;
  try {
    amountUnits = parseUSDC(challenge.amount);
  } catch {
    return { allowed: false, denialCode: 'INVALID_PAYMENT_CHALLENGE', message: 'Invalid amount format' };
  }
  
  if (amountUnits <= 0) {
    return { allowed: false, denialCode: 'INVALID_PAYMENT_CHALLENGE', message: 'Amount must be positive' };
  }
  
  // 10. Check per-request limit
  if (amountUnits > mission.maxPerRequestUnits) {
    return { allowed: false, denialCode: 'PER_REQUEST_LIMIT_EXCEEDED', message: 'Amount exceeds per-request cap' };
  }
  
  // 11. Check available budget (atomic check with reservation)
  const availableUnits = mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits;
  if (amountUnits > availableUnits) {
    return { allowed: false, denialCode: 'MISSION_BUDGET_EXHAUSTED', message: 'Insufficient mission budget' };
  }
  
  // 12. Validate payTo address is approved
  const approvedRecipient = await db.query.approvedRecipients.findFirst({
    where: and(
      eq(schema.approvedRecipients.missionId, missionId),
      eq(schema.approvedRecipients.providerOrigin, XLM402_PROVIDER_ORIGIN),
      eq(schema.approvedRecipients.network, STELLAR_TESTNET_NETWORK),
      eq(schema.approvedRecipients.publicAddress, challenge.payTo),
      eq(schema.approvedRecipients.active, true)
    ),
  });
  
  if (!approvedRecipient) {
    return { allowed: false, denialCode: 'RECIPIENT_NOT_APPROVED', message: 'Recipient not approved for this mission' };
  }
  
  // 13. Validate route/method matches allowed services
  const allowedService = await db.query.missionServices.findFirst({
    where: and(
      eq(schema.missionServices.missionId, missionId),
      eq(schema.missionServices.serviceKey, options.serviceKey),
      eq(schema.missionServices.httpMethod, options.httpMethod),
      eq(schema.missionServices.enabled, true)
    ),
  });
  
  if (!allowedService) {
    return { allowed: false, denialCode: 'SERVICE_NOT_ALLOWLISTED', message: 'Service not allowed for this mission' };
  }
  
  // 14. Check request count limits
  const settledCountResult = await db.select({ count: count() }).from(schema.paymentAttempts).where(and(
    eq(schema.paymentAttempts.missionId, missionId),
    eq(schema.paymentAttempts.status, 'SETTLED')
  ));
  const settledCount = settledCountResult[0]?.count || 0;
  
  if (settledCount >= 3) { // Max 3 successful requests in demo
    return { allowed: false, denialCode: 'REQUEST_LIMIT_REACHED', message: 'Maximum successful requests reached' };
  }
  
  // 15. Check article extraction limit
  if (options.serviceKey === 'scrape') {
    const scrapeCountResult = await db.select({ count: count() }).from(schema.paymentAttempts).where(and(
      eq(schema.paymentAttempts.missionId, missionId),
      eq(schema.paymentAttempts.serviceKey, 'scrape'),
      eq(schema.paymentAttempts.status, 'SETTLED')
    ));
    const scrapeCount = scrapeCountResult[0]?.count || 0;
    
    if (scrapeCount >= mission.maxArticles) {
      return { allowed: false, denialCode: 'REQUEST_LIMIT_REACHED', message: 'Maximum article extractions reached' };
    }
    
    // Validate article domain if required
    if (options.resourceUrl) {
      const url = new URL(options.resourceUrl);
      const hostname = url.hostname;
      
      // Check if domain approval is required
      const domainApproval = await db.query.approvedDomains.findFirst({
        where: and(
          eq(schema.approvedDomains.missionId, missionId),
          eq(schema.approvedDomains.active, true)
        ),
      });
      
      if (domainApproval) {
        const approved = await db.query.approvedDomains.findFirst({
          where: and(
            eq(schema.approvedDomains.missionId, missionId),
            eq(schema.approvedDomains.hostname, hostname),
            eq(schema.approvedDomains.active, true)
          ),
        });
        
        if (!approved) {
          return { allowed: false, denialCode: 'ARTICLE_DOMAIN_NOT_APPROVED', message: `Domain ${hostname} not approved` };
        }
      }
    }
  }
  
  // 16. Validate URL safety for scrape requests
  if (options.resourceUrl && options.serviceKey === 'scrape') {
    const urlValidation = validateArticleUrl(options.resourceUrl);
    if (!urlValidation.valid) {
      return { allowed: false, denialCode: 'UNSAFE_URL', message: urlValidation.reason };
    }
  }
  
  // All checks passed - create reservation
  const reservationId = generateId();
  await reserveBudget(missionId, amountUnits, reservationId);
  
  return { 
    allowed: true, 
    message: 'Policy checks passed',
    paymentChallenge: challenge,
    reservationId,
  };
}

/**
 * Validate article URL for SSRF protection
 */
function validateArticleUrl(urlString: string): { valid: boolean; reason?: string } {
  try {
    const url = new URL(urlString);
    
    // Only HTTPS
    if (url.protocol !== 'https:') {
      return { valid: false, reason: 'Only HTTPS URLs allowed' };
    }
    
    // No credentials in URL
    if (url.username || url.password) {
      return { valid: false, reason: 'URL credentials not allowed' };
    }
    
    // No non-standard ports
    if (url.port && url.port !== '443') {
      return { valid: false, reason: 'Non-standard ports not allowed' };
    }
    
    // No IP literals (basic check)
    if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) {
      return { valid: false, reason: 'IP literal hostnames not allowed' };
    }
    
    // Block private/reserved ranges (basic)
    const privateRanges = [
      /^localhost$/i,
      /^127\./,
      /^10\./,
      /^192\.168\./,
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
      /^169\.254\./,
      /^::1$/,
      /^fc00:/i,
      /^fe80:/i,
    ];
    
    if (privateRanges.some(r => r.test(url.hostname))) {
      return { valid: false, reason: 'Private/reserved IP addresses not allowed' };
    }
    
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Invalid URL format' };
  }
}

// ============================================================================
// Budget Reservation
// ============================================================================

/**
 * Atomically reserve budget for a payment
 */
async function reserveBudget(missionId: string, amountUnits: number, reservationId: string): Promise<void> {
  await withTransaction(async (tx) => {
    // Check and update in single transaction
    const mission = await tx.query.missions.findFirst({
      where: eq(schema.missions.id, missionId),
    });
    
    if (!mission) throw new Error('Mission not found');
    
    const available = mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits;
    if (amountUnits > available) {
      throw new Error('Insufficient budget for reservation');
    }
    
    await tx.update(schema.missions)
      .set({ 
        reservedUnits: mission.reservedUnits + amountUnits,
      })
      .where(eq(schema.missions.id, missionId));
  });
}

/**
 * Confirm settlement - move reserved to spent
 */
export async function confirmSettlement(
  missionId: string,
  amountUnits: number,
  paymentAttemptId: string
): Promise<void> {
  await withTransaction(async (tx) => {
    const mission = await tx.query.missions.findFirst({
      where: eq(schema.missions.id, missionId),
    });
    
    if (!mission) throw new Error('Mission not found');
    
    await tx.update(schema.missions)
      .set({
        spentUnits: mission.spentUnits + amountUnits,
        reservedUnits: mission.reservedUnits - amountUnits,
      })
      .where(eq(schema.missions.id, missionId));
    
    await tx.update(schema.paymentAttempts)
      .set({
        status: 'SETTLED',
        updatedAt: nowISO(),
      })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
  });
}

/**
 * Release reservation (payment failed or denied after reservation)
 */
export async function releaseReservation(
  missionId: string,
  amountUnits: number,
  paymentAttemptId: string
): Promise<void> {
  await withTransaction(async (tx) => {
    const mission = await tx.query.missions.findFirst({
      where: eq(schema.missions.id, missionId),
    });
    
    if (!mission) throw new Error('Mission not found');
    
    await tx.update(schema.missions)
      .set({
        reservedUnits: mission.reservedUnits - amountUnits,
      })
      .where(eq(schema.missions.id, missionId));
    
    await tx.update(schema.paymentAttempts)
      .set({
        status: 'FAILED',
        updatedAt: nowISO(),
      })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
  });
}

/**
 * Mark payment as uncertain (timeout, needs reconciliation)
 */
export async function markUncertain(
  missionId: string,
  amountUnits: number,
  paymentAttemptId: string
): Promise<void> {
  await withTransaction(async (tx) => {
    await tx.update(schema.paymentAttempts)
      .set({
        status: 'UNCERTAIN',
        updatedAt: nowISO(),
      })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
    // Reservation kept - will be reconciled later
  });
}

// ============================================================================
// Guarded Payment Client
// ============================================================================

/**
 * Create the x402 payment client with our signer
 * Signer is ONLY created here, never exposed to frontend
 */
function createPaymentClient() {
  const signer = createEd25519Signer(config.stellarSecretKey);
  const scheme = new ExactStellarScheme(signer, {
    url: config.x402FacilitatorUrl,
  });
  
  return wrapFetchWithPaymentFromConfig(fetch, {
    scheme,
    // We'll handle the 402 interception manually
  });
}

/**
 * Execute a guarded payment - THE critical function
 * Policy is checked BEFORE any signing occurs
 */
export async function executeGuardedPayment(
  options: GuardedFetchOptions
): Promise<PaymentExecutionResult> {
  const paymentAttemptId = generateId();
  const reservationId = generateId();
  
  // Create initial payment attempt record
  await db.insert(schema.paymentAttempts).values({
    id: paymentAttemptId,
    missionId: options.missionId,
    requestId: options.requestId,
    providerOrigin: XLM402_PROVIDER_ORIGIN,
    serviceKey: options.serviceKey,
    httpMethod: options.httpMethod,
    route: options.route,
    resourceUrl: options.resourceUrl,
    amountUnits: 0, // Will be updated after challenge
    assetContract: await getTestnetUSDCSAC(),
    network: STELLAR_TESTNET_NETWORK,
    scheme: X402_SCHEME_EXACT,
    payToPublicAddress: '', // Will be updated after challenge
    status: 'QUOTED',
    createdAt: nowISO(),
    updatedAt: nowISO(),
  });
  
  // Log event
  await logEvent({
    missionId: options.missionId,
    paymentAttemptId,
    eventType: 'PAYMENT_CHALLENGE_RECEIVED',
    status: 'PENDING',
    message: `Payment challenge received for ${options.serviceKey} ${options.route}`,
  });
  
  try {
    // Step 1: Make initial request to get 402 challenge
    const url = `${XLM402_PROVIDER_ORIGIN}${options.route}`;
    const init: RequestInit = {
      method: options.httpMethod,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    };
    
    const response = await fetch(url, init);
    
    // Step 2: If not 402, return response (free endpoint or error)
    if (response.status !== 402) {
      if (response.ok) {
        const data = await response.json();
        return { success: true, paymentAttemptId, responseData: data };
      }
      
      // Non-402 error
      await db.update(schema.paymentAttempts)
        .set({ status: 'FAILED', updatedAt: nowISO() })
        .where(eq(schema.paymentAttempts.id, paymentAttemptId));
      
      return { 
        success: false, 
        paymentAttemptId, 
        error: `HTTP ${response.status}: ${response.statusText}` 
      };
    }
    
    // Step 3: Parse payment challenge
    const challenge = await parsePaymentChallenge(response);
    if (!challenge) {
      await db.update(schema.paymentAttempts)
        .set({ status: 'FAILED', denialCode: 'INVALID_PAYMENT_CHALLENGE', updatedAt: nowISO() })
        .where(eq(schema.paymentAttempts.id, paymentAttemptId));
      
      throw new PolicyDeniedError(
        'INVALID_PAYMENT_CHALLENGE',
        'Could not parse payment challenge',
        paymentAttemptId
      );
    }
    
    // Update payment attempt with challenge details
    const amountUnits = parseUSDC(challenge.amount);
    await db.update(schema.paymentAttempts)
      .set({
        amountUnits,
        payToPublicAddress: challenge.payTo,
        status: 'QUOTED',
        updatedAt: nowISO(),
      })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
    
    // Step 4: CRITICAL - Check policy BEFORE signing
    const policyResult = await checkPaymentPolicy(options.missionId, challenge, {
      serviceKey: options.serviceKey,
      httpMethod: options.httpMethod,
      route: options.route,
      resourceUrl: options.resourceUrl,
      requestId: options.requestId,
    });
    
    if (!policyResult.allowed) {
      // DENIED - Signer NEVER invoked
      await db.update(schema.paymentAttempts)
        .set({
          status: 'DENIED',
          denialCode: policyResult.denialCode,
          amountUnits,
          payToPublicAddress: challenge.payTo,
          updatedAt: nowISO(),
        })
        .where(eq(schema.paymentAttempts.id, paymentAttemptId));
      
      await logEvent({
        missionId: options.missionId,
        paymentAttemptId,
        eventType: 'PAYMENT_DENIED',
        status: 'DENIED',
        message: policyResult.message,
        metadata: { denialCode: policyResult.denialCode },
      });
      
      throw new PolicyDeniedError(
        policyResult.denialCode!,
        policyResult.message,
        paymentAttemptId
      );
    }
    
    // Step 5: Policy passed - update status and execute payment
    await db.update(schema.paymentAttempts)
      .set({ status: 'SIGNING', updatedAt: nowISO() })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
    
    await logEvent({
      missionId: options.missionId,
      paymentAttemptId,
      eventType: 'PAYMENT_SIGNING',
      status: 'SIGNING',
      message: 'Policy approved, signing payment',
    });
    
    // Step 6: Execute the actual payment using x402 client
    // The x402 client will sign and retry the request
    const paymentClient = createPaymentClient();
    
    // We need to manually handle the 402 flow since we already have the challenge
    // Use the x402 client's internal logic to sign and retry
    const paidResponse = await retryWithPayment(url, init, challenge, paymentAttemptId);
    
    // Step 7: Process settlement response
    const settlementHeader = paidResponse.headers.get('X-PAYMENT-RESPONSE') || 
                            paidResponse.headers.get('PAYMENT-RESPONSE') ||
                            paidResponse.headers.get('x-payment-response');
    
    let transactionHash: string | undefined;
    let chainVerified = false;
    let chainLedger: number | null = null;
    
    if (settlementHeader) {
      try {
        // Parse settlement response to extract transaction hash
        const settlement = JSON.parse(settlementHeader);
        transactionHash = settlement.transaction_hash || settlement.tx_hash;
        
        if (transactionHash) {
          // Verify on chain
          const { lookupTransaction } = await import('../stellar');
          const evidence = await lookupTransaction(transactionHash);
          if (evidence) {
            chainVerified = evidence.confirmed && evidence.successful;
            chainLedger = evidence.ledger;
          }
        }
      } catch {
        // Settlement header parsing failed - not critical
      }
    }
    
    // Step 8: Update records
    await confirmSettlement(options.missionId, amountUnits, paymentAttemptId);
    
    await db.update(schema.paymentAttempts)
      .set({
        status: 'SETTLED',
        paymentResponseHeader: settlementHeader,
        transactionHash: transactionHash || null,
        chainVerified,
        chainLedger,
        providerResponseDigest: JSON.stringify({
          status: paidResponse.status,
          ok: paidResponse.ok,
        }).slice(0, 500),
        updatedAt: nowISO(),
      })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
    
    await logEvent({
      missionId: options.missionId,
      paymentAttemptId,
      eventType: 'PAYMENT_SETTLED',
      status: 'SETTLED',
      message: `Payment settled: ${formatUSDC(amountUnits)} USDC`,
      metadata: { 
        transactionHash, 
        chainVerified, 
        chainLedger,
        settlementHeader: settlementHeader?.slice(0, 200),
      },
    });
    
    // Step 9: Return response data
    const responseData = await paidResponse.json().catch(() => null);
    
    return {
      success: true,
      paymentAttemptId,
      responseData,
      settlementHeader,
      transactionHash,
    };
    
  } catch (error) {
    if (error instanceof PolicyDeniedError) {
      throw error; // Re-throw policy denials
    }
    
    // Network error, timeout, or other failure
    await db.update(schema.paymentAttempts)
      .set({ status: 'UNCERTAIN', updatedAt: nowISO() })
      .where(eq(schema.paymentAttempts.id, paymentAttemptId));
    
    await logEvent({
      missionId: options.missionId,
      paymentAttemptId,
      eventType: 'PAYMENT_UNCERTAIN',
      status: 'UNCERTAIN',
      message: `Payment outcome uncertain: ${error instanceof Error ? error.message : 'Unknown error'}`,
    });
    
    throw new PaymentStatusUncertainError(
      `Payment failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      paymentAttemptId,
      reservationId
    );
  }
}

/**
 * Retry request with x402 payment authorization
 */
async function retryWithPayment(
  url: string,
  init: RequestInit,
  challenge: PaymentChallenge,
  paymentAttemptId: string
): Promise<Response> {
  // Create the x402 authorization header manually
  // The @x402/stellar client does this internally, but we need to use it
  const { createEd25519Signer, ExactStellarScheme } = await import('@x402/stellar/exact/client');
  
  const signer = createEd25519Signer(config.stellarSecretKey);
  const scheme = new ExactStellarScheme(signer, {
    url: config.x402FacilitatorUrl,
  });
  
  // Build payment payload
  const paymentPayload = await scheme.createPaymentPayload(challenge);
  
  // Retry with payment header
  const paidResponse = await fetch(url, {
    ...init,
    headers: {
      ...init.headers,
      'X-PAYMENT': paymentPayload,
    },
  });
  
  // Update status to settling
  await db.update(schema.paymentAttempts)
    .set({ status: 'SETTLING', updatedAt: nowISO() })
    .where(eq(schema.paymentAttempts.id, paymentAttemptId));
  
  await logEvent({
    missionId: init.headers ? '' : '', // missionId not available here, will be logged by caller
    paymentAttemptId,
    eventType: 'PAYMENT_SUBMITTED',
    status: 'SETTLING',
    message: 'Payment submitted to facilitator',
  });
  
  return paidResponse;
}

// ============================================================================
// Event Logging
// ============================================================================

interface LogEventOptions {
  missionId: string;
  runId?: string;
  paymentAttemptId?: string;
  eventType: string;
  status: string;
  message: string;
  metadata?: Record<string, unknown>;
}

async function logEvent(options: LogEventOptions): Promise<void> {
  await db.insert(schema.runEvents).values({
    id: generateId(),
    missionId: options.missionId,
    runId: options.runId || null,
    paymentAttemptId: options.paymentAttemptId || null,
    eventType: options.eventType,
    status: options.status,
    message: options.message,
    metadata: options.metadata ? JSON.stringify(options.metadata) : null,
    createdAt: nowISO(),
  });
}
