/**
 * Personal Wallet Signing Bridge
 *
 * Enables a connected browser wallet (Varial/Freighter or a compatible SEP-43
 * wallet) to fund x402 purchases WITHOUT the backend ever seeing private key
 * material. The security boundary is preserved:
 *
 *   1. OrbitGuard's policy gate runs and reserves budget BEFORE any signing
 *      (unchanged — see services/x402).
 *   2. Only after authorization does the SDK build the exact USDC transfer
 *      authorization entry (bound to payTo, amount, asset, network passphrase,
 *      and expiration ledger) and call this bridge.
 *   3. The bridge hands the preimage XDR to the user's browser session, where
 *      the wallet asks the user to sign. The frontend never chooses the
 *      recipient, amount, or asset — it only signs what OrbitGuard produced.
 *   4. The returned signature is verified by the Stellar SDK against the exact
 *      preimage hash before the payment payload is assembled; a forged or
 *      mismatched signature fails closed.
 *   5. Settlement confirmation and the ledger update proceed exactly as with
 *      the demo wallet.
 *
 * Pending requests live in memory and are scoped to the browser session that
 * owns the wallet connection; another session can neither see nor complete
 * them. Requests expire (WALLET_TIMEOUT) so a run can never hang forever.
 */

import { generateId, nowISO } from '../../db';
import { db } from '../../db';
import * as schema from '../../db/schema';

/** How long a browser wallet gets to answer a signing request. */
export const WALLET_SIGN_TIMEOUT_MS = 180_000;

export interface WalletSignRequestInfo {
  id: string;
  missionId: string;
  walletAddress: string;
  /** Base64 XDR of the authorization preimage the wallet must sign. */
  authEntryXdr: string;
  networkPassphrase?: string;
  address?: string;
  createdAt: string;
  expiresAt: string;
  /** Plain-language description of what is being signed (audit/UI only). */
  description: string;
}

export interface WalletSignResult {
  signedAuthEntry?: string | null;
  signerAddress?: string;
  error?: string;
}

interface PendingSignRequest extends WalletSignRequestInfo {
  /** Browser session that owns this request; only it may list/complete it. */
  sessionId: string;
  resolve: (result: WalletSignResult) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const pending = new Map<string, PendingSignRequest>();

async function logWalletEvent(
  missionId: string,
  eventType: string,
  status: string,
  message: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  try {
    await db.insert(schema.runEvents).values({
      id: generateId(),
      missionId,
      runId: null,
      paymentAttemptId: null,
      eventType,
      status,
      message,
      metadata: metadata ? JSON.stringify(metadata) : null,
      createdAt: nowISO(),
    });
  } catch {
    // Audit logging must never break the signing flow.
  }
}

export interface WalletSignerOptions {
  missionId: string;
  /** Browser session that owns the connected wallet. */
  sessionId: string;
  walletAddress: string;
  /** Optional plain-language context stored with the request for the UI/audit. */
  describe?: () => string;
}

/**
 * Build a SEP-43-compatible client signer backed by the user's browser wallet.
 * The returned object satisfies the `ClientStellarSigner` shape consumed by
 * @x402/stellar's ExactStellarScheme.
 */
export function createWalletBridgeSigner(options: WalletSignerOptions): {
  address: string;
  signAuthEntry: (
    authEntry: string,
    opts?: { networkPassphrase?: string; address?: string }
  ) => Promise<{ signedAuthEntry: string; signerAddress?: string }>;
} {
  return {
    address: options.walletAddress,
    signAuthEntry: (authEntry, opts) =>
      new Promise((resolve, reject) => {
        const id = generateId();
        const expiresAtMs = Date.now() + WALLET_SIGN_TIMEOUT_MS;

        const timer = setTimeout(() => {
          pending.delete(id);
          void logWalletEvent(
            options.missionId,
            'WALLET_SIGN_TIMEOUT',
            'FAILED',
            'Wallet signing request timed out; nothing was signed',
            { requestId: id, walletAddress: options.walletAddress }
          );
          reject(new Error('WALLET_TIMEOUT: wallet did not confirm the signing request in time'));
        }, WALLET_SIGN_TIMEOUT_MS);

        const record: PendingSignRequest = {
          id,
          missionId: options.missionId,
          sessionId: options.sessionId,
          walletAddress: options.walletAddress,
          authEntryXdr: authEntry,
          networkPassphrase: opts?.networkPassphrase,
          address: opts?.address ?? options.walletAddress,
          createdAt: nowISO(),
          expiresAt: new Date(expiresAtMs).toISOString(),
          description: options.describe?.() ?? 'Payment authorization for this mission',
          resolve: (result) => {
            if (result.error) {
              reject(new Error(`WALLET_REJECTED: ${result.error}`));
              return;
            }
            if (!result.signedAuthEntry) {
              reject(new Error('WALLET_REJECTED: wallet returned no signature'));
              return;
            }
            resolve({
              signedAuthEntry: result.signedAuthEntry,
              signerAddress: result.signerAddress,
            });
          },
          reject,
          timer,
        };

        pending.set(id, record);
        void logWalletEvent(
          options.missionId,
          'WALLET_SIGN_REQUESTED',
          'PENDING',
          `Wallet signature requested for ${options.walletAddress.slice(0, 8)}…`,
          { requestId: id, walletAddress: options.walletAddress }
        );
      }),
  };
}

/** Pending signing requests visible to one browser session (never cross-session). */
export function listPendingSignRequests(sessionId: string): WalletSignRequestInfo[] {
  const now = Date.now();
  const result: WalletSignRequestInfo[] = [];
  for (const record of pending.values()) {
    if (record.sessionId !== sessionId) continue;
    if (now > new Date(record.expiresAt).getTime()) continue; // expiry sweeper below
    result.push({
      id: record.id,
      missionId: record.missionId,
      walletAddress: record.walletAddress,
      authEntryXdr: record.authEntryXdr,
      networkPassphrase: record.networkPassphrase,
      address: record.address,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      description: record.description,
    });
  }
  return result;
}

/** Complete a pending request from the owning session. Returns false when the id is unknown/foreign/expired. */
export function completeSignRequest(
  requestId: string,
  sessionId: string,
  result: WalletSignResult
): boolean {
  const record = pending.get(requestId);
  if (!record || record.sessionId !== sessionId) return false;
  pending.delete(requestId);
  clearTimeout(record.timer);
  void logWalletEvent(
    record.missionId,
    result.error ? 'WALLET_SIGN_FAILED' : 'WALLET_SIGNED',
    result.error ? 'FAILED' : 'SUCCESS',
    result.error
      ? `Wallet signing failed: ${result.error}`
      : 'Wallet signature received and forwarded to the payment SDK',
    { requestId, walletAddress: record.walletAddress }
  );
  record.resolve(result);
  return true;
}

/** Fail every pending request for a mission (e.g. run aborted). */
export function cancelPendingSignRequests(missionId: string, reason: string): number {
  let cancelled = 0;
  for (const [id, record] of [...pending]) {
    if (record.missionId !== missionId) continue;
    pending.delete(id);
    clearTimeout(record.timer);
    record.reject(new Error(`WALLET_REJECTED: ${reason}`));
    cancelled += 1;
  }
  return cancelled;
}

/** Remove expired requests so the map cannot grow without bound. */
export function sweepExpiredSignRequests(): number {
  const now = Date.now();
  let swept = 0;
  for (const [id, record] of [...pending]) {
    if (now > new Date(record.expiresAt).getTime()) {
      pending.delete(id);
      clearTimeout(record.timer);
      record.reject(new Error('WALLET_TIMEOUT: wallet signing request expired'));
      swept += 1;
    }
  }
  return swept;
}

/** Test/inspection hook: number of pending requests (any session). */
export function pendingSignRequestCount(): number {
  return pending.size;
}
