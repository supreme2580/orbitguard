/**
 * resolveApiBase contract: the frontend must work unchanged against the
 * same-origin dev proxy and against the deployed absolute API endpoint.
 */

import { describe, expect, it } from 'vitest';
import { resolveApiBase } from './api';

describe('resolveApiBase', () => {
  it('falls back to same-origin /api when unset or empty', () => {
    expect(resolveApiBase(undefined)).toBe('/api');
    expect(resolveApiBase('')).toBe('/api');
    expect(resolveApiBase('   ')).toBe('/api');
  });

  it('keeps an absolute base that already ends in /api', () => {
    expect(resolveApiBase('https://orbitguard-theta.vercel.app/api')).toBe(
      'https://orbitguard-theta.vercel.app/api'
    );
  });

  it('trims trailing slashes and appends /api when missing', () => {
    expect(resolveApiBase('https://orbitguard-theta.vercel.app/')).toBe(
      'https://orbitguard-theta.vercel.app/api'
    );
    expect(resolveApiBase('https://orbitguard-theta.vercel.app')).toBe(
      'https://orbitguard-theta.vercel.app/api'
    );
    expect(resolveApiBase('  https://api.example.com///  ')).toBe('https://api.example.com/api');
  });

  it('preserves non-/api paths when explicitly provided', () => {
    expect(resolveApiBase('https://api.example.com/v2')).toBe('https://api.example.com/v2/api');
  });
});
