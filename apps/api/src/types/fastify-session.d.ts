import 'fastify';

/**
 * Server-session data for the hosted demo. Only public, non-secret values are
 * stored here: a connected personal wallet's PUBLIC key and network, plus the
 * selected NVIDIA-key provenance flag. Secrets never enter the session.
 */
declare module 'fastify' {
  interface Session {
    personalWallet?: {
      publicKey: string;
      network: string;
      networkPassphrase: string;
      connectedAt: string;
    };
  }
}
