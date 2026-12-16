/**
 * OrbitGuard Reports Service
 * 
 * Handles report retrieval and export.
 */

import { db } from '../../db';
import * as schema from '../../db/schema';
import { eq } from 'drizzle-orm';
import { Report } from '@orbitguard/shared';

export async function getReportByMission(missionId: string): Promise<Report | null> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
    with: {
      report: true,
    },
  });
  
  return mission?.report ?? null;
}

export async function getReportById(reportId: string): Promise<Report | null> {
  const report = await db.query.reports.findFirst({
    where: eq(schema.reports.id, reportId),
  });
  
  return report ?? null;
}

export function exportReportToMarkdown(report: Report): string {
  return report.bodyMarkdown;
}

export function exportReportToJSON(report: Report): string {
  return JSON.stringify(report, null, 2);
}
