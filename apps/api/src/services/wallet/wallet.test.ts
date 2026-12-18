import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWalletBridgeSigner,
  listPendingSignRequests,
  completeSignRequest,
  cancelPendingSignRequests,
  pendingSignRequestCount,
  WALLET_SIGN_TIMEOUT_MS,
} from './index';

describe('Personal wallet signing bridge', () => {
  afterEach(() => {
    vi.useRealTimers();
    // Clean up any pending requests between tests.
    for (const id of listPendingSignRequests('session-a').map((r) => r.id)) {
      completeSignRequest(id, 'session-a', { error: 'cleanup' });
    }
    cancelPendingSignRequests('mission-x', 'cleanup');
  });

  it('creates a session-scoped pending request and resolves it with the wallet signature', async () => {
    const signer = createWalletBridgeSigner({
      missionId: 'mission-x',
      sessionId: 'session-a',
      walletAddress: 'GTESTWALLETADDRESS',
      describe: () => 'Test purchase authorization',
    });
    expect(signer.address).toBe('GTESTWALLETADDRESS');

    const signing = signer.signAuthEntry('BASE64PREIMAGE', {
      networkPassphrase: 'Test SDF Network ; September 2015',
      address: 'GTESTWALLETADDRESS',
    });

    // The owning session sees the request with the exact preimage.
    const pending = listPendingSignRequests('session-a');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.authEntryXdr).toBe('BASE64PREIMAGE');
    expect(pending[0]?.networkPassphrase).toBe('Test SDF Network ; September 2015');

    // A DIFFERENT session can neither see nor complete the request.
    expect(listPendingSignRequests('session-b')).toHaveLength(0);
    const foreignId = pending[0]!.id;
    expect(completeSignRequest(foreignId, 'session-b', { signedAuthEntry: 'forged' })).toBe(false);

    // The owning session completes it with the wallet's signature.
    expect(
      completeSignRequest(foreignId, 'session-a', {
        signedAuthEntry: 'SIGNEDENTRY',
        signerAddress: 'GTESTWALLETADDRESS',
      })
    ).toBe(true);

    await expect(signing).resolves.toEqual({
      signedAuthEntry: 'SIGNEDENTRY',
      signerAddress: 'GTESTWALLETADDRESS',
    });
    expect(listPendingSignRequests('session-a')).toHaveLength(0);
  });

  it('rejects the signing promise when the user rejects in the wallet', async () => {
    const signer = createWalletBridgeSigner({
      missionId: 'mission-x',
      sessionId: 'session-a',
      walletAddress: 'GTESTWALLETADDRESS',
    });

    const signing = signer.signAuthEntry('PREIMAGE');
    const [request] = listPendingSignRequests('session-a');
    completeSignRequest(request!.id, 'session-a', { error: 'The user rejected this request.' });

    await expect(signing).rejects.toThrow(/WALLET_REJECTED/);
  });

  it('times out when the wallet never answers, so a run can never hang', async () => {
    vi.useFakeTimers();
    const signer = createWalletBridgeSigner({
      missionId: 'mission-x',
      sessionId: 'session-a',
      walletAddress: 'GTESTWALLETADDRESS',
    });

    const signing = signer.signAuthEntry('PREIMAGE');
    const assertion = expect(signing).rejects.toThrow(/WALLET_TIMEOUT/);
    vi.advanceTimersByTime(WALLET_SIGN_TIMEOUT_MS + 1);
    await assertion;
    expect(pendingSignRequestCount()).toBe(0);
  });

  it('cancels pending requests for an aborted mission', async () => {
    const signer = createWalletBridgeSigner({
      missionId: 'mission-x',
      sessionId: 'session-a',
      walletAddress: 'GTESTWALLETADDRESS',
    });
    const signing = signer.signAuthEntry('PREIMAGE');
    const assertion = expect(signing).rejects.toThrow(/WALLET_REJECTED/);

    expect(cancelPendingSignRequests('mission-x', 'run aborted')).toBe(1);
    await assertion;
  });
});
