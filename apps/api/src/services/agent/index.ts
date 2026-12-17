/**
 * OrbitGuard Procurement Agent
 *
 * AI-driven procurement workflow using Nemotron 3 Ultra. There is exactly one
 * execution path: the model discovers and chooses services at runtime, while
 * OrbitGuard enforces policy on every real x402 payment.
 *
 * Every paid request goes through executeGuardedPayment(), which enforces the
 * mission policy BEFORE the Stellar signer is invoked.
 */

export { executeAiMission, executeAiMission as executeMission } from './ai-agent';
export type {
  AgentActivityEvent,
  AgentExecutionContext,
} from '../llm/nemotron';
import type { AgentActivityEvent } from '../llm/nemotron';

export interface AgentRunResult {
  success: boolean;
  reportId?: string;
  error?: string;
  paymentAttemptIds: string[];
  activityTrace?: AgentActivityEvent[];
  runId?: string;
}
