import { describe, expect, it } from 'vitest';
import {
  describeOutcome,
  describeInferenceError,
  toolOutcome,
  isPreSigningDenial,
} from './index';

describe('Outcome registry', () => {
  it('explains budget exhaustion in plain language without raw codes as the main message', () => {
    const info = describeOutcome('MISSION_BUDGET_EXHAUSTED');
    expect(info.title).toBe('Budget exhausted');
    expect(info.explanation).toContain('remaining mission budget was insufficient');
    expect(info.modelGuidance).toContain('Do not retry');
    expect(info.facts.purchaseCompleted).toBe(false);
    expect(info.facts.signingOccurred).toBe(false);
    expect(info.facts.transactionExists).toBe(false);
  });

  it('classifies every registered policy denial as a pre-signing denial', () => {
    const denials = [
      'MISSION_NOT_APPROVED',
      'MISSION_PAUSED',
      'MISSION_EXPIRED',
      'MISSION_BUDGET_EXHAUSTED',
      'REQUEST_LIMIT_REACHED',
      'PER_REQUEST_LIMIT_EXCEEDED',
      'SERVICE_NOT_ALLOWLISTED',
      'NETWORK_NOT_ALLOWED',
      'ASSET_NOT_ALLOWED',
      'SCHEME_NOT_ALLOWED',
      'RECIPIENT_NOT_APPROVED',
      'TRUST_NOT_APPROVED',
      'ARTICLE_DOMAIN_NOT_APPROVED',
      'UNSAFE_URL',
      'INVALID_PAYMENT_CHALLENGE',
      'POLICY_STORE_UNAVAILABLE',
    ];
    for (const code of denials) {
      const info = describeOutcome(code);
      expect(info.code).toBe(code);
      expect(info.explanation.length).toBeGreaterThan(20);
      expect(isPreSigningDenial(code)).toBe(true);
    }
  });

  it('marks settled purchases with completed facts', () => {
    const info = describeOutcome('PURCHASE_SETTLED');
    expect(info.facts.purchaseCompleted).toBe(true);
    expect(info.facts.transactionExists).toBe(true);
    expect(info.modelGuidance).toContain('never invent transaction hashes');
  });

  it('marks uncertain settlement as reserved and signed but never retried', () => {
    const info = describeOutcome('PAYMENT_STATUS_UNCERTAIN');
    expect(info.facts.fundsReserved).toBe(true);
    expect(info.facts.signingOccurred).toBe(true);
    expect(info.explanation).toContain('not automatically');
  });

  it('never invents a reason for unknown codes', () => {
    const info = describeOutcome('SOME_NEW_CODE_WE_NEVER_SEEN');
    expect(info.code).toBe('SOME_NEW_CODE_WE_NEVER_SEEN');
    expect(info.title).toBe('Unrecognized outcome');
    expect(info.explanation).toContain('could not classify');
    expect(info.facts.purchaseCompleted).toBe(false);
    // The unknown code is preserved for the audit record, not fabricated away.
    expect(info.explanation).toContain('SOME_NEW_CODE_WE_NEVER_SEEN');
  });

  it('maps inference errors safely', () => {
    expect(describeInferenceError('nemotron_http_401').code).toBe('INFERENCE_AUTH_OR_REQUEST_ERROR');
    expect(describeInferenceError('nemotron_timeout').code).toBe('INFERENCE_UNAVAILABLE');
    expect(describeInferenceError('nemotron_http_503').code).toBe('INFERENCE_UNAVAILABLE');
    expect(describeOutcome('nemotron_whatever').code).toBe('INFERENCE_ERROR');
  });

  it('builds structured tool envelopes for the model', () => {
    const envelope = toolOutcome({
      status: 'denied',
      code: 'RECIPIENT_NOT_APPROVED',
      details: { serviceKey: 'weather' },
    });
    expect(envelope.status).toBe('denied');
    expect(envelope.code).toBe('RECIPIENT_NOT_APPROVED');
    expect(envelope.explanation).toContain('payment security rules');
    expect(envelope.nextAction).toBeDefined();
    expect(envelope.serviceKey).toBe('weather');
    expect(envelope.facts.purchaseCompleted).toBe(false);
  });
});
