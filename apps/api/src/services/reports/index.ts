/**
 * OrbitGuard Reports Service
 * 
 * Handles report retrieval and export.
 */

import { db } from '../../db';
import * as schema from '../../db/schema';
import { eq } from 'drizzle-orm';
import type { Report } from '@orbitguard/shared';

type ReportRow = typeof schema.reports.$inferSelect;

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
