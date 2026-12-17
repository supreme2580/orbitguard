/**
 * OrbitGuard Policy Service
 *
 * Manages mission policies, approvals, and spending limits.
 * Separates policy logic from payment execution.
 *
 * The user authorizes a total budget. The AI agent discovers and chooses services.
 * OrbitGuard enforces spending policy at payment time using live x402 challenges.
 */

import { db, withTransaction, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq, and } from 'drizzle-orm';
import {
  STELLAR_TESTNET_NETWORK,
  formatUSDC,
} from '@orbitguard/shared';

// ============================================================================
// Types
// ============================================================================

export interface MissionPolicyData {
  missionId: string;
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
  * Called when the owner approves the mission. Approval authorizes the budget
  * and payment policy only. The current agentic flow passes no service rows;
  * backend discovery registers exact allowlist/recipient rows at purchase time.
  * Nothing is trusted by name: a marketplace listing alone never approves a
  * recipient — only backend policy registration creates approval rows.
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
 * Register a backend-discovered Rail402 listing as the mission's allowlist
 * entry for an upcoming purchase. This is deliberately NOT model-controlled:
 * the route, method, asset, price, payTo, and trust all come from the trusted
 * marketplace catalog resolved by serviceKey. The model only supplies call
 * parameters, which are recorded for audit but never used to choose a seller,
 * URL, network, asset, or price.
 */
export interface BackendDiscoveredService {
  serviceKey: string;
  resourceUrl: string;
  resourceType: 'http' | 'mcp';
  method: string;
  toolName?: string;
  trust: 'settled' | 'origin_verified' | 'domain_verified';
  priceUnits: number;
  payTo: string;
  sellerOwner: string;
  listingId: string;
}

export async function registerMissionService(
  missionId: string,
  svc: BackendDiscoveredService,
  parameters: Record<string, unknown>
): Promise<void> {
  const existing = await db.query.missionServices.findFirst({
    where: and(
      eq(schema.missionServices.missionId, missionId),
      eq(schema.missionServices.serviceKey, svc.serviceKey),
      eq(schema.missionServices.routeTemplate, svc.resourceUrl)
    ),
  });

  const values = {
    httpMethod: svc.resourceType === 'mcp' || svc.method === 'POST' ? 'POST' : 'GET',
    resourceType: svc.resourceType,
    toolName: svc.toolName ?? null,
    trust: svc.trust,
    priceUnits: svc.priceUnits,
    payTo: svc.payTo,
    sellerOwner: svc.sellerOwner,
    listingId: svc.listingId,
    params: JSON.stringify(parameters),
    enabled: true,
    maxCalls: 3,
    requiresUrlApproval: false,
  };

  if (existing) {
    await db
      .update(schema.missionServices)
      .set(values)
      .where(eq(schema.missionServices.id, existing.id));
    return;
  }

  await db.insert(schema.missionServices).values({
    id: generateId(),
    missionId,
    serviceKey: svc.serviceKey,
    routeTemplate: svc.resourceUrl,
    ...values,
  });
}

/**
 * Approve an additional recipient (origin + address) for a mission.
 * Used by flows that discover a payTo address at runtime.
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
    progress: mission.totalBudgetUnits > 0
      ? (mission.spentUnits * 10000) / mission.totalBudgetUnits / 100
      : 0,
  };
}

// ============================================================================
// Mission Lifecycle
// ============================================================================

export type StartMissionOutcome =
  | { started: true }
  | { started: false; reason: 'ALREADY_RUNNING' | 'NOT_APPROVED' | 'TERMINAL' | 'NOT_FOUND' };

/**
 * Atomically claim a mission for execution.
 *
 * The status-guarded UPDATE is the mutex: only one request can flip APPROVED
 * to RUNNING, so a double-click or concurrent requests cannot start two agent
 * runs. Callers that lose the race get an idempotent response instead.
 */
export async function tryStartMission(missionId: string): Promise<StartMissionOutcome> {
  const activeRun = await db.query.agentRuns.findFirst({
    where: and(
      eq(schema.agentRuns.missionId, missionId),
      eq(schema.agentRuns.status, 'RUNNING')
    ),
  });
  if (activeRun) return { started: false, reason: 'ALREADY_RUNNING' };

  const claimed = await db
    .update(schema.missions)
    .set({ status: 'RUNNING', startedAt: nowISO() })
    .where(and(eq(schema.missions.id, missionId), eq(schema.missions.status, 'APPROVED')))
    .returning({ id: schema.missions.id });

  if (claimed.length > 0) return { started: true };

  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  if (!mission) return { started: false, reason: 'NOT_FOUND' };
  if (mission.status === 'RUNNING') return { started: false, reason: 'ALREADY_RUNNING' };
  if (['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'PAUSED', 'EXPIRED'].includes(mission.status)) {
    return { started: false, reason: 'TERMINAL' };
  }
  return { started: false, reason: 'NOT_APPROVED' };
}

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

export async function markMissionPartiallyCompleted(missionId: string): Promise<void> {
  await db.update(schema.missions)
    .set({
      status: 'PARTIALLY_COMPLETED',
      completedAt: nowISO(),
    })
    .where(eq(schema.missions.id, missionId));
}

export async function failMission(missionId: string, _reason: string): Promise<void> {
  await db.update(schema.missions)
    .set({ status: 'FAILED' })
    .where(eq(schema.missions.id, missionId));
}