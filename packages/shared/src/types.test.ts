/**
 * Tests for the atomic USDC helpers and the testnet-only guard.
 *
 * These are the security-critical pure functions underpinning the x402
 * payment path: amounts must be parsed strictly (no silent rounding, no
 * decimals, no negatives) and only stellar:testnet may ever be accepted.
 */

import { describe, it, expect } from 'vitest';
import {
  parseAtomicUSDC,
  formatAtomicUSDC,
  toAtomicBigInt,
  isTestnetNetwork,
  validateStellarTestnetOnly,
  parseUSDC,
} from './types';

describe('parseAtomicUSDC', () => {
  it('parses valid atomic integer strings', () => {
    expect(parseAtomicUSDC('10000000')).toBe(10000000n); // 1 USDC
    expect(parseAtomicUSDC('700000')).toBe(700000n); // 0.07 USDC
    expect(parseAtomicUSDC('0')).toBe(0n);
    expect(parseAtomicUSDC('1')).toBe(1n);
  });

  it('trims surrounding whitespace before validating', () => {
    expect(parseAtomicUSDC('  700000  ')).toBe(700000n);
  });

  it('rejects decimal amounts (no silent truncation)', () => {
    expect(() => parseAtomicUSDC('1.5')).toThrow();
    expect(() => parseAtomicUSDC('0.01')).toThrow();
    expect(() => parseAtomicUSDC('.5')).toThrow();
  });

  it('rejects negative amounts', () => {
    expect(() => parseAtomicUSDC('-100')).toThrow();
    expect(() => parseAtomicUSDC('-0')).toThrow();
  });

  it('rejects exponent, alphabetic, and empty input', () => {
    expect(() => parseAtomicUSDC('1e6')).toThrow();
    expect(() => parseAtomicUSDC('abc')).toThrow();
    expect(() => parseAtomicUSDC('')).toThrow();
    expect(() => parseAtomicUSDC('   ')).toThrow();
    expect(() => parseAtomicUSDC('10 00')).toThrow();
  });

  it('rejects non-string input', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => parseAtomicUSDC(100 as any)).toThrow();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => parseAtomicUSDC(null as any)).toThrow();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => parseAtomicUSDC(undefined as any)).toThrow();
  });

  it('handles amounts beyond Number.MAX_SAFE_INTEGER exactly', () => {
    const huge = '9007199254740993'; // MAX_SAFE_INTEGER + 2
    expect(parseAtomicUSDC(huge)).toBe(9007199254740993n);
  });
});

describe('formatAtomicUSDC', () => {
  it('formats whole and fractional amounts', () => {
    expect(formatAtomicUSDC(10000000n)).toBe('1.00');
    expect(formatAtomicUSDC(0n)).toBe('0.00');
    expect(formatAtomicUSDC(700000n)).toBe('0.07');
    expect(formatAtomicUSDC(1n)).toBe('0.0000001');
    expect(formatAtomicUSDC(100n)).toBe('0.00001'); // 0.0000100 with trailing zeros trimmed
    expect(formatAtomicUSDC(12345678n)).toBe('1.2345678');
  });

  it('trims trailing zeros in the fraction but keeps two decimals minimum', () => {
    expect(formatAtomicUSDC(1500000n)).toBe('0.15');
    expect(formatAtomicUSDC(1000000n)).toBe('0.1');
    expect(formatAtomicUSDC(20000000n)).toBe('2.00');
  });

  it('rejects negative units', () => {
    expect(() => formatAtomicUSDC(-1n)).toThrow();
  });

  it('round-trips through the human-readable decimal format', () => {
    for (const s of ['0', '1', '700000', '10000000', '123456789', '1000000']) {
      const units = parseAtomicUSDC(s);
      const formatted = formatAtomicUSDC(units);
      expect(formatted).toMatch(/^\d+\.\d+$/);
      // The human-readable formatter and parser must be exact inverses
      expect(BigInt(parseUSDC(formatted))).toBe(units);
    }
  });
});

describe('toAtomicBigInt', () => {
  it('converts non-negative integers exactly', () => {
    expect(toAtomicBigInt(0)).toBe(0n);
    expect(toAtomicBigInt(700000)).toBe(700000n);
    expect(toAtomicBigInt(Number.MAX_SAFE_INTEGER)).toBe(BigInt(Number.MAX_SAFE_INTEGER));
  });

  it('rejects non-integers and negatives', () => {
    expect(() => toAtomicBigInt(1.5)).toThrow();
    expect(() => toAtomicBigInt(-5)).toThrow();
    expect(() => toAtomicBigInt(NaN)).toThrow();
    expect(() => toAtomicBigInt(Infinity)).toThrow();
  });
});

describe('testnet-only guard', () => {
  it('accepts only stellar:testnet', () => {
    expect(isTestnetNetwork('stellar:testnet')).toBe(true);
    expect(() => validateStellarTestnetOnly('stellar:testnet')).not.toThrow();
  });

  it('rejects mainnet and every other network', () => {
    expect(isTestnetNetwork('stellar:pubnet')).toBe(false);
    expect(() => validateStellarTestnetOnly('stellar:pubnet')).toThrow(/testnet/i);
    expect(() => validateStellarTestnetOnly('eip155:1')).toThrow();
    expect(() => validateStellarTestnetOnly('')).toThrow();
    expect(() => validateStellarTestnetOnly('STELLAR:TESTNET')).toThrow();
  });
});