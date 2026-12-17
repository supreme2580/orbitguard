import { describe, expect, it } from 'vitest';
import { formatRelativeTime } from './utils';

describe('formatRelativeTime', () => {
  it('uses "ago" for past timestamps', () => {
    expect(formatRelativeTime(new Date(Date.now() - 90_000).toISOString())).toBe('1m ago');
  });

  it('uses "in" for future timestamps instead of a negative "ago"', () => {
    expect(formatRelativeTime(new Date(Date.now() + 90_000).toISOString())).toBe('in 1m');
  });

  it('falls back to an absolute timestamp beyond one week', () => {
    const date = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    expect(formatRelativeTime(date.toISOString())).not.toMatch(/ago|in /);
  });
});
