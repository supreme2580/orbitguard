/**
 * OrbitGuard Security Utilities
 * 
 * Rate limiting, CSRF protection, session management, and input validation.
 */

import { config } from '../config';
import { generateId } from '../db';

// ============================================================================
// Rate Limiting
// ============================================================================

const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

export function createRateLimiter(
  maxRequests: number,
  windowMs: number,
  keyPrefix: string = 'rl'
) {
  return async (identifier: string): Promise<{ allowed: boolean; remaining: number; resetAt: number }> => {
    const key = `${keyPrefix}:${identifier}`;
    const now = Date.now();
    
    let record = rateLimitStore.get(key);
    
    if (!record || now > record.resetAt) {
      record = { count: 0, resetAt: now + windowMs };
      rateLimitStore.set(key, record);
    }
    
    record.count++;
    
    return {
      allowed: record.count <= maxRequests,
      remaining: Math.max(0, maxRequests - record.count),
      resetAt: record.resetAt,
    };
  };
}

// Pre-configured limiters
export const missionCreationLimiter = createRateLimiter(10, 60_000, 'mission_create');
export const missionExecutionLimiter = createRateLimiter(5, 60_000, 'mission_exec');
export const paymentLimiter = createRateLimiter(20, 60_000, 'payment');
export const apiLimiter = createRateLimiter(100, 60_000, 'api');

// ============================================================================
// CSRF Protection
// ============================================================================

const csrfTokens = new Map<string, { token: string; expiresAt: number }>();

export function generateCSRFToken(sessionId: string): string {
  const token = generateId();
  csrfTokens.set(sessionId, {
    token,
    expiresAt: Date.now() + 3600_000, // 1 hour
  });
  return token;
}

export function validateCSRFToken(sessionId: string, token: string): boolean {
  const record = csrfTokens.get(sessionId);
  if (!record) return false;
  if (Date.now() > record.expiresAt) {
    csrfTokens.delete(sessionId);
    return false;
  }
  return record.token === token;
}

export function clearCSRFToken(sessionId: string): void {
  csrfTokens.delete(sessionId);
}

// ============================================================================
// Session Management (for hosted demo)
// ============================================================================

const sessions = new Map<string, { 
  id: string; 
  createdAt: number; 
  expiresAt: number;
  data: Record<string, unknown>;
}>();

export function createSession(): { sessionId: string; expiresAt: number } {
  const sessionId = generateId();
  const now = Date.now();
  sessions.set(sessionId, {
    id: sessionId,
    createdAt: now,
    expiresAt: now + 24 * 3600_000, // 24 hours
    data: {},
  });
  return { sessionId, expiresAt: now + 24 * 3600_000 };
}

export function getSession(sessionId: string): typeof sessions extends Map<string, infer V> ? V | null : never {
  const session = sessions.get(sessionId);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(sessionId);
    return null;
  }
  // Extend session
  session.expiresAt = Date.now() + 24 * 3600_000;
  return session;
}

export function destroySession(sessionId: string): void {
  sessions.delete(sessionId);
}

export function requireDemoAuth(password?: string): boolean {
  if (!config.demoAccessPassword) return true; // No password configured = open
  return password === config.demoAccessPassword;
}

// ============================================================================
// Input Sanitization
// ============================================================================

export function sanitizeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');
}

export function sanitizeMarkdown(input: string): string {
  // Allow basic markdown but strip HTML
  return sanitizeHtml(input)
    .replace(/```[\s\S]*?```/g, '') // Remove code blocks for safety
    .replace(/`[^`]*`/g, ''); // Remove inline code
}

export function truncateString(input: string, maxLength: number): string {
  if (input.length <= maxLength) return input;
  return input.slice(0, maxLength - 3) + '...';
}

// ============================================================================
// Security Headers
// ============================================================================

export const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'", // Vite needs inline in dev
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://testnet.rail402.dev https://demo.rail402.dev https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org",
    "frame-ancestors 'none'",
  ].join('; '),
};
