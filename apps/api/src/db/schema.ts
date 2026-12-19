/**
 * OrbitGuard Database Schema
 *
 * PostgreSQL (Neon) with Drizzle ORM. This is the single source of truth for
 * the application schema; versioned migrations are generated from it with
 * `drizzle-kit generate` (db:generate) and live in `apps/api/drizzle/`.
 * Unit amounts use integer USDC base units (7 decimals).
 */

import {
  pgTable,
  text,
  integer,
  bigint,
  boolean,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// ============================================================================
// Missions
// ============================================================================

export const missions = pgTable('missions', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  goal: text('goal').notNull(),
  status: text('status').notNull(),
  totalBudgetUnits: bigint('total_budget_units', { mode: 'number' }).notNull(),
  maxPerRequestUnits: bigint('max_per_request_units', { mode: 'number' }).notNull(),
  spentUnits: bigint('spent_units', { mode: 'number' }).notNull().default(0),
  reservedUnits: bigint('reserved_units', { mode: 'number' }).notNull().default(0),
  maxPurchases: integer('max_purchases').notNull().default(3),
  /**
   * Explicit owner approval to purchase from listings whose trust level is
   * only `settled` (weakest Bazaar classification). Without this flag,
   * settled-only listings are denied by the payment policy.
   */
  allowSettledListings: boolean('allow_settled_listings').notNull().default(false),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
  approvedAt: text('approved_at'),
  startedAt: text('started_at'),
  completedAt: text('completed_at'),
  policyVersion: integer('policy_version').notNull().default(1),
  reportId: text('report_id'),
  /** Payment wallet source: 'demo' (backend server key) or 'personal' (connected wallet). */
  paymentWallet: text('payment_wallet').notNull().default('demo'),
  /** Public address of the connected personal wallet bound to this mission, when used. */
  paymentWalletAddress: text('payment_wallet_address'),
}, (table) => ({
  statusIdx: index('missions_status_idx').on(table.status),
  createdAtIdx: index('missions_created_at_idx').on(table.createdAt),
}));

export const missionsRelations = relations(missions, ({ many, one }) => ({
  services: many(missionServices),
  approvedRecipients: many(approvedRecipients),
  approvedDomains: many(approvedDomains),
  paymentAttempts: many(paymentAttempts),
  agentRuns: many(agentRuns),
  events: many(runEvents),
  report: one(reports, { fields: [missions.reportId], references: [reports.id] }),
}));

// ============================================================================
// Mission Services
// ============================================================================

export const missionServices = pgTable('mission_services', {
  id: text('id').primaryKey(),
  missionId: text('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
  /** Stable slug from Bazaar discovery, e.g. "weather", "air_quality". */
  serviceKey: text('service_key').notNull(),
  httpMethod: text('http_method').notNull(),
  /** Canonical resource URL (or MCP endpoint) for this service. */
  routeTemplate: text('route_template').notNull(),
  resourceType: text('resource_type').notNull().default('http'),
  toolName: text('tool_name'),
  /** Bazaar trust classification as supplied: settled | origin_verified | domain_verified. */
  trust: text('trust').notNull(),
  /** Listed price in atomic USDC base units at selection time (challenge re-verifies). */
  priceUnits: bigint('price_units', { mode: 'number' }).notNull(),
  payTo: text('pay_to').notNull(),
  sellerOwner: text('seller_owner').notNull(),
  listingId: text('listing_id').notNull(),
  /** Owner-supplied call parameters (e.g. {"city": "Lagos"}), JSON string. */
  params: text('params').notNull().default('{}'),
  enabled: boolean('enabled').notNull().default(true),
  maxCalls: integer('max_calls').notNull(),
  /** Set for providers whose requests fetch owner-supplied URLs (domain approval applies). */
  requiresUrlApproval: boolean('requires_url_approval').notNull().default(false),
}, (table) => ({
  missionIdx: index('mission_services_mission_idx').on(table.missionId),
}));

export const missionServicesRelations = relations(missionServices, ({ one }) => ({
  mission: one(missions, { fields: [missionServices.missionId], references: [missions.id] }),
}));

// ============================================================================
// Approved Recipients
// ============================================================================

export const approvedRecipients = pgTable('approved_recipients', {
  id: text('id').primaryKey(),
  missionId: text('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
  providerOrigin: text('provider_origin').notNull(),
  network: text('network').notNull(),
  publicAddress: text('public_address').notNull(),
  approvedByOwnerAt: text('approved_by_owner_at').notNull(),
  active: boolean('active').notNull().default(true),
}, (table) => ({
  missionIdx: index('approved_recipients_mission_idx').on(table.missionId),
  uniqueRecipient: uniqueIndex('approved_recipients_unique').on(
    table.missionId,
    table.providerOrigin,
    table.network,
    table.publicAddress
  ),
}));

export const approvedRecipientsRelations = relations(approvedRecipients, ({ one }) => ({
  mission: one(missions, { fields: [approvedRecipients.missionId], references: [missions.id] }),
}));

// ============================================================================
// Approved Domains
// ============================================================================

export const approvedDomains = pgTable('approved_domains', {
  id: text('id').primaryKey(),
  missionId: text('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
  hostname: text('hostname').notNull(),
  approvalType: text('approval_type').notNull(), // 'exact_url' | 'domain'
  approvedAt: text('approved_at').notNull(),
  active: boolean('active').notNull().default(true),
}, (table) => ({
  missionIdx: index('approved_domains_mission_idx').on(table.missionId),
}));

export const approvedDomainsRelations = relations(approvedDomains, ({ one }) => ({
  mission: one(missions, { fields: [approvedDomains.missionId], references: [missions.id] }),
}));

// ============================================================================
// Payment Attempts
// ============================================================================

export const paymentAttempts = pgTable('payment_attempts', {
  id: text('id').primaryKey(),
  missionId: text('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
  requestId: text('request_id').notNull(),
  providerOrigin: text('provider_origin').notNull(),
  serviceKey: text('service_key').notNull(),
  httpMethod: text('http_method').notNull(),
  route: text('route').notNull(),
  resourceUrl: text('resource_url'),
  amountUnits: bigint('amount_units', { mode: 'number' }).notNull(),
  assetContract: text('asset_contract').notNull(),
  network: text('network').notNull(),
  scheme: text('scheme').notNull(),
  payToPublicAddress: text('pay_to_public_address').notNull(),
  status: text('status').notNull(),
  denialCode: text('denial_code'),
  paymentResponseHeader: text('payment_response_header'),
  transactionHash: text('transaction_hash'),
  chainVerified: boolean('chain_verified'),
  chainLedger: integer('chain_ledger'),
  providerResponseDigest: text('provider_response_digest'),
  /**
   * The actual data returned by the paid service for SETTLED attempts, stored
   * as a JSON string (size-capped). Only written after on-chain confirmation;
   * denied/failed/uncertain attempts never store a payload.
   */
  responsePayload: text('response_payload'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => ({
  missionIdx: index('payment_attempts_mission_idx').on(table.missionId),
  requestIdIdx: uniqueIndex('payment_attempts_request_id_idx').on(table.requestId),
  statusIdx: index('payment_attempts_status_idx').on(table.status),
}));

export const paymentAttemptsRelations = relations(paymentAttempts, ({ one }) => ({
  mission: one(missions, { fields: [paymentAttempts.missionId], references: [missions.id] }),
}));

// ============================================================================
// Agent Runs
// ============================================================================

export const agentRuns = pgTable('agent_runs', {
  id: text('id').primaryKey(),
  missionId: text('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  startedAt: text('started_at').notNull(),
  endedAt: text('ended_at'),
  errorCode: text('error_code'),
}, (table) => ({
  missionIdx: index('agent_runs_mission_idx').on(table.missionId),
}));

export const agentRunsRelations = relations(agentRuns, ({ one, many }) => ({
  mission: one(missions, { fields: [agentRuns.missionId], references: [missions.id] }),
  events: many(runEvents),
}));

// ============================================================================
// Run Events (Audit Trail)
// ============================================================================

export const runEvents = pgTable('run_events', {
  id: text('id').primaryKey(),
  missionId: text('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
  runId: text('run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
  paymentAttemptId: text('payment_attempt_id').references(() => paymentAttempts.id, { onDelete: 'set null' }),
  eventType: text('event_type').notNull(),
  status: text('status').notNull(),
  message: text('message').notNull(),
  metadata: text('metadata'), // JSON string
  createdAt: text('created_at').notNull(),
}, (table) => ({
  missionIdx: index('run_events_mission_idx').on(table.missionId),
  createdAtIdx: index('run_events_created_at_idx').on(table.createdAt),
}));

export const runEventsRelations = relations(runEvents, ({ one }) => ({
  mission: one(missions, { fields: [runEvents.missionId], references: [missions.id] }),
  run: one(agentRuns, { fields: [runEvents.runId], references: [agentRuns.id] }),
  paymentAttempt: one(paymentAttempts, { fields: [runEvents.paymentAttemptId], references: [paymentAttempts.id] }),
}));

// ============================================================================
// Reports
// ============================================================================

export const reports = pgTable('reports', {
  id: text('id').primaryKey(),
  missionId: text('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  bodyMarkdown: text('body_markdown').notNull(),
  sources: text('sources').notNull(), // JSON string
  createdAt: text('created_at').notNull(),
}, (table) => ({
  missionIdx: uniqueIndex('reports_mission_idx').on(table.missionId),
}));

export const reportsRelations = relations(reports, ({ one }) => ({
  mission: one(missions, { fields: [reports.missionId], references: [missions.id] }),
}));

// ============================================================================
// Type Exports
// ============================================================================

export type Mission = typeof missions.$inferSelect;
export type NewMission = typeof missions.$inferInsert;

export type MissionService = typeof missionServices.$inferSelect;
export type NewMissionService = typeof missionServices.$inferInsert;

export type ApprovedRecipient = typeof approvedRecipients.$inferSelect;
export type NewApprovedRecipient = typeof approvedRecipients.$inferInsert;

export type ApprovedDomain = typeof approvedDomains.$inferSelect;
export type NewApprovedDomain = typeof approvedDomains.$inferInsert;

export type PaymentAttempt = typeof paymentAttempts.$inferSelect;
export type NewPaymentAttempt = typeof paymentAttempts.$inferInsert;

export type AgentRun = typeof agentRuns.$inferSelect;
export type NewAgentRun = typeof agentRuns.$inferInsert;

export type RunEvent = typeof runEvents.$inferSelect;
export type NewRunEvent = typeof runEvents.$inferInsert;

export type Report = typeof reports.$inferSelect;
export type NewReport = typeof reports.$inferInsert;
