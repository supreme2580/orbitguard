/**
 * OrbitGuard Policy Service
 * 
 * Manages mission policies, approvals, and spending limits.
 * Separates policy logic from payment execution.
 */

import { db, withTransaction, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq, and, desc } from 'drizzle-orm';
import { config } from '../../config';
import {
  USDCAmountUnitsSchema,
  StellarAddressSchema,
  STELLAR_TESTNET_NETWORK,
  XLM402_PROVIDER_ORIGIN,
  X402_SCHEME_EXACT,
  MissionStatus,
  NewsCategory,
  ServiceKey,
  formatUSDC,
  parseUSDC,
  USDC_BASE_UNITS_PER_USDC,
} from '@orbitguard/shared';
import { getTestnetUSDCSAC } from '../stellar';
import { xlm402Provider } from '../xlm402';
import { z } from 'zod';

// ============================================================================
// Types
// ============================================================================

export interface MissionPolicyData {
  missionId: string;
  totalBudgetUsdc: string;
  maxPerRequestUsdc: string;
  maxArticles: number;
  expiryMinutes: number;
  enabledServices: ServiceKey[];
  requireDomainApproval: boolean;
  category: NewsCategory;
}

export interface ApprovedRecipientData {
  missionId: string;
  publicAddress: string;
}

export interface ApprovedDomainData {
  missionId: string;
  hostname: string;
  approvalType: 'exact_url' | 'domain';
}

// ============================================================================
// Policy Creation
// ============================================================================

/**
 * Create mission policy from approved mission data
 * This is called when mission is APPROVED
 */
export async function createMissionPolicy(data: MissionPolicyData): Promise<void> {
  const usdcSac = await getTestnetUSDCSAC();
  const totalBudgetUnits = parseUSDC(data.totalBudgetUsdc);
  const maxPerRequestUnits = parseUSDC(data.maxPerRequestUsdc);
  const expiresAt = new Date(Date.now() + data.expiryMinutes * 60 * 1000).toISOString();
  
  // Get allowed routes from XLM402 catalogue
  const catalog = await xlm402Provider.getCatalog();
  const testnetServices = catalog.filter(s => s.testnet === true && s.network === STELLAR_TESTNET_NETWORK);
  
  const allowedRoutes = data.enabledServices.flatMap(serviceKey => {
    const services = testnetServices.filter(s => {
      if (serviceKey === 'news') return s.path.includes('/news/');
      if (serviceKey === 'scrape') return s.path.includes('/scrape/');
      return false;
    });
    return services.map(s => ({
      serviceKey,
      method: s.method,
      route: s.path,
    }));
  });
  
  // Get recipient addresses from catalogue (payTo addresses)
  const recipientAddresses = [...new Set(testnetServices.map(s => s.path).flatMap(() => {
    // We'll need to get this from actual 402 challenges
    return [];
  }))];
  
  // For now, we'll approve recipients on first quote
  // This is handled in the approval flow
  
  await withTransaction(async (tx) => {
    // Update mission status to APPROVED
    await tx.update(schema.missions)
      .set({
        status: 'APPROVED',
        approvedAt: nowISO(),
        policyVersion: 1,
      })
      .where(eq(schema.missions.id, data.missionId));
    
    // Insert mission services
    for (const route of allowedRoutes) {
      await tx.insert(schema.missionServices).values({
        id: generateId(),
        missionId: data.missionId,
        serviceKey: route.serviceKey,
        httpMethod: route.method,
        routeTemplate: route.route,
        enabled: true,
        maxCalls: route.serviceKey === 'news' ? 1 : data.maxArticles,
      });
    }
  });
}

/**
 * Approve a recipient address for a mission
 * Called after first 402 challenge reveals the payTo address
 */
export async function approveRecipient(data: ApprovedRecipientData): Promise<void> {
  await db.insert(schema.approvedRecipients).values({
    id: generateId(),
    missionId: data.missionId,
    providerOrigin: XLM402_PROVIDER_ORIGIN,
    network: STELLAR_TESTNET_NETWORK,
    publicAddress: data.publicAddress,
    approvedByOwnerAt: nowISO(),
    active: true,
  }).onConflictDoNothing({
    target: [
      schema.approvedRecipients.missionId,
      schema.approvedRecipients.providerOrigin,
      schema.approvedRecipients.network,
      schema.approvedRecipients.publicAddress,
    ],
  });
}

/**
 * Approve a domain for article extraction
 */
export async function approveDomain(data: ApprovedDomainData): Promise<void> {
  await db.insert(schema.approvedDomains).values({
    id: generateId(),
    missionId: data.missionId,
    hostname: data.hostname,
    approvalType: data.approvalType,
    approvedAt: nowISO(),
    active: true,
  });
}

/**
 * Reject a domain
 */
export async function rejectDomain(missionId: string, hostname: string): Promise<void> {
  await db.update(schema.approvedDomains)
    .set({ active: false })
    .where(and(
      eq(schema.approvedDomains.missionId, missionId),
      eq(schema.approvedDomains.hostname, hostname)
    ));
}

// ============================================================================
// Policy Queries
// ============================================================================

/**
 * Get full mission policy for enforcement
 */
export async function getMissionPolicy(missionId: string) {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
    with: {
      services: true,
      approvedRecipients: true,
      approvedDomains: true,
    },
  });
  
  return mission;
}

/**
 * Check if mission can spend (status, expiry, budget)
 */
export async function canMissionSpend(missionId: string, amountUnits: bigint): Promise<{ allowed: boolean; reason?: string }> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  
  if (!mission) return { allowed: false, reason: 'Mission not found' };
  if (mission.status !== 'APPROVED' && mission.status !== 'RUNNING') {
    return { allowed: false, reason: `Mission status ${mission.status} cannot spend` };
  }
  if (new Date(mission.expiresAt) < new Date()) {
    return { allowed: false, reason: 'Mission expired' };
  }
  
  const available = mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits;
  if (amountUnits > available) {
    return { allowed: false, reason: 'Insufficient budget' };
  }
  
  return { allowed: true };
}

/**
 * Get mission budget status
 */
export async function getMissionBudget(missionId: string) {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  
  if (!mission) return null;
  
  return {
    total: formatUSDC(mission.totalBudgetUnits),
    totalUnits: mission.totalBudgetUnits,
    spent: formatUSDC(mission.spentUnits),
    spentUnits: mission.spentUnits,
    reserved: formatUSDC(mission.reservedUnits),
    reservedUnits: mission.reservedUnits,
    available: formatUSDC(mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits),
    availableUnits: mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits,
    maxPerRequest: formatUSDC(mission.maxPerRequestUnits),
    maxPerRequestUnits: mission.maxPerRequestUnits,
    progress: Number((mission.spentUnits * 10000n) / mission.totalBudgetUnits) / 100, // percentage * 100
  };
}

// ============================================================================
// Mission Lifecycle
// ============================================================================

export async function startMission(missionId: string): Promise<void> {
  await db.update(schema.missions)
    .set({
      status: 'RUNNING',
      startedAt: nowISO(),
    })
    .where(eq(schema.missions.id, missionId));
}

export async function pauseMission(missionId: string): Promise<void> {
  await db.update(schema.missions)
    .set({ status: 'PAUSED' })
    .where(eq(schema.missions.id, missionId));
}

export async function resumeMission(missionId: string): Promise<void> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  
  if (!mission) throw new Error('Mission not found');
  if (new Date(mission.expiresAt) < new Date()) {
    throw new Error('Cannot resume expired mission');
  }
  
  await db.update(schema.missions)
    .set({ status: 'RUNNING' })
    .where(eq(schema.missions.id, missionId));
}

export async function endMission(missionId: string): Promise<void> {
  await db.update(schema.missions)
    .set({
      status: 'COMPLETED',
      completedAt: nowISO(),
    })
    .where(eq(schema.missions.id, missionId));
}

export async function expireMissions(): Promise<number> {
  const result = await db.update(schema.missions)
    .set({ status: 'EXPIRED' })
    .where(and(
      eq(schema.missions.status, 'RUNNING'),
      // Note: SQLite doesn't have direct date comparison, we'd need to handle this differently
    ));
  return result.changes;
}

// ============================================================================
// Budget Validation Helpers
// ============================================================================

export function validateBudgetInputs(data: {
  totalBudgetUsdc: string;
  maxPerRequestUsdc: string;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  let totalUnits: bigint;
  let maxUnits: bigint;
  
  try {
    totalUnits = parseUSDC(data.totalBudgetUsdc);
  } catch {
    errors.push('Invalid total budget format');
    return { valid: false, errors };
  }
  
  try {
    maxUnits = parseUSDC(data.maxPerRequestUsdc);
  } catch {
    errors.push('Invalid per-request cap format');
    return { valid: false, errors };
  }
  
  if (totalUnits <= 0n) errors.push('Total budget must be positive');
  if (maxUnits <= 0n) errors.push('Per-request cap must be positive');
  if (maxUnits > totalUnits) errors.push('Per-request cap cannot exceed total budget');
  if (totalUnits > parseUSDC('1.00')) errors.push('Total budget cannot exceed 1.00 USDC for MVP');
  
  return { valid: errors.length === 0, errors };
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
