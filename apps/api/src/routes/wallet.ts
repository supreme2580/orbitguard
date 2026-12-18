/**
 * Personal Wallet Routes
 *
 * Connect/disconnect the user's browser wallet (public key + network only),
 * read its Testnet balances from Horizon, and relay wallet signing requests
 * produced by the guarded payment path. No private key material ever touches
 * these endpoints — the wallet signs in the user's browser.
 */

import type { FastifyInstance } from 'fastify';
import { getUSDCBalance, getXLMBalance, hasUSDCTrustline } from '../services/stellar';
import {
  listPendingSignRequests,
  completeSignRequest,
  WALLET_SIGN_TIMEOUT_MS,
} from '../services/wallet';

/** Stellar Testnet network passphrase. Mainnet is rejected everywhere. */
export const STELLAR_TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const G_ADDRESS_REGEX = /^G[A-Z0-9]{55}$/;

export async function walletRoutes(app: FastifyInstance) {
  // Personal wallet connection status + live Testnet balances (public read).
  app.get('/api/wallet/personal', async (request) => {
    const conn = request.session.personalWallet ?? null;
    if (!conn) {
      return { connected: false, network: 'stellar:testnet', testnetOnly: true };
    }

    const [usdc, xlm, trustline] = await Promise.all([
      getUSDCBalance(conn.publicKey),
      getXLMBalance(conn.publicKey),
      hasUSDCTrustline(conn.publicKey),
    ]);

    return {
      connected: true,
      publicKey: conn.publicKey,
      network: conn.network,
      networkPassphrase: conn.networkPassphrase,
      connectedAt: conn.connectedAt,
      caip2Network: 'stellar:testnet',
      usdcBalance: usdc.formatted,
      usdcBalanceUnits: usdc.units,
      balancesAvailable: usdc.available,
      xlmBalance: xlm,
      hasTrustline: trustline,
      testnetOnly: true,
    };
  });

  // Connect a personal wallet. The browser supplies ONLY the public key and
  // the network the wallet extension reports. Purchasing stays disabled until
  // the network is confirmed as Testnet.
  app.post('/api/wallet/personal/connect', async (request, reply) => {
    const body = (request.body ?? {}) as {
      publicKey?: string;
      network?: string;
      networkPassphrase?: string;
    };

    const publicKey = body.publicKey?.trim() ?? '';
    if (!G_ADDRESS_REGEX.test(publicKey)) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'A valid Stellar public address (G...) is required',
          recoverable: true,
        },
      });
    }

    if (body.network !== 'TESTNET' || body.networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
      return reply.code(400).send({
        error: {
          code: 'WALLET_WRONG_NETWORK',
          message:
            'Your wallet is not on Stellar Testnet. Open your wallet extension and switch the network to Testnet manually — OrbitGuard cannot switch it for you and will not enable purchasing on any other network.',
          recoverable: true,
        },
      });
    }

    request.session.personalWallet = {
      publicKey,
      network: body.network,
      networkPassphrase: body.networkPassphrase,
      connectedAt: new Date().toISOString(),
    };

    const [usdc, xlm, trustline] = await Promise.all([
      getUSDCBalance(publicKey),
      getXLMBalance(publicKey),
      hasUSDCTrustline(publicKey),
    ]);

    return {
      connected: true,
      publicKey,
      network: body.network,
      networkPassphrase: body.networkPassphrase,
      caip2Network: 'stellar:testnet',
      usdcBalance: usdc.formatted,
      usdcBalanceUnits: usdc.units,
      balancesAvailable: usdc.available,
      xlmBalance: xlm,
      hasTrustline: trustline,
      testnetOnly: true,
    };
  });

  app.post('/api/wallet/personal/disconnect', async (request) => {
    delete request.session.personalWallet;
    return { connected: false };
  });

  // Pending wallet signing requests owned by THIS session. A session can never
  // see or complete another session's requests.
  app.get('/api/wallet/sign-requests', async (request) => {
    const sessionId = request.session.sessionId;
    return {
      items: listPendingSignRequests(sessionId),
      timeoutMs: WALLET_SIGN_TIMEOUT_MS,
    };
  });

  // Complete a signing request: forward the wallet's signature (or the user's
  // rejection) back to the guarded payment flow.
  app.post('/api/wallet/sign-requests/:id/complete', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      signedAuthEntry?: string;
      error?: string;
    };

    const sessionId = request.session.sessionId;
    const ok = completeSignRequest(id, sessionId, {
      signedAuthEntry: body.signedAuthEntry,
      error: body.error,
    });

    if (!ok) {
      return reply.code(404).send({
        error: {
          code: 'SIGN_REQUEST_NOT_FOUND',
          message: 'No pending signing request for this session (it may have expired or belongs to another session)',
          recoverable: false,
        },
      });
    }

    return { completed: true };
  });
}
