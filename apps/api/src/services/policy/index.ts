/**
 * OrbitGuard Policy Service
 * 
 * Manages mission policies, approvals, and spending limits.
 * Separates policy logic from payment execution.
 */

import { db, withTransaction, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq, and } from 'drizzle-orm';
import type { MissionServiceSelection } from '@orbitguard/shared';
import {
  STELLAR_TESTNET_NETWORK,
  formatUSDC,
} from '@orbitguard/shared';

// ============================================================================
// Types
// ============================================================================

export interface MissionPolicyData {
  missionId: string;
  /** Owner explicitly accepted settled-only listings at approval time. */
  allowSettledListings: boolean;
  /** The owner-approved (service, seller origin implied, payTo) triples. */
  services: ApprovedServiceSelection[];
}

/** Minimal selection shape consumed by createMissionPolicy. */
export interface ApprovedServiceSelection {
  serviceKey: string;
  resourceUrl: string;
  payTo: string;
}

export interface ApprovedRecipientData {
  missionId: string;
  providerOrigin: string;
  publicAddress: string;
}

export interface ApprovedDomainData {
  missionId: string;
  hostname: string;
  approvalType: 'exact_url' | 'domain';
}

/** Origin of an HTTPS URL, or null when unparseable / not HTTPS. */
function originOf(urlString: string): string | null {
  try {
    const url = new URL(urlString);
    if (url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

// ============================================================================
// Policy Creation
// ============================================================================

/**
 * Activate an approved mission policy.
 *
 * Called when the owner approves the mission. The owner's service selections
 * (persisted at creation) become the mission's spending allowlist, and each
 * selection's (seller origin, payTo) pair becomes an approved recipient.
 * Nothing is trusted by name: a marketplace listing alone never approves a
 * recipient — only this owner-driven flow creates approval rows.
 */
export async function createMissionPolicy(data: MissionPolicyData): Promise<void> {
  await withTransaction(async (tx) => {
    // Update mission status to APPROVED
    await tx
      .update(schema.missions)
      .set({
        status: 'APPROVED',
        approvedAt: nowISO(),
        policyVersion: 1,
        allowSettledListings: data.allowSettledListings,
      })
      .where(eq(schema.missions.id, data.missionId));

    // Activate the owner-selected services and approve their sellers.
    for (const svc of data.services) {
      const origin = originOf(svc.resourceUrl);
      if (!origin) continue; // unreachable selection; skip defensively

      await tx
        .update(schema.missionServices)
        .set({ enabled: true })
        .where(
          and(
            eq(schema.missionServices.missionId, data.missionId),
            eq(schema.missionServices.serviceKey, svc.serviceKey),
            eq(schema.missionServices.routeTemplate, svc.resourceUrl)
          )
        );

      await tx
        .insert(schema.approvedRecipients)
        .values({
          id: generateId(),
          missionId: data.missionId,
          providerOrigin: origin,
          network: STELLAR_TESTNET_NETWORK,
          publicAddress: svc.payTo,
          approvedByOwnerAt: nowISO(),
          active: true,
        })
        .onConflictDoNothing({
          target: [
            schema.approvedRecipients.missionId,
            schema.approvedRecipients.providerOrigin,
            schema.approvedRecipients.network,
            schema.approvedRecipients.publicAddress,
          ],
        });
    }
  });
}

/**
 * Insert the owner's service selections at mission creation time.
 * Rows start disabled; createMissionPolicy enables them at approval.
 */
export async function persistMissionServices(
  missionId: string,
  services: MissionServiceSelection[]
): Promise<void> {
  for (const svc of services) {
    await db.insert(schema.missionServices).values({
      id: generateId(),
      missionId,
      serviceKey: svc.serviceKey,
      httpMethod: svc.resourceType === 'mcp' ? 'POST' : svc.method,
      routeTemplate: svc.resourceUrl,
      resourceType: svc.resourceType,
      toolName: svc.toolName ?? null,
      trust: svc.trust,
      priceUnits: svc.priceUnits,
      payTo: svc.payTo,
      sellerOwner: svc.sellerOwner,
      listingId: svc.listingId,
      params: JSON.stringify(svc.params ?? {}),
      enabled: false,
      maxCalls: svc.maxCalls ?? 1,
      requiresUrlApproval: false,
    });
  }
}

/**
 * Approve an additional recipient (origin + address) for a mission.
 * Used by flows that discover a payTo address at runtime; the owner must
 * trigger it explicitly.
 */
export async function approveRecipient(data: ApprovedRecipientData): Promise<void> {
  await db.insert(schema.approvedRecipients).values({
    id: generateId(),
    missionId: data.missionId,
    providerOrigin: data.providerOrigin,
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
export async function canMissionSpend(missionId: string, amountUnits: number): Promise<{ allowed: boolean; reason?: string }> {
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
    progress: mission.totalBudgetUnits > 0
      ? (mission.spentUnits * 10000) / mission.totalBudgetUnits / 100
      : 0,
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


