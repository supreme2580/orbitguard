/**
 * OrbitGuard Reports Service
 * 
 * Handles report retrieval and export.
 */

import { db } from '../../db';
import * as schema from '../../db/schema';
import { eq, desc } from 'drizzle-orm';
import type { Report } from '@orbitguard/shared';
import { formatUSDC } from '@orbitguard/shared';
import { describeOutcome } from '../outcomes';

type ReportRow = typeof schema.reports.$inferSelect;
type PaymentAttemptRow = typeof schema.paymentAttempts.$inferSelect;

/**
 * Map a reports-table row to the shared Report type: `sources` is stored as a
 * JSON string and `agentMode` as plain text, so both need conversion.
 */
function toReport(row: ReportRow): Report {
  return {
    ...row,
    sources: JSON.parse(row.sources) as Report['sources'],
    agentMode: row.agentMode as Report['agentMode'],
  };
}

export async function getReportByMission(missionId: string): Promise<Report | null> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
    with: {
      report: true,
    },
  });
  
  return mission?.report ? toReport(mission.report) : null;
}

export async function getReportById(reportId: string): Promise<Report | null> {
  const report = await db.query.reports.findFirst({
    where: eq(schema.reports.id, reportId),
  });
  
  return report ? toReport(report) : null;
}

export function exportReportToMarkdown(report: Report): string {
  return report.bodyMarkdown;
}

export function exportReportToJSON(report: Report): string {
  return JSON.stringify(report, null, 2);
}

// ============================================================================
// Report envelope: Markdown is text; metadata is authoritative backend data
// ============================================================================

export interface PaymentReceipt {
  serviceKey: string;
  resource: string;
  interface: string;
  amountUsdc: string;
  status: string;
  chainVerified: boolean | null;
  chainLedger: number | null;
  denialCode: string | null;
  denialExplanation: string | null;
  transactionHash: string | null;
  explorerUrl: string | null;
  purchased: boolean;
}

export interface ReportMetadata {
  id: string;
  missionId: string;
  title: string;
  summary: string;
  agentMode: Report['agentMode'];
  createdAt: string;
  sources: Report['sources'];
  paymentReceipts: PaymentReceipt[];
  budget: {
    totalUsdc: string;
    spentUsdc: string;
    reservedUsdc: string;
    remainingUsdc: string;
    settledCount: number;
    deniedCount: number;
    uncertainCount: number;
  };
}

export interface ReportEnvelope {
  format: 'markdown';
  /** The final Markdown answer — text, never JSON-parsed. */
  content: string;
  reportMetadata: ReportMetadata;
}

function receiptFor(attempt: PaymentAttemptRow): PaymentReceipt {
  const purchased = attempt.status === 'SETTLED';
  const outcome = describeOutcome(attempt.denialCode ?? undefined);
  return {
    serviceKey: attempt.serviceKey,
    resource: attempt.resourceUrl || attempt.route,
    interface:
      attempt.httpMethod === 'POST' && (attempt.route || '').includes('/mcp')
        ? 'MCP tool call'
        : `HTTP ${attempt.httpMethod}`,
    amountUsdc: formatUSDC(attempt.amountUnits),
    status: attempt.status,
    chainVerified: attempt.chainVerified,
    chainLedger: attempt.chainLedger,
    denialCode: attempt.denialCode,
    denialExplanation:
      attempt.status === 'DENIED' || attempt.status === 'UNCERTAIN'
        ? attempt.status === 'UNCERTAIN'
          ? describeOutcome('PAYMENT_STATUS_UNCERTAIN').explanation
          : outcome.explanation
        : null,
    transactionHash: attempt.transactionHash,
    explorerUrl: attempt.transactionHash
      ? `https://stellar.expert/explorer/testnet/tx/${attempt.transactionHash}`
      : null,
    purchased,
  };
}

/**
 * Build the full report envelope: the Markdown content (text) plus the
 * authoritative backend metadata. The model never supplies transaction hashes,
 * amounts, or settlement statuses — they come from the ledger.
 */
export async function getReportEnvelopeByMission(
  missionId: string
): Promise<ReportEnvelope | null> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
    with: { report: true },
  });
  if (!mission?.report) return null;

  const report = toReport(mission.report);
  const attempts = await db.query.paymentAttempts.findMany({
    where: eq(schema.paymentAttempts.missionId, missionId),
    orderBy: [desc(schema.paymentAttempts.createdAt)],
  });

  const settled = attempts.filter((a) => a.status === 'SETTLED');
  const denied = attempts.filter((a) => a.status === 'DENIED');
  const uncertain = attempts.filter((a) => a.status === 'UNCERTAIN');

  return {
    format: 'markdown',
    content: report.bodyMarkdown,
    reportMetadata: {
      id: report.id,
      missionId: report.missionId,
      title: report.title,
      summary: report.summary,
      agentMode: report.agentMode,
      createdAt: report.createdAt,
      sources: report.sources,
      paymentReceipts: attempts.map(receiptFor),
      budget: {
        totalUsdc: formatUSDC(mission.totalBudgetUnits),
        spentUsdc: formatUSDC(mission.spentUnits),
        reservedUsdc: formatUSDC(mission.reservedUnits),
        remainingUsdc: formatUSDC(
          mission.totalBudgetUnits - mission.spentUnits - mission.reservedUnits
        ),
        settledCount: settled.length,
        deniedCount: denied.length,
        uncertainCount: uncertain.length,
      },
    },
  };
}
